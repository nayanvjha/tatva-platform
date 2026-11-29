/**
 * G-04 (05_WEBSITE 4.3, prompt section 7): the rules every picture of AI output on the public site
 * must pass, in code rather than review. A demonstration is a stored output of a run that finished
 * `done` with a real provider (never the `fake` adapter), with the owner's recorded consent for
 * showcase use, shown with its input. The scene toggle needs two real images of the same frame.
 *
 * Today no source of consented showcase items exists (no consent purpose for showcase use, and
 * staff curation is G-25; options note in docs/design-system/G-04-RECORD.md), so `readShowcase`
 * returns nothing and every demonstration block is absent or says "Not set up yet".
 */
export interface DemoCandidate {
  output_file_id: string;
  input_file_id: string | null;
  run_status: string;
  provider: string;
  model_id: string;
  finished_at: string;
  /** When the owner agreed to showcase use; null when they did not. */
  showcase_consent_at: string | null;
  alt: string;
  input_alt: string;
}

export interface SiteDemo {
  outputFileId: string;
  inputFileId: string;
  label: string;
  alt: string;
  inputAlt: string;
}

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function dayMonthYear(iso: string): string {
  const d = new Date(Date.parse(iso) + IST_OFFSET_MS);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "Made with Tatva AI · {model} · {date}" (prompt task 9). */
export function aiLabel(model: string, finishedAt: string): string {
  return `Made with Tatva AI · ${model} · ${dayMonthYear(finishedAt)}`;
}

/** Why a candidate may not be shown, or null when it may. */
export function demoRefusal(c: DemoCandidate): string | null {
  if (c.provider.trim().toLowerCase() === 'fake') return 'fake_provider';
  if (c.run_status !== 'done') return 'not_done';
  if (!c.showcase_consent_at) return 'no_consent';
  if (!c.input_file_id) return 'no_input';
  if (!c.model_id.trim()) return 'no_model';
  return null;
}

export function toDemo(c: DemoCandidate): SiteDemo | null {
  if (demoRefusal(c)) return null;
  return {
    outputFileId: c.output_file_id,
    inputFileId: c.input_file_id!,
    label: aiLabel(c.model_id, c.finished_at),
    alt: c.alt.startsWith('Made with Tatva AI.') ? c.alt : `Made with Tatva AI. ${c.alt}`,
    inputAlt: c.input_alt,
  };
}

export interface ScenePair {
  daylight: { fileId: string; alt: string; credit: string };
  evening: { fileId: string; alt: string; credit: string } | null;
}

/** The toggle exists only with two real images of the same room. */
export const sceneHasToggle = (s: ScenePair | null): boolean => Boolean(s?.daylight && s.evening);

export interface Showcase {
  scene: ScenePair | null;
  compare: SiteDemo | null;
  studio: SiteDemo | null;
}

/**
 * The consented showcase items, read from stored rows only. No such rows can exist yet (see the
 * module note), so this answers nothing; G-25 adds staff curation and the consent record.
 */
export async function readShowcase(
  source: () => Promise<{ scene: ScenePair | null; demos: DemoCandidate[] }> = () =>
    Promise.resolve({ scene: null, demos: [] }),
): Promise<Showcase> {
  try {
    const { scene, demos } = await source();
    const ok = demos.map(toDemo).filter((d): d is SiteDemo => d !== null);
    return { scene, compare: ok[0] ?? null, studio: ok[1] ?? ok[0] ?? null };
  } catch {
    return { scene: null, compare: null, studio: null };
  }
}
