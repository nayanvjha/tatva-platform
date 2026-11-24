-- 0070 Spatial explanations (SI-008, TATVA-DOCS/39-SPATIAL-INTELLIGENCE). The AI capability
-- `spatial_explain`: a model rewords the engine's own explanation of a Spatial finding as prose and
-- never sets a number, score, severity or verdict. Seed 061 adds its switch (off), limit, route and
-- prompt row. A value added with ALTER TYPE ... ADD VALUE cannot be used in the transaction that adds
-- it, so nothing in this file uses it. Additive and forward-only.

ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'spatial_explain';
