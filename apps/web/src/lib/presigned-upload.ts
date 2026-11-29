/**
 * Scenario 2 W0.06: the browser side of a presigned upload (design asset files). The file's
 * SHA-256 is computed here so the API can check it; the bytes go straight to storage as multipart
 * form data with the signed fields first. Returns false when storage refused the upload.
 */
export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sendPresigned(
  target: { url: string; fields: Record<string, string> },
  file: Blob,
  fetcher: typeof fetch = fetch.bind(globalThis),
): Promise<boolean> {
  const form = new FormData();
  for (const [k, v] of Object.entries(target.fields)) form.append(k, v);
  form.append('file', file);
  const res = await fetcher(target.url, { method: 'POST', body: form });
  return res.ok;
}
