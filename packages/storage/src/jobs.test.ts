import { describe, expect, it } from 'vitest';
import {
  cropRenderJobId,
  cropVersion,
  LIBRARY_IMPORT_JOB,
  libraryImportJobId,
  MAINTENANCE_QUEUE,
  verificationSlaJobId,
} from './jobs';
import { keys } from './storage';

describe('crop render job', () => {
  it('derives one 8 hex version per rectangle, whatever the key order', () => {
    const a = cropVersion({ x: 0, y: 0.1, w: 0.5, h: 0.5, aspect: '1:1' });
    expect(a).toMatch(/^[0-9a-f]{8}$/);
    expect(cropVersion({ aspect: '1:1', h: 0.5, w: 0.5, y: 0.1, x: 0 })).toBe(a);
    expect(cropVersion({ x: 0, y: 0.1, w: 0.5, h: 0.5, aspect: '4:3' })).not.toBe(a);
  });

  it('names jobs without a colon', () => {
    expect(cropRenderJobId('img', 'abcd1234')).toBe('crop-img-abcd1234');
    expect(cropRenderJobId('img', null)).toBe('crop-img-none');
  });
});

describe('verification SLA job', () => {
  it('names one job per case and clock, without a colon', () => {
    const due = new Date('2026-10-18T10:00:00.900Z');
    expect(verificationSlaJobId('case1', due)).toBe(
      `j08-case1-${Math.floor(due.getTime() / 1000)}`,
    );
    expect(verificationSlaJobId('case1', due)).not.toContain(':');
    expect(MAINTENANCE_QUEUE).toBe('maintenance');
  });
});

describe('crop derivative keys', () => {
  it('sit under the file prefix with the crop version, so J-15 and a new version can find them', () => {
    expect(keys.cropVariant('f1', 'abcd1234', 'display')).toBe(
      'files/f1/crop-abcd1234-display.jpg',
    );
    expect(keys.cropVariant('f1', 'abcd1234', 'thumb')).toBe('files/f1/crop-abcd1234-thumb.jpg');
  });
});

describe('library import job (TC3.4)', () => {
  it('names one job per run, without a colon', () => {
    expect(LIBRARY_IMPORT_JOB).toBe('j36-library-import');
    expect(libraryImportJobId('run1')).toBe('j36-run1');
  });
});
