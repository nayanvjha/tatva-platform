import { VASTU_GUIDANCE_LINE, VASTU_RULE_SETS, type VastuCatalogueEntry } from '@tatva/design';
import { CircleCheck, CircleDashed } from 'lucide-react';
import type { Column } from '@/components/ui/DataTable';
import { StatusPill } from '@/components/ui/Status';

/**
 * EC-A-08 Vastu rules (EC-015, D-EC-1503): the words of the read-only rule table. The rules are
 * data in `@tatva/design` (BF-190 candidates, BF-195 SD-13 option A review); this page lists them
 * so staff can see what Tatva checks and where each rule comes from. It changes nothing.
 */
export const VASTU_RULES_COPY = {
  eyebrow: 'Ecosystem',
  title: 'Vastu rules',
  intro:
    'Every Vastu rule Tatva knows, with the tradition and sources it comes from. Rules in use are checked when a homeowner switches Vastu on; proposed rules are not checked.',
  tradition: (label: string) => `Tradition in use: ${label} (SD-13 option A, decided 16 Nov 2026).`,
  readOnly:
    'Read only. Rules change through a code change with a source review (BF-195), never from this page.',
  guidance: VASTU_GUIDANCE_LINE,
  caption: 'Vastu rules, in use first',
  empty: 'No Vastu rules are loaded.',
  inUse: 'In use',
  proposed: 'Proposed, not in use',
  none: 'None',
} as const;

const PRIORITY_WORDS: Record<VastuCatalogueEntry['priority'], string> = {
  strongly_preferred: 'Strongly preferred',
  preferred: 'Preferred',
  optional: 'Optional',
  context_dependent: 'Depends on the home',
};

/** The tradition's name for the page (one rule set today: SD-13 option A). */
export function vastuTraditionLabel(): string {
  return VASTU_RULE_SETS.default?.label ?? VASTU_RULES_COPY.none;
}

export function vastuRuleColumns(): Column<VastuCatalogueEntry>[] {
  return [
    {
      key: 'rule',
      label: 'Rule',
      wrap: true,
      render: (r) => (
        <>
          <span>{r.title}</span>
          <br />
          <span className="t-small">{r.id}</span>
        </>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) =>
        r.status === 'active' ? (
          <StatusPill tone="success" icon={CircleCheck} label={VASTU_RULES_COPY.inUse} />
        ) : (
          <StatusPill tone="neutral" icon={CircleDashed} label={VASTU_RULES_COPY.proposed} />
        ),
    },
    { key: 'room', label: 'Room or element', render: (r) => r.element },
    {
      key: 'direction',
      label: 'Direction',
      wrap: true,
      render: (r) => r.direction_words ?? VASTU_RULES_COPY.none,
    },
    { key: 'priority', label: 'Priority', wide: true, render: (r) => PRIORITY_WORDS[r.priority] },
    {
      key: 'explanation',
      label: 'Explanation for the homeowner',
      wrap: true,
      render: (r) => (
        <>
          <span>{r.explanation}</span>
          <br />
          <span className="t-small">{r.how_checked}</span>
        </>
      ),
    },
    {
      key: 'source',
      label: 'Tradition and sources',
      wide: true,
      wrap: true,
      render: (r) => (
        <>
          <span>{r.tradition_id}</span>
          {r.source_lines.map((s) => (
            <span key={s} className="t-small">
              <br />
              {s}
            </span>
          ))}
          {r.notes.map((n) => (
            <span key={n} className="t-small">
              <br />
              {n}
            </span>
          ))}
          {r.review_reason ? (
            <span className="t-small">
              <br />
              {r.review_reason}
            </span>
          ) : null}
        </>
      ),
    },
  ];
}
