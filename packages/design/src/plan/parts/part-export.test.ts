import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXECUTOR_LIMITS,
  PART_EXPORT_LABELS,
  partExportFileName,
  type GeometryJobInput,
  type GeometryResult,
  type PartSpecParams,
} from '@tatva/contracts';
import { parseGlb } from '../glb-merge';
import { buildPartSpec } from './commands';
import { compilePart } from './compile';
import { createTsBoxExecutor } from './executors/ts-box';
import { checkGlb } from './glb-guard';
import {
  labelPartGlb,
  layer2Findings,
  LAYER2_BBOX_TOL_MM,
  partBoxesMm,
  stepDraftFromGlb,
  stepReal,
  StepTooLarge,
} from './part-export';

/**
 * AHS-P03.5: the piece export files, from the AHS-P01 benchmark fixtures' Tatva equivalents:
 * `c_table_1200x600x750` as `table@1` 1200 x 600 x 750, and `d_cabinet_3_drawers` as a
 * `storage@1` chest with three drawers. Built here with the pure `ts-box` executor; the worker's
 * test runs the same checks on real Manifold output.
 */
const FIXTURES: Record<string, { family: 'table' | 'storage'; params: PartSpecParams }> = {
  c_table_1200x600x750: {
    family: 'table',
    params: { overall_width: 1200, overall_depth: 600, table_height: 750 },
  },
  d_cabinet_3_drawers: {
    family: 'storage',
    params: {
      overall_width: 900,
      overall_depth: 450,
      overall_height: 1200,
      drawers: 3,
      shelf_pitch: 250,
    },
  },
};

async function built(name: string): Promise<{ job: GeometryJobInput; r: GeometryResult }> {
  const f = FIXTURES[name]!;
  const spec = buildPartSpec(f.family, f.params).spec;
  const job = compilePart({ kind: 'spec', spec }, 'ts-box').job!;
  const r = await createTsBoxExecutor().evaluate(job);
  expect(r.ok).toBe(true);
  return { job, r };
}

const TS = '2026-12-12T10:00:00';
const stepOf = (glb: Uint8Array, job: GeometryJobInput, maxBytes = 64 * 1024 * 1024) =>
  stepDraftFromGlb(glb, {
    fileName: partExportFileName('step_draft', 'desk_1', 3),
    timestamp: TS,
    productName: 'desk_1',
    partIds: Object.keys(job.name_map),
    maxBytes,
  });

/** A minimal ISO 10303-21 reader for the checks: the header lines and `#n=BODY;` entities. */
function readStep(bytes: Uint8Array) {
  const text = new TextDecoder().decode(bytes);
  const lines = text.split('\n');
  const data = lines.indexOf('DATA;');
  const header = lines.slice(0, data);
  const ent = new Map<number, string>();
  const order: number[] = [];
  for (const l of lines.slice(data + 1)) {
    const m = /^#(\d+)=(.*);$/.exec(l);
    if (!m) continue;
    ent.set(Number(m[1]), m[2]!);
    order.push(Number(m[1]));
  }
  return { text, lines, header, ent, order };
}

const refs = (body: string) => [...body.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
const nums = (body: string) =>
  /\(([-\d.E+,]+)\)\)$/.exec(body)![1]!.split(',').map(Number) as [number, number, number];

/** Each FACETED_BREP's triangles as point ids and coordinates. */
function solids(ent: Map<number, string>) {
  const out = new Map<string, { tris: number[][]; pts: Map<number, [number, number, number]> }>();
  for (const body of ent.values()) {
    const b = /^FACETED_BREP\('([^']*)',#(\d+)\)$/.exec(body);
    if (!b) continue;
    const pts = new Map<number, [number, number, number]>();
    const tris: number[][] = [];
    for (const f of refs(ent.get(Number(b[2]))!)) {
      const face = ent.get(f)!;
      expect(face).toMatch(/^FACE_SURFACE\('',\(#\d+\),#\d+,\.T\.\)$/);
      const bound = ent.get(refs(face)[0]!)!;
      const loop = ent.get(refs(bound)[0]!)!;
      expect(loop).toMatch(/^POLY_LOOP/);
      const ids = refs(loop);
      for (const p of ids) pts.set(p, nums(ent.get(p)!));
      tris.push(ids);
    }
    out.set(b[1]!, { tris, pts });
  }
  return out;
}

describe('layer 2 (G-02, G-03) before any export', () => {
  it('passes the built fixtures', async () => {
    for (const name of Object.keys(FIXTURES)) {
      const { job, r } = await built(name);
      expect(layer2Findings(r.inspection!, job.expected), name).toEqual([]);
    }
  });

  it('refuses an open part, a part off its promised box, and a missing part', async () => {
    const { job, r } = await built('c_table_1200x600x750');
    const open = structuredClone(r.inspection!);
    open.parts[0]!.boundary_edges = 2;
    expect(layer2Findings(open, job.expected)).toEqual([
      `${open.parts[0]!.part_id} is not a closed solid`,
    ]);
    const off = structuredClone(r.inspection!);
    off.parts[1]!.bbox_mm[1][0] += LAYER2_BBOX_TOL_MM * 2;
    expect(layer2Findings(off, job.expected)).toEqual([
      `${off.parts[1]!.part_id} is not the size the spec promises`,
    ]);
    const within = structuredClone(r.inspection!);
    within.parts[1]!.bbox_mm[1][0] += LAYER2_BBOX_TOL_MM / 2;
    expect(layer2Findings(within, job.expected)).toEqual([]);
    const missing = structuredClone(r.inspection!);
    missing.parts.pop();
    expect(layer2Findings(missing, job.expected)).toContain(
      'the preview does not hold exactly the parts of the spec',
    );
  });
});

describe('part_glb', () => {
  it('carries its label in asset.extras; re-imported strictly, names and boxes are the spec', async () => {
    for (const name of Object.keys(FIXTURES)) {
      const { job, r } = await built(name);
      const glb = labelPartGlb(r.outputs.glb!, { object_id: 'desk_1', spec_hash: 'a'.repeat(64) });
      const facts = checkGlb(glb);
      expect([...facts.node_names].sort(), name).toEqual(Object.keys(job.name_map).sort());
      const json = (
        parseGlb(glb) as unknown as { json: { asset: { extras: Record<string, string> } } }
      ).json;
      expect(json.asset.extras.tatva_label).toBe(PART_EXPORT_LABELS.part_glb);
      expect(json.asset.extras.tatva_object_id).toBe('desk_1');
      // G-03 on re-import: every part's box in frame L equals `expected` within 0.01 mm.
      const boxes = partBoxesMm(glb);
      for (const [id, want] of Object.entries(job.expected))
        boxes
          .get(id)!
          .flat()
          .forEach((v, i) =>
            expect(Math.abs(v - want.flat()[i]!), `${name} ${id}`).toBeLessThan(0.01),
          );
      // The geometry is the preview's own: the binary chunk is byte for byte the same.
      const a = parseGlb(r.outputs.glb!) as { bin: Uint8Array };
      const b = parseGlb(glb) as { bin: Uint8Array };
      expect(Buffer.from(b.bin).equals(Buffer.from(a.bin))).toBe(true);
    }
  });
});

describe('step_draft', () => {
  it('has a well-formed ISO 10303-21 header that labels it a draft', async () => {
    const { job, r } = await built('c_table_1200x600x750');
    const { lines, header, text } = readStep(stepOf(r.outputs.glb!, job));
    expect(lines[0]).toBe('ISO-10303-21;');
    expect(header[1]).toBe('HEADER;');
    expect(header[2]).toMatch(
      /^FILE_DESCRIPTION\(\('Draft solid, not engineering-approved','[^']+'\),'2;1'\);$/,
    );
    expect(header[3]).toMatch(
      /^FILE_NAME\('piece-desk_1-v3 Draft solid, not engineering-approved\.step','2026-12-12T10:00:00',\(''\),\(''\),'[^']+','[^']+',''\);$/,
    );
    expect(header[4]).toBe("FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));");
    expect(header[5]).toBe('ENDSEC;');
    expect(text.endsWith('ENDSEC;\nEND-ISO-10303-21;\n')).toBe(true);
    expect([...text].every((c) => c.charCodeAt(0) < 128)).toBe(true);
    expect(text).toContain('SI_UNIT(.MILLI.,.METRE.)');
  });

  it('every reference resolves to an earlier entity, ids are 1..n in order', async () => {
    for (const name of Object.keys(FIXTURES)) {
      const { job, r } = await built(name);
      const { ent, order } = readStep(stepOf(r.outputs.glb!, job));
      expect(order).toEqual(order.map((_, i) => i + 1));
      for (const [id, body] of ent)
        for (const ref of refs(body)) expect(ref, `${name} #${id}`).toBeLessThan(id);
    }
  });

  it('one closed, outward solid per part, at the size the spec promises', async () => {
    for (const name of Object.keys(FIXTURES)) {
      const { job, r } = await built(name);
      const got = solids(readStep(stepOf(r.outputs.glb!, job)).ent);
      expect([...got.keys()].sort()).toEqual(Object.keys(job.name_map).sort());
      const vol = new Map(r.inspection!.parts.map((p) => [p.part_id, p.volume_mm3]));
      for (const [id, { tris, pts }] of got) {
        // Every edge is used exactly twice, once each way: a closed, consistently wound shell.
        const edges = new Map<string, number>();
        for (const t of tris)
          for (let e = 0; e < 3; e++) {
            const k = `${t[e]}>${t[(e + 1) % 3]}`;
            edges.set(k, (edges.get(k) ?? 0) + 1);
          }
        for (const [k, c] of edges) {
          const [a, b] = k.split('>');
          expect(c, `${name} ${id} ${k}`).toBe(1);
          expect(edges.get(`${b}>${a}`), `${name} ${id} ${k} reverse`).toBe(1);
        }
        // Outward and the inspection's own volume (positions are float32 in the GLB).
        let v = 0;
        for (const [a, b, c] of tris.map((t) => t.map((p) => pts.get(p)!))) {
          v +=
            (a![0] * (b![1] * c![2] - b![2] * c![1]) -
              a![1] * (b![0] * c![2] - b![2] * c![0]) +
              a![2] * (b![0] * c![1] - b![1] * c![0])) /
            6;
        }
        expect(Math.abs(v / vol.get(id)! - 1), `${name} ${id} volume`).toBeLessThan(1e-5);
        // Extents in millimetres, frame L: equal to `expected` within 0.01 mm (no axis swap, no
        // metres).
        const all = [...pts.values()];
        const lo = [0, 1, 2].map((i) => Math.min(...all.map((p) => p[i]!)));
        const hi = [0, 1, 2].map((i) => Math.max(...all.map((p) => p[i]!)));
        [...lo, ...hi].forEach((x, i) =>
          expect(Math.abs(x - job.expected[id]!.flat()[i]!), `${name} ${id}`).toBeLessThan(0.01),
        );
      }
    }
  });

  it('is deterministic and refuses to grow past its cap', async () => {
    const { job, r } = await built('d_cabinet_3_drawers');
    const a = stepOf(r.outputs.glb!, job);
    expect(Buffer.from(stepOf(r.outputs.glb!, job)).equals(Buffer.from(a))).toBe(true);
    expect(() => stepOf(r.outputs.glb!, job, 4_000)).toThrow(StepTooLarge);
    expect(a.byteLength).toBeLessThan(DEFAULT_EXECUTOR_LIMITS.file_mb * 1024 * 1024);
  });

  it('writes reals with a decimal point and no negative zero', () => {
    expect(stepReal(1200)).toBe('1200.');
    expect(stepReal(-0.00001)).toBe('0.');
    expect(stepReal(12.5)).toBe('12.5');
    expect(stepReal(-3.25)).toBe('-3.25');
  });
});

/**
 * Acceptance 3: the two label words (`WORDS`) are only ever said with "not" in front of them, in
 * every source file a person's words come from (apps and packages).
 */
describe('the label words are never used in a positive sense', () => {
  const ROOT = join(__dirname, '../../../../..');
  const DIRS = [
    'apps/api/src',
    'apps/worker/src',
    'apps/web/src',
    'apps/mobile/app',
    'apps/mobile/src',
    'packages',
  ];
  const WORDS = /(engineering[\s-]approved|manufacturing[\s-]ready)/gi;
  function* files(dir: string): Generator<string> {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const n of names) {
      if (n === 'node_modules' || n === 'dist' || n.startsWith('.')) continue;
      const p = join(dir, n);
      if (statSync(p).isDirectory()) yield* files(p);
      else if (/\.(ts|tsx|json|md)$/.test(n)) yield p;
    }
  }
  it('every use reads "not ..."', () => {
    let seen = 0;
    for (const d of DIRS)
      for (const f of files(join(ROOT, d))) {
        const text = readFileSync(f, 'utf8');
        for (const m of text.matchAll(WORDS)) {
          seen++;
          expect(text.slice(Math.max(0, m.index - 4), m.index).toLowerCase(), `${f}: ${m[0]}`).toBe(
            'not ',
          );
        }
      }
    expect(seen).toBeGreaterThan(0);
  });
});
