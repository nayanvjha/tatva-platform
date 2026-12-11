import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PART_EXPORT_LABELS,
  partExportFileName,
  type GeometryJobInput,
  type GeometryResult,
  type PartSpecParams,
} from '@tatva/contracts';
import {
  buildPartSpec,
  checkGlb,
  compilePart,
  parseGlb,
  partBoxesMm,
  stepDraftFromGlb,
} from '@tatva/design';
import type { Sql } from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { createManifoldExecutor } from '../geometry/executor/manifold';
import { ExportRefused, pieceExportFile, runGeomExport } from './geom-export';

/**
 * AHS-P03.5: the piece export files made from real Manifold previews (a child process each), for
 * the Tatva equivalents of the AHS-P01 fixtures `c_table_1200x600x750` (`table@1`) and
 * `d_cabinet_3_drawers` (a `storage@1` chest with three drawers). The database half of the job
 * (`runGeomExport` claiming rows and storing files) runs in CI's API end-to-end suite.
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

const tmpRoot = realpathSync(mkdtempSync(join(tmpdir(), 'geom-export-')));
afterAll(() => rmSync(tmpRoot, { recursive: true, force: true }));
const executor = createManifoldExecutor({ tmpRoot });

const built = new Map<string, { job: GeometryJobInput; r: GeometryResult }>();
async function preview(name: string) {
  const hit = built.get(name);
  if (hit) return hit;
  const f = FIXTURES[name]!;
  const spec = buildPartSpec(f.family, f.params).spec;
  const job = compilePart({ kind: 'spec', spec }, 'manifold').job!;
  const r = await executor.evaluate(job);
  expect(r.ok, `${r.error_code} ${r.error_message}`).toBe(true);
  built.set(name, { job, r });
  return { job, r };
}

const input = (
  format: 'part_glb' | 'step_draft',
  p: { job: GeometryJobInput; r: GeometryResult },
) => ({
  format,
  glb: p.r.outputs.glb!,
  inspection: p.r.inspection!,
  job: p.job,
  object_id: 'desk_1',
  version: 3,
  spec_hash: 'b'.repeat(64),
  at: new Date('2026-12-12T10:00:00.000Z'),
});

describe('piece exports from a real Manifold preview', () => {
  it('part_glb: labelled in the file; names and per-part boxes re-import as the spec', async () => {
    for (const name of Object.keys(FIXTURES)) {
      const p = await preview(name);
      const out = pieceExportFile(input('part_glb', p));
      expect(out.mime).toBe('model/gltf-binary');
      const facts = checkGlb(out.bytes);
      expect([...facts.node_names].sort(), name).toEqual(Object.keys(p.job.name_map).sort());
      const json = (
        parseGlb(out.bytes) as unknown as { json: { asset: { extras: Record<string, string> } } }
      ).json;
      expect(json.asset.extras.tatva_label).toBe(PART_EXPORT_LABELS.part_glb);
      const boxes = partBoxesMm(out.bytes);
      for (const [id, want] of Object.entries(p.job.expected))
        boxes
          .get(id)!
          .flat()
          .forEach((v, i) =>
            expect(Math.abs(v - want.flat()[i]!), `${name} ${id}`).toBeLessThan(0.01),
          );
    }
  }, 60_000);

  it('step_draft is refused while STEP is not offered (D-AHS-02)', async () => {
    const p = await preview('c_table_1200x600x750');
    expect(() => pieceExportFile(input('step_draft', p))).toThrow(/STEP is not offered/);
  }, 60_000);

  it('the STEP writer (built, off) makes one draft solid per part from a real Manifold GLB', async () => {
    for (const name of Object.keys(FIXTURES)) {
      const p = await preview(name);
      const fileName = partExportFileName('step_draft', 'desk_1', 3);
      const text = new TextDecoder().decode(
        stepDraftFromGlb(p.r.outputs.glb!, {
          fileName,
          timestamp: '2026-12-12T10:00:00',
          productName: 'desk_1',
          partIds: Object.keys(p.job.name_map),
          maxBytes: 64 * 1024 * 1024,
        }),
      );
      const lines = text.split('\n');
      expect(lines[0]).toBe('ISO-10303-21;');
      expect(lines[2]).toContain(`FILE_DESCRIPTION(('${PART_EXPORT_LABELS.step_draft}',`);
      expect(lines[3]).toContain(`FILE_NAME('${fileName}','2026-12-12T10:00:00'`);
      expect(text.endsWith('ENDSEC;\nEND-ISO-10303-21;\n')).toBe(true);
      const solids = [...text.matchAll(/FACETED_BREP\('([^']+)',#\d+\)/g)].map((m) => m[1]);
      expect(solids.sort(), name).toEqual(Object.keys(p.job.name_map).sort());
    }
  }, 60_000);

  it('refuses a preview whose inspection fails layer 2', async () => {
    const p = await preview('c_table_1200x600x750');
    const bad = structuredClone(p.r.inspection!);
    bad.parts[0]!.watertight = false;
    for (const format of ['part_glb', 'step_draft'] as const)
      expect(() => pieceExportFile({ ...input(format, p), inspection: bad })).toThrow(
        ExportRefused,
      );
    const off = structuredClone(p.r.inspection!);
    off.parts[0]!.bbox_mm[0][2] -= 1;
    expect(() => pieceExportFile({ ...input('part_glb', p), inspection: off })).toThrow(
      /not the size the spec promises/,
    );
  }, 60_000);

  it('refuses a GLB that does not hold exactly the parts', async () => {
    const p = await preview('c_table_1200x600x750');
    const other = await preview('d_cabinet_3_drawers');
    expect(() => pieceExportFile({ ...input('part_glb', p), glb: other.r.outputs.glb! })).toThrow(
      ExportRefused,
    );
  }, 60_000);
});

describe('the geom-export payload', () => {
  const never = (() => {
    throw new Error('no database call expected');
  }) as unknown as Sql;
  const storage = { read: never, write: never, remove: never } as never;

  it('is refused before any database call when it carries a spec or a bad field', async () => {
    const good = {
      export_id: '00000000-0000-4000-8000-000000000001',
      plan_id: '00000000-0000-4000-8000-000000000002',
      plan_version: 1,
      object_id: 'desk_1',
      format: 'part_glb',
    };
    for (const bad of [
      { ...good, spec: {} },
      { ...good, program: '[]' },
      { ...good, format: 'stl' },
      { ...good, object_id: '../x' },
    ])
      expect(await runGeomExport({ sql: never, storage }, bad)).toBe('refused');
  });
});
