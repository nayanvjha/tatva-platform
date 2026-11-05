-- 0030 file purpose library_asset: Track C Part 3 (TC-3, D-TC-37). A staff-uploaded content library image
-- (29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY/CONTENT_INGESTION_PIPELINE.md step 4). Its own file, as every
-- enum append (D-TC-36): the value is first used by 0031, after this transaction commits. Server-only: a member
-- can never create it (contracts SERVER_ONLY_PURPOSES). Seam with Track A (files): recorded as D-TC-37.
ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'library_asset';
