import type { AiCapability, AiRunStatus, ReportTarget } from '@tatva/contracts';
import { StatusPill } from '@/components/ui/Status';
import {
  CAPABILITY_LABEL,
  provenanceRows,
  REPORT_TARGET_LABEL,
  RUN_STATUS,
  type ProvenanceSource,
} from '@/lib/ai-model';
import styles from './ai.module.css';

/**
 * ADM-21 queue "Type" cell (prompt 09 section 9): the target in staff words; an AI output names
 * its capability on a second line ("Tatva AI output" over "Room redesign").
 */
export function ReportTypeCell({
  target,
  capability = null,
}: {
  target: ReportTarget;
  capability?: AiCapability | null;
}) {
  const label = REPORT_TARGET_LABEL[target];
  if (target !== 'ai_output' || !capability) return <>{label}</>;
  return (
    <span className={styles.typeCell}>
      <span>{label}</span>
      <span className={styles.typeSecond}>{CAPABILITY_LABEL[capability]}</span>
    </span>
  );
}

/** One run status pill: tone, icon and label. */
export function RunStatusPill({ status }: { status: AiRunStatus }) {
  const s = RUN_STATUS[status];
  return <StatusPill tone={s.tone} icon={s.icon} label={s.label} />;
}

/**
 * ADM-26 provenance block (prompt 09 section 9): feature, model, prompt version, region and
 * whether data left India. Always visible to staff who can open the case; it never carries the
 * output itself, which stays behind the access reason (AiOutputGate).
 */
export function AiProvenanceBlock({
  run,
  headingLevel = 2,
}: {
  run: ProvenanceSource;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section aria-label="Tatva AI provenance" className={styles.typeCell}>
      <Heading className="t-title-3">Tatva AI provenance</Heading>
      <dl className={styles.provenance}>
        {provenanceRows(run).map((r) => (
          <div key={r.label} className={styles.fact}>
            <dt>{r.label}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
