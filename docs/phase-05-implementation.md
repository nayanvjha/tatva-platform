# Phase 5 (P5 Media): implementation record

Specification: `TATVA_DEVELOPMENT_SPECIFICATION_v1.1` §2 row P5, §7 M4; `08-TATVA-MVP-API.md` §2.7; `10-TATVA-MVP-SECURITY.md` §6; `07-TATVA-MVP-DATABASE.md` §3.6.1; `15-SOLO-EXECUTION` §3 T-4 (MVP-D-096). Status key as in the P1 record.

P5 objective: safe images. Presigned POST; worker re-encode, metadata strip, moderation, held-for-review; signed URLs; batch M4 (`files`). Definition of done: FILE MUSTs pass (minus ClamAV, D-P5-01).

## Slice 1 (3 October 2026): files table, files API, J-12 media worker

| Item | Status | Where |
|---|---|---|
| Migration 0006 (batch M4): `files` with every 07 constraint; foreign keys `professionals.cover_file_id` (D-P4-01) and `data_requests.export_file_id` (D-P3-19) | IMPLEMENTED | `packages/db/migrations/0006_files.sql` |
| `@tatva/storage`: keys, presigned POST (exact key, type and size, 10 minutes), 5-minute signed GET with the stored type, object I/O, magic-byte sniffing | IMPLEMENTED | `packages/storage` (D-P5-06) |
| `POST /files` (purpose rules, 413, 400, 403, L-16 100 per hour), `POST /files/{id}/complete` (409 `UPLOAD_MISSING`, queues J-12, re-queues while pending), `GET /files/{id}/status`, `GET /files/{id}` (302, owner only), `DELETE /files/{id}` (409 `FILE_IN_USE` for a cover) | IMPLEMENTED | `apps/api/src/modules/files` (D-P5-07) |
| J-12: size and checksum re-check, magic bytes (JPEG, PNG, WebP only), full decode and re-encode, orientation applied, all metadata removed (EXIF GPS absent), 50 MP limit, three derivatives, display at most 1.5 MB | IMPLEMENTED | `apps/worker/src/media/process-file.ts` (D-P5-01, D-P5-02, D-P5-03) |
| Moderation of cover and portfolio images; flagged images held (`moderation_status = flagged`); verification and message images never sent | IMPLEMENTED (Rekognition call untested against AWS: BLOCKED on the AWS account) | `apps/worker/src/media/moderation.ts` (D-P5-04) |
| ClamAV malware scan (FILE-005) | DEFERRED | T-4, D-P5-01 |
| J-15: abandoned uploads after 24 hours, deleted files with their objects; erasure marks the person's files | IMPLEMENTED | `apps/worker/src/media/purge-files.ts`, `jobs/deletion.ts` (D-P5-08) |
| Box role: S3 object and list permissions on both buckets, `rekognition:DetectModerationLabels`; lifecycle rule on `incoming/` | IMPLEMENTED (not applied: AWS) | `infra/terraform/modules/compute`, `modules/storage` |
| Local and CI S3 stand-in | IMPLEMENTED | SeaweedFS (D-P5-05): `pnpm local:up`, CI `check` job |
| NTF-14 "image held for review" notification | PLANNED (P6) | the notification concerns portfolio projects, which arrive in P6 |
| Tests | 5 API end-to-end (real presigned uploads; S3 refuses a changed size, type or key), 9 worker (EXIF GPS removal, orientation, 1.5 MB cap, polyglot payloads, six block reasons, moderation outcomes, purge, env rule), 1 schema constraint test, 2 sniffing unit tests, 1 env test | |

## Slice 2 (3 October 2026): profile image, upload in the app

| Item | Status | Where |
|---|---|---|
| `PATCH /professionals/me` accepts `cover_file_id` (own, purpose `cover`, clean and approved; 422 `FILE_NOT_READY`, 400 for someone else's file); replaced image retired; owner sees a 5-minute signed `cover_image_url` | IMPLEMENTED | `apps/api/src/modules/professionals` (D-P5-09) |
| App upload library: library or camera (`expo-image-picker`), resize and JPEG re-encode (`expo-image-manipulator`), SHA-256, presigned multipart POST with progress and cancel (`expo-file-system`), complete, status polling | IMPLEMENTED | `apps/mobile/src/lib/upload.ts` (D-P5-10) |
| UploadRow (06 §12.39): thumbnail, size, progress bar with percentage, status line (preparing, uploading, checking, ready, held, blocked, failed with the reason), Cancel, Try again, Remove | IMPLEMENTED | `apps/mobile/src/components/UploadRow.tsx` |
| P-12 profile image: current image, Choose photo, Take photo, Remove; held and blocked images explained and never applied | IMPLEMENTED | `apps/mobile/src/components/ProfileImage.tsx` |
| Camera and photo permission text | IMPLEMENTED | `app.config.ts` (`expo-image-picker` plugin; no microphone) |
| New development build containing the three native modules | IMPLEMENTED (iOS simulator) | EAS build 1598cf96 (3 Oct 2026); Android development build not rebuilt yet |
| Tests | 1 API end-to-end (cover rules and signed link), 5 app tests (declared type, size and checksum; signed fields; held; blocked; retry; camera denied) | |

## Slice 3 (3 October 2026): staff access to private files

| Item | Status | Where |
|---|---|---|
| `GET /admin/files/{id}`: JSON `{ url, expires_at, mime, width, height }` with a 5-minute link; `X-Access-Reason` required; `file.read_private` audit row with the reason; 422 `FILE_NOT_READY` while scanning; blocked, deleted and unentitled files answer 404 | IMPLEMENTED | `apps/api/src/modules/admin-files` (D-P5-11) |
| Entitlement through reports and access grants | PLANNED (P7, P14) | D-P5-11 |
| ADM-21 held-images filter in the console | PLANNED (P14) | spec P5 row "Held images in ADM-21 filter (P14)" |
| Tests | 3 API end-to-end (link, audit and reason; role entitlement; reason, pending, blocked, deleted, signed out) | |

## Visual check (3 October 2026, iPhone 16 Pro simulator, local API, worker and S3 stand-in)

Chose a photo carrying EXIF GPS in the system picker; the app re-encoded it (113 KB), uploaded it to the presigned POST, the worker processed and approved it, and P-12 showed it from its signed link with Change photo, Take photo and Remove. The stored original, display and thumb have no EXIF and no camera make. The run found and fixed two defects: `expo-crypto` `digest` refuses an ArrayBuffer at runtime (now a typed array, guarded by the test mock), and the local SeaweedFS ran out of volume slots (now `-volume.max=100`, also in CI). The failed state (Upload failed, Try again, Remove) was seen on the way.

## Design alignment, profile photo (16 Oct 2026)

The profile image flow was aligned to `tatva-media-upload` 23.3 and 23.11 (and `tatva-pro-profile` where it does not conflict). The image stays the avatar `cover_file_id`; a separate cover waits for P8.

| Item | Now matches | Where |
|---|---|---|
| Profile photo block | 96 Avatar with initials when there is none; tertiary "Choose photo" and "Take photo", then "Change photo", "Take photo" and "Remove" once set; caption "Shown at the top of your public profile once you're verified."; offline caption "Connect to the internet to upload." with the actions off | `components/ProfileImage.tsx` (D-DA-P-08) |
| States | First photo dimmed in the frame while it uploads; "Checking photo" with a running bar; applied by itself with the toast "Saved"; held: "This photo is held for review by Tatva. Your current photo stays."; not accepted: "This file could not be accepted. Choose a different photo." with Remove; upload failed with Try again and Remove; camera denied notice with "Open settings" and "Choose from photos"; "Remove your profile photo?" dialog with Keep; Save on P-12 while checking answers "Your photo is still being checked. Try again in a moment." | `ProfileImage.tsx`, `app/pro/profile.tsx` (D-DA-P-09, D-DA-P-10, D-DA-P-19) |
| UploadRow | Status words of 23.3 (Queued, Preparing, Uploading n%, Checking photo, Ready, Upload failed, Held for review, too large, wrong type, not accepted), "size · status" line, running bar while preparing or checking, actions at the row end, dimmed held thumbnail, host caption | `components/UploadRow.tsx` (D-DA-P-18) |
| Tests | 9 app tests (`src/lib/upload.test.tsx`) and 3 kit rows (`kit-p23.test.tsx`) | |

## Remaining in P5

1. Android development build with the new native modules (EAS), and the flow on the founder's phone.
2. Blocked on AWS: Rekognition against the real service, S3 and the CloudFront media domain (Terraform apply).
