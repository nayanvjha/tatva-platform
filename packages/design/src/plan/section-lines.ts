import { PlanLimits, SECTION_MIN_MM, type PlanScene, type PlanSectionLine } from '@tatva/contracts';
import { PlanCommandError } from './errors';
import { nextPlanId, planLevel } from './model';

/**
 * Scenario 2 W2.06: section lines are drawn once and saved in the scene; each change is one plan
 * command (one undo step, one entry in the version history). Only the line is stored; the cut is
 * computed from the model whenever it is viewed (`views/section.ts`).
 */
type At = { x_mm: number; y_mm: number };
export type SectionLineCommand =
  | {
      type: 'add_section_line';
      level_id: string;
      a: At;
      b: At;
      look?: 'left' | 'right';
      name?: string;
      id?: string;
    }
  | {
      type: 'update_section_line';
      id: string;
      a?: At;
      b?: At;
      look?: 'left' | 'right';
      name?: string;
    }
  | { type: 'remove_section_line'; id: string };

const r = (v: number) => Math.round(v);
export const SECTION_TOO_SHORT = `A section line must be at least ${SECTION_MIN_MM.toLocaleString('en-IN')} mm long.`;

function check(a: At, b: At): void {
  if (Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm) < SECTION_MIN_MM)
    throw new PlanCommandError(SECTION_TOO_SHORT);
}

export function sectionLines(plan: PlanScene): readonly PlanSectionLine[] {
  return plan.section_lines ?? [];
}

export function applySectionLineCommand(plan: PlanScene, c: SectionLineCommand): PlanScene {
  const lines = sectionLines(plan);
  switch (c.type) {
    case 'add_section_line': {
      try {
        planLevel(plan, c.level_id);
      } catch {
        throw new PlanCommandError(`No level ${c.level_id}.`);
      }
      if (lines.length >= PlanLimits.section_lines)
        throw new PlanCommandError(
          `A plan can hold up to ${PlanLimits.section_lines} section lines.`,
        );
      check(c.a, c.b);
      const id = c.id ?? nextPlanId(plan, 'section');
      if (lines.some((l) => l.id === id)) throw new PlanCommandError(`Section line ${id} exists.`);
      const line: PlanSectionLine = {
        id,
        level_id: c.level_id,
        name: (c.name?.trim() || `Section ${String.fromCharCode(65 + (lines.length % 26))}`).slice(
          0,
          60,
        ),
        a: { x_mm: r(c.a.x_mm), y_mm: r(c.a.y_mm) },
        b: { x_mm: r(c.b.x_mm), y_mm: r(c.b.y_mm) },
        look: c.look ?? 'left',
      };
      return { ...plan, section_lines: [...lines, line] };
    }
    case 'update_section_line': {
      const old = lines.find((l) => l.id === c.id);
      if (!old) throw new PlanCommandError(`No section line ${c.id}.`);
      const a = c.a ? { x_mm: r(c.a.x_mm), y_mm: r(c.a.y_mm) } : old.a;
      const b = c.b ? { x_mm: r(c.b.x_mm), y_mm: r(c.b.y_mm) } : old.b;
      check(a, b);
      const next: PlanSectionLine = {
        ...old,
        a,
        b,
        ...(c.look ? { look: c.look } : {}),
        ...(c.name?.trim() ? { name: c.name.trim().slice(0, 60) } : {}),
      };
      return { ...plan, section_lines: lines.map((l) => (l.id === c.id ? next : l)) };
    }
    case 'remove_section_line': {
      if (!lines.some((l) => l.id === c.id)) throw new PlanCommandError(`No section line ${c.id}.`);
      return { ...plan, section_lines: lines.filter((l) => l.id !== c.id) };
    }
  }
}
