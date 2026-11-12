import { REGIONAL_MATERIAL_NOTES } from './regional-materials';
import { ROOM_TABLE } from './rooms';
import type { FigureBasis } from './sources';
import { STORAGE_ELEMENTS } from './storage';
import { HOME_TYPOLOGIES } from './typologies';
import { VASTU_RULE_SETS } from './vastu';
import { wetAreaFigures } from './wet-areas';

/** DS-051: every figure (and every sourced note) in the India data with where it sits, for the
 * registry-integrity test and the research document's review table. */
export function allIndiaFigures(): { where: string; basis: FigureBasis }[] {
  const out: { where: string; basis: FigureBasis }[] = [];
  for (const r of Object.values(ROOM_TABLE)) {
    out.push({ where: `room ${r.key} minimum`, basis: r.min_source });
    out.push({ where: `room ${r.key} target`, basis: r.target_source });
  }
  for (const t of Object.values(HOME_TYPOLOGIES)) {
    out.push({ where: `typology ${t.id} description`, basis: t.description_source });
    for (const [k, v] of Object.entries(t.target_overrides))
      out.push({ where: `typology ${t.id} ${k} target`, basis: v.source });
  }
  for (const e of Object.values(STORAGE_ELEMENTS))
    for (const s of e.sizes) out.push({ where: `storage ${e.id} ${s.label}`, basis: s.source });
  for (const n of REGIONAL_MATERIAL_NOTES)
    out.push({ where: `regional note ${n.id}`, basis: n.source });
  for (const set of Object.values(VASTU_RULE_SETS))
    for (const p of set.preferences) {
      out.push({ where: `vastu ${set.id} ${p.id}`, basis: { source_id: p.source_id } });
      for (const s of p.supported_by)
        out.push({ where: `vastu ${set.id} ${p.id} support`, basis: { source_id: s } });
    }
  // The RERA carpet area rule (india.ts) and its registered source.
  out.push({
    where: 'carpet area (RERA_CARPET_SOURCE)',
    basis: { source_id: 'rera-2016', clause: 'section 2(k)' },
  });
  // DS-052: kitchen, wet-area and ventilation figures.
  out.push(...wetAreaFigures());
  return out;
}
