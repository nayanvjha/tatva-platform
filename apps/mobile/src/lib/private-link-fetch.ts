import { z } from 'zod';
import { api } from './api';

/** `GET /files/{id}/link` (LIVE-03): the owner's 5-minute signed link, as data. */
export const FileLink = z.object({ url: z.string().url(), expires_at: z.string() });

export async function fetchPrivateLink(
  fileId: string,
  variant: 'display' | 'thumb',
): Promise<{ url: string; expiresAt: number }> {
  const link = await api.request(`/files/${encodeURIComponent(fileId)}/link?variant=${variant}`, {
    schema: FileLink,
  });
  return { url: link.url, expiresAt: Date.parse(link.expires_at) };
}
