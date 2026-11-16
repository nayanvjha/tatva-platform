import { CLIENT_EVENT_PROPS } from '@tatva/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as Design from '@tatva/design';
import { packEventProps } from '../GetDrawingsDialog';
import { buildArchitectPack, floorParts, packFileName } from './build-pack';
import { PACK_COPY } from './copy';
import { pdfText } from './pdf-text';
import { README_NAME } from './readme';
import { MONEY, onePlan, someRequirements, threePlan } from './test-plans';
import { isSafeZipPath, readZip } from './zip';

let failLevel: string | null = null;
vi.mock('@tatva/design', async (importOriginal) => {
  const real = await importOriginal<typeof Design>();
  return {
    ...real,
    planDxf: (...args: Parameters<typeof real.planDxf>) => {
      if (failLevel && args[1] === failLevel) throw new Error('Simulated DXF failure');
      return real.planDxf(...args);
    },
  };
});

afterEach(() => {
  failLevel = null;
});

const WHEN = new Date(2026, 10, 16, 10, 0, 0);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const rasterize = () => Promise.resolve(PNG);
const SHEETS = new TextEncoder().encode('%PDF-1.7 sheets');
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe('buildArchitectPack (BF-160 item 4)', () => {
  it('holds exactly the files for a one-floor plan', async () => {
    const progress: string[] = [];
    const pack = await buildArchitectPack({
      plan: onePlan(),
      status: 'user_edited',
      requirements: someRequirements(),
      units: 'imperial',
      when: WHEN,
      rasterize,
      onProgress: (t) => progress.push(t),
    });
    expect(pack.name).toBe('Our-house-for-architect-2026-11-16.zip');
    expect(pack.files).toEqual([
      '00-READ-ME-FIRST.txt',
      'Our-house-summary.pdf',
      'drawings/Our-house-ground-floor.svg',
      'drawings/Our-house-ground-floor.png',
      'cad/Our-house-ground-floor.dxf',
      'project/Our-house.tatva-plan.json',
    ]);
    expect(readZip(pack.bytes).map((e) => e.path)).toEqual(pack.files);
    expect(progress).toEqual([
      PACK_COPY['progress.summary'],
      'Adding drawings for Ground floor',
      PACK_COPY['progress.cad'],
      PACK_COPY['progress.packing'],
    ]);
    expect(pack.hasSheets).toBe(false);
  });

  it('gives three floors their drawings and CAD files, and an empty floor no drawing', async () => {
    const pack = await buildArchitectPack({
      plan: threePlan(),
      status: 'user_edited',
      requirements: null,
      units: 'metric',
      when: WHEN,
      rasterize,
    });
    expect(pack.files).toEqual([
      '00-READ-ME-FIRST.txt',
      'Our-house-summary.pdf',
      'drawings/Our-house-ground-floor.svg',
      'drawings/Our-house-ground-floor.png',
      'drawings/Our-house-first-floor.svg',
      'drawings/Our-house-first-floor.png',
      'cad/Our-house-ground-floor.dxf',
      'cad/Our-house-first-floor.dxf',
      'cad/Our-house-terrace.dxf',
      'project/Our-house.tatva-plan.json',
    ]);
    expect(pack.levelCount).toBe(3);
    const readme = dec(readZip(pack.bytes)[0]!.data);
    expect(readme).toContain('- Terrace: Empty floor (no walls yet, so no drawing); CAD file');
    expect(readme).toContain('This is a screening check, not a building approval.');
    expect(readme).toContain('16 November 2026');
  });

  it('adds the server sheets when they come back, and says so when they do not', async () => {
    const base = {
      plan: onePlan(),
      status: 'user_edited' as const,
      requirements: null,
      units: 'imperial' as const,
      when: WHEN,
    };
    const progress: string[] = [];
    const withSheets = await buildArchitectPack({
      ...base,
      sheets: () => Promise.resolve(SHEETS),
      onProgress: (t) => progress.push(t),
    });
    expect(withSheets.files.at(-1)).toBe('sheets/Our-house-drawing-sheets.pdf');
    expect(withSheets.hasSheets).toBe(true);
    expect(progress).toContain(PACK_COPY['progress.sheets']);
    expect(readZip(withSheets.bytes).at(-1)!.data).toEqual(SHEETS);

    const without = await buildArchitectPack({ ...base, sheets: () => Promise.resolve(null) });
    expect(without.files.some((f) => f.startsWith('sheets/'))).toBe(false);
    expect(without.notes).toEqual([PACK_COPY['pack.sheets_missing']]);
    expect(dec(readZip(without.bytes)[0]!.data)).toContain(PACK_COPY['pack.sheets_missing']);

    const thrown = await buildArchitectPack({
      ...base,
      sheets: () => Promise.reject(new Error('x')),
    });
    expect(thrown.hasSheets).toBe(false);
  });

  it('keeps the other floors when one CAD file fails, and names the floor', async () => {
    const plan = threePlan();
    failLevel = plan.levels.find((l) => l.name === 'First floor')!.id;
    const pack = await buildArchitectPack({
      plan,
      status: 'user_edited',
      requirements: null,
      units: 'metric',
      when: WHEN,
    });
    expect(pack.files.filter((f) => f.startsWith('cad/'))).toEqual([
      'cad/Our-house-ground-floor.dxf',
      'cad/Our-house-terrace.dxf',
    ]);
    expect(pack.notes).toContain('The CAD file for First floor could not be made.');
    expect(dec(readZip(pack.bytes)[0]!.data)).toContain('- First floor: drawing; no CAD file:');
  });

  it('leaves the pictures out when the browser cannot make them', async () => {
    const pack = await buildArchitectPack({
      plan: onePlan(),
      status: 'user_edited',
      requirements: null,
      units: 'metric',
      when: WHEN,
      rasterize: () => Promise.resolve(null),
    });
    expect(pack.files.some((f) => f.endsWith('.png'))).toBe(false);
    expect(pack.files).toContain('drawings/Our-house-ground-floor.svg');
  });

  it('holds no cost figure in any text file or in the summary', async () => {
    const pack = await buildArchitectPack({
      plan: threePlan('Sharma family home'),
      status: 'user_edited',
      requirements: someRequirements(),
      units: 'imperial',
      when: WHEN,
      rasterize,
    });
    for (const e of readZip(pack.bytes)) {
      if (e.path.endsWith('.png')) continue;
      const text = e.path.endsWith('.pdf') ? await pdfText(e.data) : dec(e.data);
      expect(text, e.path).not.toMatch(MONEY);
    }
  });

  it('only writes safe paths, even for an unfriendly plan name', async () => {
    const plan = { ...onePlan(), name: '../../etc/passwd \\ C:/Windows <x>' };
    const pack = await buildArchitectPack({
      plan,
      status: 'user_edited',
      requirements: null,
      units: 'metric',
      when: WHEN,
    });
    for (const f of pack.files) expect(isSafeZipPath(f), f).toBe(true);
    expect(pack.files[0]).toBe(README_NAME);
    expect(packFileName(plan.name, WHEN)).toBe('etcpasswd-CWindows-x-for-architect-2026-11-16.zip');
  });

  it('makes floor name parts unique', () => {
    expect(floorParts(['Ground floor', 'Ground floor', 'Floor 2'])).toEqual([
      'ground-floor',
      'ground-floor-2',
      'floor-2',
    ]);
  });

  it('gives the event counts and a flag only, as the contract allows', async () => {
    const pack = await buildArchitectPack({
      plan: threePlan(),
      status: 'user_edited',
      requirements: null,
      units: 'metric',
      when: WHEN,
      sheets: () => Promise.resolve(SHEETS),
    });
    const props = packEventProps(pack);
    expect(props).toEqual({ level_count: 3, has_sheets: true, file_count: pack.files.length });
    expect(CLIENT_EVENT_PROPS.plan_pack_downloaded.parse(props)).toEqual(props);
  });
});
