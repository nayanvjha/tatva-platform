import { describe, expect, it } from 'vitest';
import { FilePurpose, SERVER_ONLY_PURPOSES } from './files';
import { CreateRedesignExport, RedesignExport } from './redesign-export';

/** EC-011a (D-EC-11A01, D-EC-11A02): the export shapes and the server-only file purpose. */
describe('redesign export contracts', () => {
  it('accepts the two kinds only', () => {
    expect(CreateRedesignExport.parse({ kind: 'image' })).toEqual({ kind: 'image' });
    expect(CreateRedesignExport.parse({ kind: 'before_after' })).toEqual({ kind: 'before_after' });
    expect(CreateRedesignExport.safeParse({ kind: 'video' }).success).toBe(false);
    expect(CreateRedesignExport.safeParse({ kind: 'image', mark: false }).success).toBe(false);
  });

  it('keeps the purpose server-only', () => {
    expect(FilePurpose.options).toContain('redesign_export');
    expect(SERVER_ONLY_PURPOSES).toContain('redesign_export');
  });

  it('is strict and never carries a storage key', () => {
    const base = {
      id: '0b9c7f9a-6f1c-4f7c-9a39-1c1d8b0f7a11',
      version_id: '0b9c7f9a-6f1c-4f7c-9a39-1c1d8b0f7a12',
      project_id: '0b9c7f9a-6f1c-4f7c-9a39-1c1d8b0f7a13',
      kind: 'image',
      status: 'queued',
      stage: 'queued',
      width: null,
      height: null,
      byte_size: null,
      file_name: 'Living room, version 2, Made with Tatva AI.png',
      url: null,
      url_expires_at: null,
      failure_reason: null,
      created_at: '2026-11-21T10:00:00.000Z',
    };
    expect(RedesignExport.parse(base)).toEqual(base);
    expect(RedesignExport.safeParse({ ...base, storage_key: 'x' }).success).toBe(false);
  });
});
