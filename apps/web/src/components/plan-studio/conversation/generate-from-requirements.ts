import type { HomeRequirements, PlanBrief, RequirementField } from '@tatva/contracts';
import {
  briefFromRequirements,
  type GenerateHomeResult,
  type GenerateHomeStage,
  generateHome,
  isMultiFloorBrief,
  TOO_LONG,
} from '@tatva/design';
import { RELAX_SHOWN } from '../BriefWizard';
import { withFloorSummary } from '../FloorsStep';

/**
 * BF-032 (D-BF-0320, REVIEW): "Looks right, make my designs". The requirements become a
 * `PlanBrief` (`briefFromRequirements`, BF-030) and the layouts come from `generateHome` (BF-043),
 * the same entry point the brief wizard calls, with the wizard's default engine (`generatorV2`)
 * and the wizard's floor summary for two or three floors, so the conversation and the wizard
 * give the same layouts for the same brief. Generation is rule based and runs in the browser.
 * The layouts are shown in the wizard's existing Layouts step until BF-050 brings option cards.
 */
export type DesignBrief =
  | { ok: true; brief: PlanBrief; assumed: RequirementField[] }
  | { ok: false; needs: RequirementField[] };

/** The brief the wizard and the engine get from the requirements, or what is still needed. */
export function designBrief(req: HomeRequirements): DesignBrief {
  const b = briefFromRequirements(req);
  if (!b.ok) return b;
  return {
    ok: true,
    brief: isMultiFloorBrief(b.brief) ? withFloorSummary(b.brief) : b.brief,
    assumed: b.assumed,
  };
}

export type StartDesigns =
  | { ok: true; brief: PlanBrief; assumed: RequirementField[]; home: GenerateHomeResult }
  | { ok: false; needs: RequirementField[] };

/**
 * The mapped brief, the fields Tatva filled (`assumed`), and the engine's answer. Never called
 * with a missing plot from the screen (the button waits for it), but answers `needs` if it is.
 */
export function startDesigns(
  req: HomeRequirements,
  engine: 'v1' | 'v2',
  onStage?: (stage: GenerateHomeStage, variant: string | null, level?: string | null) => void,
): StartDesigns {
  const b = designBrief(req);
  if (!b.ok) return b;
  const home = generateHome(b.brief, null, { engine, ...(onStage ? { onStage } : {}) });
  return { ...b, home };
}

/**
 * The wizard's own explanation when no layout can be offered, as one Tatva message (requirement
 * 9): the same words the wizard's Layouts step shows. The cannot-fit screen with relax buttons is
 * BF-050.
 */
export function noLayoutsText(res: Exclude<GenerateHomeResult, { ok: true }>): string {
  const reason = res.reason ?? 'Some details of the home are missing.';
  const suggestion = res.suggestion ?? '';
  if (reason === TOO_LONG) return TOO_LONG;
  if (
    'cannot_fit' in res &&
    res.cannot_fit.relax_suggestions.slice(0, RELAX_SHOWN).some((r) => r.label === suggestion)
  )
    return reason;
  return `${reason} ${suggestion}`.trim();
}
