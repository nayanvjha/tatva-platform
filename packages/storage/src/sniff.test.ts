import { describe, expect, it } from 'vitest';
import { sniffImage } from './sniff';

const bytes = (...b: number[]) => Uint8Array.from(b);
const text = (s: string) => new TextEncoder().encode(s);

describe('sniffImage', () => {
  it('recognises JPEG, PNG and WebP by their first bytes', () => {
    expect(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(sniffImage(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('image/png');
    expect(sniffImage(text('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
  });

  it('refuses SVG, GIF, PDF, HTML, ZIP, HEIC and empty input', () => {
    expect(sniffImage(text('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffImage(text('GIF89a'))).toBeNull();
    expect(sniffImage(text('%PDF-1.7'))).toBeNull();
    expect(sniffImage(text('<!doctype html>'))).toBeNull();
    expect(sniffImage(bytes(0x50, 0x4b, 0x03, 0x04))).toBeNull();
    expect(sniffImage(text('\0\0\0\x18ftypheic'))).toBeNull();
    expect(sniffImage(bytes())).toBeNull();
  });
});
