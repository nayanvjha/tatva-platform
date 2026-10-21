# Part 3 integration plan

Part 3 is roadmap phase P8, Discovery and public web (`TATVA-DOCS/17-BUILD-ROADMAP/02-MASTER-ROADMAP.md`, lines 1346 to 1485). It has no image-editing, CAD or AI items. Nothing from the Storytold repositories is required.

| P8 item | Benefit from this work | Status |
|---|---|---|
| P8.4-03 SEO-004 `og:image`, `og:image:width`, `og:image:height` must point to a public derivative with its size | `encodeDerivative` returns `width` and `height` for every derivative. P8 decides where to store them: a `files.variants_meta` jsonb or width and height keys next to the variant | **ready to use**; storage decision open (P3-D1) |
| P8.2-04 and P8.2-05 public profile and project payloads | the payload can carry derivative sizes, so web and mobile reserve layout space (Core Web Vitals, P8.4-08) | depends on P3-D1 |
| P8.4-08 Core Web Vitals budget | measured encoder cost (`COMPATIBILITY_AND_BENCHMARKS.md`) informs worker sizing; no change to the web path | informational |
| Profile links | `classifyExternalUrl` (EXT-102) | **not needed**: no user-typed URL field exists (checked `packages/contracts/src/professionals.ts` and all migrations, 21 Oct 2026) |

## Steps

1. Merge PoC-N1 after review. It is behaviour-preserving, and its tests prove byte equality.
2. P8.1: decide P3-D1 (where derivative sizes live) in the P8 migration, `0009_discovery_leads.sql` or a sibling. Then backfill existing files in an idempotent worker job that reads each stored derivative's size with `sharp(...).metadata()`.
3. P8.2: include `{ url, width, height }` for public images in the public payloads.
4. P8.4-03: render `og:image:*` from that payload, with the fixed brand image as the fallback.

## Acceptance

- Playwright reads `og:image:width` and `og:image:height`, and they equal the derivative's real size.
- A held image is never the `og:image`.
- The worker suite stays green.
