import type { SceneObject } from '@tatva/contracts';
import type { DesignCommand } from './commands';
import { DEMO_LIBRARY, DEMO_MATERIALS, libraryMaterial } from './library';
import { parseLength } from './units';

/**
 * Typed edits on a selected object (master prompt §10), read by fixed patterns, not a language
 * model. It understands a small, stated grammar and says so when it does not:
 *   "make it 3 feet wide", "width 1200", "depth 45 cm", "height 7 ft"
 *   "make this bench 6 inches shorter", "10 cm deeper", "1 ft wider"
 *   "rotate", "turn 90", "use a darker wood finish", "lighter", "oak", "walnut"
 *   "replace with a sliding wardrobe", "swap for the 4 ft bench"
 * A future LLM layer would produce the same `DesignCommand`s and go through the same validator.
 */
export type ParsedEdit =
  { ok: true; commands: DesignCommand[]; summary: string } | { ok: false; reason: string };

const DIMENSION_WORDS: Record<string, 'width_mm' | 'depth_mm' | 'height_mm'> = {
  wide: 'width_mm',
  width: 'width_mm',
  long: 'width_mm',
  length: 'width_mm',
  deep: 'depth_mm',
  depth: 'depth_mm',
  tall: 'height_mm',
  high: 'height_mm',
  height: 'height_mm',
};

const RELATIVE_WORDS: Record<string, ['width_mm' | 'depth_mm' | 'height_mm', 1 | -1]> = {
  longer: ['width_mm', 1],
  wider: ['width_mm', 1],
  shorter: ['width_mm', -1],
  narrower: ['width_mm', -1],
  deeper: ['depth_mm', 1],
  shallower: ['depth_mm', -1],
  taller: ['height_mm', 1],
  higher: ['height_mm', 1],
  lower: ['height_mm', -1],
};

const LENGTH = `([\\d.]+\\s*(?:mm|cm|m|ft|feet|foot|in|inch|inches|'|")?(?:\\s*[\\d.]+\\s*(?:in|inch|inches|"))?)`;

export function parseEdit(text: string, target: SceneObject): ParsedEdit {
  const t = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t) return { ok: false, reason: 'Type what to change.' };

  // Relative resize: "<length> shorter". Only the one dimension changes; the validator then
  // rechecks the room (doc 06 §5: one parameter, the rest of the design kept).
  for (const [word, [field, sign]] of Object.entries(RELATIVE_WORDS)) {
    const m = new RegExp(`${LENGTH}\\s*${word}\\b`).exec(t);
    if (!m) continue;
    const delta = parseLength(m[1]!.replace(/feet|foot/, 'ft'));
    if (delta === null) return { ok: false, reason: `Could not read "${m[1]}" as a length.` };
    const mm = target[field] + sign * delta;
    if (mm < 10) return { ok: false, reason: `That would make it ${mm} mm, too small.` };
    return {
      ok: true,
      commands: [{ type: 'resize', id: target.id, [field]: mm }],
      summary: `${target.label}: ${field.replace('_mm', '')} ${target[field].toLocaleString('en-IN')} to ${mm.toLocaleString('en-IN')} mm`,
    };
  }

  // Resize: "<length> wide" or "width <length>".
  for (const [word, field] of Object.entries(DIMENSION_WORDS)) {
    const after = new RegExp(
      `([\\d.]+\\s*(?:mm|cm|m|ft|feet|foot|in|inch|inches|'|")?(?:\\s*[\\d.]+\\s*(?:in|inch|inches|"))?)\\s*${word}\\b`,
    ).exec(t);
    const before = new RegExp(
      `\\b${word}\\s*(?:to|of|=)?\\s*([\\d.]+\\s*(?:mm|cm|m|ft|feet|foot|in|inch|inches|'|")?(?:\\s*[\\d.]+\\s*(?:in|inch|inches|"))?)`,
    ).exec(t);
    const raw = (after ?? before)?.[1];
    if (raw) {
      const mm = parseLength(raw.replace(/feet|foot/, 'ft'));
      if (mm === null) return { ok: false, reason: `Could not read "${raw}" as a length.` };
      return {
        ok: true,
        commands: [{ type: 'resize', id: target.id, [field]: mm }],
        summary: `${target.label}: ${field.replace('_mm', '')} to ${mm.toLocaleString('en-IN')} mm`,
      };
    }
  }

  if (/\b(rotate|turn)\b/.test(t)) {
    const deg = /(\d+)\s*(?:deg|degrees|°)?/.exec(t);
    const by = deg ? Number(deg[1]) : 90;
    return {
      ok: true,
      commands: [{ type: 'rotate', id: target.id, rotation_deg: target.rotation_deg + by }],
      summary: `${target.label}: turned ${by}°`,
    };
  }

  const replace = /\b(?:replace|swap)\b.*\b(?:with|for)\b (.+)$/.exec(t);
  if (replace) {
    const words = replace[1]!
      .replace(/\b(a|an|the)\b/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    const scored = DEMO_LIBRARY.map((item) => ({
      item,
      score: words.filter((w) => item.label.toLowerCase().includes(w) || item.category.includes(w))
        .length,
    }))
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score);
    const best = scored[0];
    if (!best) return { ok: false, reason: `No library item matches "${replace[1]}".` };
    return {
      ok: true,
      commands: [{ type: 'replace_item', id: target.id, catalog_id: best.item.id }],
      summary: `${target.label} replaced with ${best.item.label}`,
    };
  }

  const current = libraryMaterial(target.material_id);
  const named = DEMO_MATERIALS.find(
    (m) =>
      t.includes(m.label.toLowerCase()) ||
      (m.tag_slug !== null && new RegExp(`\\b${m.tag_slug}\\b`).test(t)),
  );
  if (named) {
    return {
      ok: true,
      commands: [{ type: 'set_material', id: target.id, material_id: named.id }],
      summary: `${target.label}: ${named.label}`,
    };
  }
  const tone = /\bdarker\b/.test(t) ? 'dark' : /\blighter\b/.test(t) ? 'light' : null;
  if (tone && current) {
    const group = (f: string) => (f === 'wood' || f === 'veneer' ? 'wood' : f);
    const same = DEMO_MATERIALS.filter(
      (m) => m.tone === tone && group(m.family) === group(current.family),
    );
    const pick = same.find((m) => m.id !== current.id);
    if (!pick)
      return { ok: false, reason: `No ${tone}er finish in the same family as ${current.label}.` };
    return {
      ok: true,
      commands: [{ type: 'set_material', id: target.id, material_id: pick.id }],
      summary: `${target.label}: ${current.label} to ${pick.label}; the rest of the room is unchanged`,
    };
  }

  return {
    ok: false,
    reason:
      'Try a size ("3 ft wide"), a finish ("darker wood", "oak"), "rotate", or "replace with …".',
  };
}
