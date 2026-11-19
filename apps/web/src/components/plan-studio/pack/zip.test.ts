import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { crc32, dosDateTime, isSafeZipPath, readZip, zipStore } from './zip';

const enc = (s: string) => new TextEncoder().encode(s);
const WHEN = new Date(2026, 10, 16, 14, 30, 10);

describe('crc32 (BF-160, D-BF-1600)', () => {
  it('matches the known check values', () => {
    expect(crc32(enc(''))).toBe(0);
    expect(crc32(enc('123456789'))).toBe(0xcbf43926);
    expect(crc32(enc('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
    expect(crc32(new Uint8Array([0]))).toBe(0xd202ef8d);
  });
});

describe('isSafeZipPath', () => {
  it('accepts relative forward-slash paths', () => {
    for (const p of ['00-READ-ME-FIRST.txt', 'drawings/home-ground-floor.svg', 'cad/a.dxf'])
      expect(isSafeZipPath(p), p).toBe(true);
  });

  it('refuses parent parts, leading slashes, back slashes, drives and empty parts', () => {
    for (const p of [
      '',
      '/etc/passwd',
      '../x.txt',
      'a/../../x',
      'a/./b',
      'a\\b',
      'C:/x',
      'a//b',
      'a/',
      'nul\u0000.txt',
    ])
      expect(isSafeZipPath(p), JSON.stringify(p)).toBe(false);
  });

  it('makes the writer refuse an unsafe or repeated path', () => {
    expect(() => zipStore([{ path: '../x', data: 'x' }], WHEN)).toThrow(/Unsafe/);
    expect(() => zipStore([{ path: '/x', data: 'x' }], WHEN)).toThrow(/Unsafe/);
    expect(() =>
      zipStore(
        [
          { path: 'a.txt', data: 'x' },
          { path: 'a.txt', data: 'y' },
        ],
        WHEN,
      ),
    ).toThrow(/Repeated/);
  });
});

describe('zipStore and readZip', () => {
  const entries = [
    { path: '00-READ-ME-FIRST.txt', data: 'Read me\r\nsecond line' },
    { path: 'drawings/घर-ground-floor.svg', data: '<svg xmlns="http://www.w3.org/2000/svg"/>' },
    { path: 'project/plan.bin', data: new Uint8Array([0, 1, 2, 250, 255]) },
    { path: 'empty.txt', data: '' },
  ];

  it('writes a ZIP that reads back with the same names, bytes and checksums', () => {
    const zip = zipStore(entries, WHEN);
    const back = readZip(zip);
    expect(back.map((e) => e.path)).toEqual(entries.map((e) => e.path));
    for (const [i, e] of back.entries()) {
      const want = entries[i]!.data;
      expect(e.data).toEqual(typeof want === 'string' ? enc(want) : want);
      expect(e.utf8).toBe(true);
    }
  });

  it('writes the date as MS-DOS words', () => {
    const { time, date } = dosDateTime(WHEN);
    expect(date >> 9).toBe(2026 - 1980);
    expect((date >> 5) & 0xf).toBe(11);
    expect(date & 0x1f).toBe(16);
    expect(time >> 11).toBe(14);
    expect((time >> 5) & 0x3f).toBe(30);
    expect(time & 0x1f).toBe(5);
  });

  it('opens with the system unzip tool when there is one', () => {
    let has = true;
    try {
      execFileSync('unzip', ['-v'], { stdio: 'ignore' });
    } catch {
      has = false;
    }
    if (!has) return;
    const dir = mkdtempSync(join(tmpdir(), 'bf160-'));
    try {
      const file = join(dir, 'pack.zip');
      writeFileSync(file, zipStore(entries, WHEN));
      const out = execFileSync('unzip', ['-t', file], { encoding: 'utf8' });
      expect(out).toMatch(/No errors detected/);
      // macOS's unzip is built without Unicode names and shows "?" for them, while Linux's shows
      // them as they are; the UTF-8 name is checked by `readZip` above, so only the ASCII names
      // are compared here, on both.
      const list = execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' }).trim().split('\n');
      expect(list).toHaveLength(entries.length);
      const ascii = (p: string) => /^[\x20-\x7e]+$/.test(p);
      expect(list.filter((p) => ascii(p) && !p.includes('?'))).toEqual(
        entries.map((e) => e.path).filter(ascii),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
