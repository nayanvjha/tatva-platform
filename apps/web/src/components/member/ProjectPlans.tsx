'use client';

import type { HomeProjectPlan } from '@tatva/contracts';
import { buttonClass } from '@tatva/ui-web';
import { EmptyState } from '@tatva/ui-web/states/EmptyState';
import styles from './spine.module.css';

/**
 * PS-06 (`mvx_plan_upload_in_project`, SCR-73 plan card): the project's plans, each opening in the
 * Plan Studio in one tap, with "Upload a plan" for the people who may add one. The hub's project
 * is remembered for the upload page, which offers it as the default project to save to.
 */
export const PROJECT_PLANS_COPY = {
  title: 'Plans',
  upload: 'Upload a plan',
  empty: 'Bring a plan from your builder or architect.',
  emptyTitle: 'No plans yet',
  open: (title: string) => `Open plan: ${title}`,
  version: (n: number) => `Version ${n}`,
} as const;

/** The Plan Studio upload start for this project (`?upload=1&project=`). */
export const uploadPlanHref = (projectId: string) =>
  `/studio/plan?upload=1&project=${encodeURIComponent(projectId)}`;

export function ProjectPlans({
  projectId,
  plans,
  canAdd,
}: {
  projectId: string;
  /** Null while the project detail loads. */
  plans: readonly HomeProjectPlan[] | null;
  canAdd: boolean;
}) {
  if (plans === null) return null;
  return (
    <section className={styles.section} aria-labelledby="plans-title" data-testid="project-plans">
      <h2 id="plans-title" className="t-title-3">
        {PROJECT_PLANS_COPY.title}
      </h2>
      {canAdd ? (
        <a
          className={buttonClass('secondary', 'md')}
          href={uploadPlanHref(projectId)}
          data-testid="project-upload-plan"
        >
          {PROJECT_PLANS_COPY.upload}
        </a>
      ) : null}
      {plans.length === 0 ? (
        <EmptyState icon="file-upload" title={PROJECT_PLANS_COPY.emptyTitle} headingLevel={2}>
          {PROJECT_PLANS_COPY.empty}
        </EmptyState>
      ) : (
        <ul className={styles.people}>
          {plans.map((plan) => (
            <li key={plan.id} className={styles.person}>
              <a
                href={`/studio/plan?plan=${encodeURIComponent(plan.id)}`}
                aria-label={PROJECT_PLANS_COPY.open(plan.title)}
              >
                {plan.title}
              </a>
              <span className={styles.muted}>
                {PROJECT_PLANS_COPY.version(plan.current_version)} ·{' '}
                {new Date(plan.updated_at).toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
