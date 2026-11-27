import type { GenerationSpec, ProviderFeatures } from '@tatva/contracts';
import type { CompilerFragmentsV12 } from '../fragments';
import { cleanKeepList, keepListWords } from '../keep-list';
import { wallsLocked } from '../knowledge';
import { cleanLocks, locksBlock, locksKeepWalls } from '../locks';
import { INSTRUCTION_MAX } from './v2';
import { compileV11, type V11Options } from './v11';
import type { SectionIdV3 } from './v3';
import type { CompileWarning } from './v2';

/** The v12 sections: v3's ids plus `locks`, placed right after `preservation`. */
export type SectionIdV12 = SectionIdV3 | 'locks';

export interface V12Options extends Omit<V11Options, 'fragments' | 'lockedWalls' | 'reserve'> {
  fragments: CompilerFragmentsV12;
  /** The elements kept from the chosen design (the run's base picture); empty: plain v11. */
  locks?: readonly string[] | null;
}

/**
 * Compiler v12 (T2 lock elements, Tatva 2.0): v11 plus a `locks` section when the member
 * regenerates keeping locked elements. The first picture is then the chosen design (not the room
 * photo); the block says so and asks to keep each locked element exactly (shape, colour, material,
 * pattern, position), says the locks win over the palette and material lines, and lets everything
 * else change to the concept. A walls lock moves the main colour off the walls (as v11 does for a
 * kept wall). Records `compiler_version = 12`, prompt `c12`. v1 to v11 stay byte-identical.
 *
 * Length: the block is never dropped and always names every lock. v11 runs with the block's length
 * reserved (`reserve`), so v11's own order of giving way (design knowledge, unsure facts, textures,
 * named lists, room logic, then the member's words) makes room. When the room alone still fills the
 * 3800 characters, in order until it fits (`LOCK_TRIM_STEPS_V12`): the room facts go (the first
 * picture now shows the room), the block takes its short wording, the negative list goes, the
 * style's light, furniture and material sentences, the stored preferences, the reference guidance,
 * the style down to its name and the palette jobs, and last the chat keep list sentence (the chosen
 * design already shows what it kept). The system rules, the architecture, doors, fixed elements,
 * wall items, sacred and personal items, the palette jobs and the locks always stay. Tested to fit
 * at the largest inputs the contracts allow (12 keep items, 8 locks of 40 characters, 3 references,
 * preferences, the longest room). With no locks, v12 is exactly v11.
 */
export function compileV12(
  spec: GenerationSpec,
  features: ProviderFeatures,
  o: V12Options,
): { sections: { id: SectionIdV12; text: string }[]; warnings: CompileWarning[] } {
  const { locks: rawLocks, ...rest } = o;
  const locks = cleanLocks(rawLocks);
  if (locks.length === 0) return compileV11(spec, features, rest);
  const wallsKept = wallsLocked(spec, o.keepList);
  const block = locksBlock(o.fragments, locks, false, wallsKept);
  const r = compileV11(spec, features, {
    ...rest,
    reserve: block.length + 1,
    ...(locksKeepWalls(locks) ? { lockedWalls: true } : {}),
  });
  let sections: { id: SectionIdV12; text: string }[] = [];
  for (const s of r.sections) {
    sections.push(s);
    if (s.id === 'preservation') sections.push({ id: 'locks', text: block });
  }
  const warnings = [...r.warnings];
  const keep = cleanKeepList(o.keepList);
  // The chat keep list's exact sentence (v6 to v11 append it to the preservation section).
  const keepSentence = keep.length
    ? o.fragments['preservation.keep_list'].replace('{items}', keepListWords(keep))
    : '';
  for (const step of LOCK_TRIM_STEPS_V12) {
    if (length(sections) <= INSTRUCTION_MAX) break;
    if (!warnings.includes('trimmed')) warnings.push('trimmed');
    sections = sections.map((x) => {
      if (step === 'room_facts' && x.id === 'room_facts') return { ...x, text: '' };
      if (
        step === x.id &&
        (x.id === 'negative' || x.id === 'preferences' || x.id === 'reference_guidance')
      )
        return { ...x, text: '' };
      if (step === 'short_block' && x.id === 'locks')
        return { ...x, text: locksBlock(o.fragments, locks, true, wallsKept) };
      if (step === 'style_core' && x.id === 'style') return { ...x, text: styleCore(x.text) };
      if (step === 'keep_list' && x.id === 'preservation' && keepSentence)
        return { ...x, text: x.text.replace(keepSentence, '').replace(/\s+/g, ' ').trim() };
      if (x.id === 'style' && step.startsWith('style_') && step !== 'style_core') {
        const label = {
          style_light: 'Light',
          style_furniture: 'Furniture',
          style_materials: 'Materials',
        }[step as 'style_light' | 'style_furniture' | 'style_materials'];
        return { ...x, text: dropSentence(x.text, label) };
      }
      return x;
    });
  }
  return { sections, warnings };
}

/** What gives way, in order, when the room alone leaves too little room for the locks block. */
export const LOCK_TRIM_STEPS_V12 = [
  'room_facts',
  'short_block',
  'negative',
  'style_light',
  'style_furniture',
  'style_materials',
  'preferences',
  'reference_guidance',
  'style_core',
  'keep_list',
] as const;

const length = (x: { text: string }[]) =>
  x.filter((y) => y.text).reduce((n, y) => n + y.text.length + 1, -1);

/** The style section cut to the style's name and the palette jobs (always kept). */
function styleCore(text: string): string {
  const name = /^Style: [^.]*\./.exec(text)?.[0];
  const palette = /Colours by job: [^.]*\./.exec(text)?.[0];
  return [name, palette].filter(Boolean).join(' ');
}

/** The style section without its "<label>: ...." sentence. */
function dropSentence(text: string, label: string): string {
  return text
    .replace(new RegExp(`(^| )${label}: [^.]*\\.`), '')
    .replace(/\s+/g, ' ')
    .trim();
}
