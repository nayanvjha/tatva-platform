-- 0130 Furniture part model proposals (AHS-P02.7 part B, TATVA-AI-HOUSES-SCULTA-RESEARCH). The AI
-- capability `part_model`: Tatva AI proposes a family and params said by the person for one plan
-- piece; code builds the parts on a copy, the diff and the summary, and nothing is applied until a
-- person approves (AHS-P02.6). Seed 120 adds its switch (off), limit, route (the fake adapter, region
-- local) and prompt row. A value added with ALTER TYPE ... ADD VALUE cannot be used in the
-- transaction that adds it, so nothing in this file uses it. Additive and forward-only.

ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'part_model';
