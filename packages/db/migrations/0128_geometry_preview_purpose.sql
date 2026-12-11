-- 0128 Geometry preview files (AHS-P02.4; TATVA-AI-HOUSES-SCULTA-RESEARCH docs 25 section 6 and 26
-- section 3). `file_purpose` gains `geometry_preview`: the GLB of one furniture piece built by the
-- worker's geometry job from the piece's part spec. A value added with ALTER TYPE ... ADD VALUE
-- cannot be used in the transaction that adds it, and the migrator runs each file in its own
-- transaction, so nothing in this file uses it (0129 does, as 0106 and seed 106 split it).
-- Additive only. Rollback: none needed; Postgres cannot drop an enum value, and nothing writes it
-- while `features.part_model` is off.

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'geometry_preview';
