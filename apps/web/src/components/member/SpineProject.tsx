'use client';

import {
  ApprovalList,
  HomeProjectDetail,
  HomeProjectJobList,
  HomeProjectSteps,
  ProjectAssetList,
  ProjectCoverResult,
  ProjectMember,
  ProjectMemberList,
  SpineProjectList,
  type ProjectAsset,
  type ProjectAssetKind,
  type ProjectMemberRole,
  type SpineProject as SpineProjectRow,
} from '@tatva/contracts';
import { buttonClass } from '@tatva/ui-web';
import { APPROVAL_SHEET_COPY } from '@tatva/ui-web/kit/ApprovalSheet';
import { EmptyState } from '@tatva/ui-web/states/EmptyState';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import { signInFor } from '@/lib/member-shell';
import {
  APPROVAL_KIND_LABEL,
  APPROVER_ROLE_LABEL,
  activityLabel,
  assetQuery,
  JOB_STATUS_LABEL,
  KIND_LABEL,
  PROFESSIONAL_ROLE_HINT,
  ROLE_LABEL,
} from '@/lib/project-spine';
import { AssetGrid, KindChips } from './AssetGrid';
import { JourneyCard, type JourneyTools } from './JourneyCard';
import { ProjectPlans } from './ProjectPlans';
import { RequirementsSection } from './RequirementsSection';
import styles from './spine.module.css';

const formText = (d: FormData, k: string): string => {
  const v = d.get(k);
  return typeof v === 'string' ? v : '';
};

type Head =
  | { kind: 'loading' }
  | { kind: 'ready'; project: SpineProjectRow }
  | { kind: 'gone' }
  | { kind: 'failed' };

/**
 * G-10: `/projects/[id]` with the project spine on. The project's assets by kind (with filters),
 * the people on it with their roles, and its checklist steps. Editors and the owner may remove an
 * asset; only the owner invites, changes roles and removes people; a member may leave. A project
 * the person cannot use reads "not available" (the API's 404), never "forbidden".
 *
 * W0.03: the brief is shown to every member (read-only for everyone but the owner), the jobs linked
 * to the project are listed with their professional, status and accepted estimate, and the invite
 * form offers the Professional role with one line on what it can do.
 */
export function SpineProject({
  id,
  journey,
  toPlan = false,
  uploadPlan = false,
}: {
  id: string;
  /** SMC-26: offer "Convert to plan" on this project's canvases. */
  toPlan?: boolean;
  /** PS-06 (`mvx_plan_upload_in_project`): the plan list with "Upload a plan". */
  uploadPlan?: boolean;
  /** SMC-26 (`smc_journey`): the tools a first step may open. Absent: no journey card. */
  journey?: JourneyTools;
}) {
  const [head, setHead] = useState<Head>({ kind: 'loading' });
  const [assets, setAssets] = useState<ProjectAsset[]>([]);
  const [counts, setCounts] = useState<Partial<Record<ProjectAssetKind, number>>>({});
  const [cursor, setCursor] = useState<string | null>(null);
  const [kind, setKind] = useState<ProjectAssetKind | undefined>(undefined);
  const [people, setPeople] = useState<ProjectMemberList | null>(null);
  const [steps, setSteps] = useState<HomeProjectSteps | null>(null);
  const [detail, setDetail] = useState<HomeProjectDetail | null>(null);
  const [jobs, setJobs] = useState<HomeProjectJobList | null | 'failed'>(null);
  const [approvals, setApprovals] = useState<ApprovalList | null>(null);
  const [tick, setTick] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void memberFetch('/me/projects', SpineProjectList).then((r) => {
      if (!live) return;
      if (r.status === 401) return window.location.assign(signInFor(`/projects/${id}`));
      if (!r.ok) return setHead({ kind: 'failed' });
      const p = r.data.data.find((x) => x.id === id && !x.invite_id);
      setHead(p ? { kind: 'ready', project: p } : { kind: 'gone' });
    });
    void memberFetch(`/home-projects/${id}/members`, ProjectMemberList).then(
      (r) => live && r.ok && setPeople(r.data),
    );
    void memberFetch(`/home-projects/${id}/steps`, HomeProjectSteps).then(
      (r) => live && setSteps(r.ok ? r.data : null),
    );
    void memberFetch(`/home-projects/${id}`, HomeProjectDetail).then(
      (r) => live && setDetail(r.ok ? r.data : null),
    );
    void memberFetch(`/home-projects/${id}/jobs`, HomeProjectJobList).then(
      (r) => live && setJobs(r.ok ? r.data : 'failed'),
    );
    void memberFetch(`/home-projects/${id}/approvals`, ApprovalList).then(
      (r) => live && setApprovals(r.ok ? r.data : null),
    );
    return () => {
      live = false;
    };
  }, [id, tick]);

  const load = useCallback(
    (after: string | null) =>
      memberFetch(
        `/home-projects/${id}/assets?${assetQuery({ kind }, after)}`,
        ProjectAssetList,
      ).then((r) => {
        if (!r.ok) return;
        setAssets((x) => (after ? [...x, ...r.data.data] : r.data.data));
        setCounts(r.data.counts);
        setCursor(r.data.next_cursor);
      }),
    [id, kind],
  );
  useEffect(() => {
    void load(null);
  }, [load, tick]);

  if (head.kind === 'loading')
    return (
      <p role="status" className={styles.muted}>
        Loading
      </p>
    );
  if (head.kind === 'gone')
    return (
      <EmptyState icon="project" title="This project is not available" headingLevel={1}>
        It may have been deleted, or you may no longer have access.
      </EmptyState>
    );
  if (head.kind === 'failed')
    return (
      <div role="alert" className={styles.page}>
        <p>Something went wrong on our side.</p>
        <button
          type="button"
          className={buttonClass('secondary', 'md')}
          onClick={() => setTick((n) => n + 1)}
        >
          Try again
        </button>
      </div>
    );

  const p = head.project;
  const canEdit = p.role === 'owner' || p.role === 'editor' || p.role === 'professional';
  const owner = p.role === 'owner';

  const remove = async (a: ProjectAsset) => {
    const r = await memberFetch(`/home-projects/${id}/assets/${a.id}`, null, { method: 'DELETE' });
    if (r.ok) {
      setNotice(`Removed ${a.title} from this project. The original is unchanged.`);
      setTick((n) => n + 1);
    }
  };

  const makeCover = async (a: ProjectAsset) => {
    const r = await memberFetch(`/home-projects/${id}/assets/${a.id}/cover`, ProjectCoverResult, {
      method: 'POST',
      body: {},
    });
    if (r.ok) {
      setHead({ kind: 'ready', project: { ...p, cover_file_id: r.data.cover_file_id } });
      setNotice(`${a.title} is now the project cover.`);
    } else setNotice('That picture could not be made the cover.');
  };

  const invite = async (form: HTMLFormElement) => {
    const data = new FormData(form);
    const r = await memberFetch(`/home-projects/${id}/members`, ProjectMember, {
      method: 'POST',
      body: {
        phone: formText(data, 'phone'),
        role: (formText(data, 'role') || 'viewer') as ProjectMemberRole,
      },
    });
    if (r.ok) {
      form.reset();
      setNotice(
        'Invitation added. They will see it in Projects when they sign in with that number.',
      );
      setTick((n) => n + 1);
    } else
      setNotice(
        r.status === 422
          ? 'This project already has as many people as it can hold.'
          : 'That invitation could not be added.',
      );
  };

  const removePerson = async (memberId: string, self: boolean) => {
    const r = await memberFetch(`/home-projects/${id}/members/${memberId}`, null, {
      method: 'DELETE',
    });
    if (r.ok && self) window.location.assign('/projects');
    else if (r.ok) setTick((n) => n + 1);
  };

  return (
    <article className={styles.page} aria-labelledby="project-title">
      <Link href="/projects">All projects</Link>
      <div className={styles.head}>
        <h1 id="project-title" className="t-title-1">
          {p.name}
        </h1>
        <span className={styles.muted}>
          {activityLabel(p.last_activity_at)}
          {owner ? '' : ` · ${ROLE_LABEL[p.role]}`}
        </span>
      </div>
      {notice ? (
        <p role="status" className={styles.muted}>
          {notice}
        </p>
      ) : null}

      {journey ? (
        <JourneyCard id={id} owner={owner} canEdit={canEdit} tools={journey} onShow={setKind} />
      ) : null}
      {uploadPlan ? (
        <ProjectPlans projectId={id} plans={detail ? detail.plans : null} canAdd={canEdit} />
      ) : null}
      <BriefSection detail={detail} owner={owner} />
      {/* W1.10: each requirement with Met, Open or Conflict. */}
      <RequirementsSection projectId={id} canConfirm={owner || p.role === 'professional'} />

      <section className={styles.section} aria-labelledby="jobs-title" data-testid="jobs">
        <h2 id="jobs-title" className="t-title-3">
          Jobs
        </h2>
        {jobs === null ? (
          <p role="status" className={styles.muted}>
            Loading
          </p>
        ) : jobs === 'failed' ? (
          <p className={styles.muted}>Jobs could not be loaded. Try again later.</p>
        ) : jobs.data.length === 0 ? (
          <p className={styles.muted}>
            No jobs yet. When a professional starts a job for this project, it shows here.
          </p>
        ) : (
          <ul className={styles.people}>
            {jobs.data.map((j) => (
              <li key={j.id} className={styles.person}>
                {/* MVP-T16: the job's own page, where the homeowner decides on the web. */}
                <Link href={`/projects/${id}/jobs/${j.id}`}>{j.title}</Link>
                <span className={styles.muted}>
                  {j.professional_name ?? 'Professional'} · {JOB_STATUS_LABEL[j.status]}
                  {j.accepted_estimate_version
                    ? ` · estimate version ${j.accepted_estimate_version} accepted`
                    : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {approvals ? (
        <section
          className={styles.section}
          aria-labelledby="approvals-title"
          data-testid="approvals"
        >
          <h2 id="approvals-title" className="t-title-3">
            Approvals
          </h2>
          {approvals.data.length === 0 ? (
            <p className={styles.muted}>
              No approvals yet. Every sign-off on this project is listed here, newest first.
            </p>
          ) : (
            <ul className={styles.people}>
              {approvals.data.map((a) => (
                <li key={a.id} className={styles.person}>
                  <span>
                    {APPROVAL_KIND_LABEL[a.subject_kind]}, version {a.subject_version}.{' '}
                    {APPROVAL_SHEET_COPY.decision[a.decision]}
                  </span>
                  <span className={styles.muted} title={`Hash ${a.content_hash}`}>
                    {a.approver_name}, {APPROVER_ROLE_LABEL[a.approver_role]} ·{' '}
                    {activityLabel(a.decided_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <section className={styles.section} aria-labelledby="assets-title">
        <h2 id="assets-title" className="t-title-3">
          {kind ? KIND_LABEL[kind] : 'Everything in this project'}
        </h2>
        <KindChips counts={counts} current={kind} onPick={setKind} />
        {canEdit ? (
          <Link href={`/canvas?project=${encodeURIComponent(id)}`}>New canvas in this project</Link>
        ) : null}
        {assets.length === 0 ? (
          <EmptyState icon="library" title="Nothing here yet" headingLevel={2}>
            Save designs from Collections into this project, and your plans and room versions will
            join them.
          </EmptyState>
        ) : (
          <AssetGrid
            assets={assets}
            label={`Items in ${p.name}`}
            onRemove={canEdit ? (a) => void remove(a) : undefined}
            onMakeCover={canEdit ? (a) => void makeCover(a) : undefined}
            coverFileId={p.cover_file_id}
            toPlan={toPlan && canEdit}
          />
        )}
        {cursor ? (
          <button
            type="button"
            className={buttonClass('secondary', 'md')}
            onClick={() => void load(cursor)}
          >
            Show more
          </button>
        ) : null}
      </section>

      <section className={styles.section} aria-labelledby="people-title">
        <h2 id="people-title" className="t-title-3">
          People
        </h2>
        <ul className={styles.people} data-testid="people">
          <li className={styles.person}>
            <span>{people?.owner_first_name ?? 'Owner'}</span>
            <span className={styles.muted}>{ROLE_LABEL.owner}</span>
          </li>
          {(people?.data ?? []).map((m) => (
            <li key={m.id} className={styles.person}>
              <span>
                {m.first_name ?? (m.phone_last4 ? `Number ending ${m.phone_last4}` : 'Invited')}
                {m.status === 'invited' ? <span className={styles.muted}> · invited</span> : null}
              </span>
              <span className={styles.muted}>{ROLE_LABEL[m.role]}</span>
              {owner ? (
                <button
                  type="button"
                  className={styles.chip}
                  onClick={() => void removePerson(m.id, false)}
                >
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        {owner ? (
          <form
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              void invite(e.currentTarget);
            }}
          >
            <label>
              Phone number
              <input
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                required
                minLength={8}
                maxLength={20}
              />
            </label>
            <label>
              Role
              <select name="role" defaultValue="viewer">
                <option value="viewer">{ROLE_LABEL.viewer}</option>
                <option value="commenter">{ROLE_LABEL.commenter}</option>
                <option value="editor">{ROLE_LABEL.editor}</option>
                <option value="professional">{ROLE_LABEL.professional}</option>
              </select>
            </label>
            <p className={styles.muted} id="professional-hint">
              {PROFESSIONAL_ROLE_HINT}
            </p>
            <button type="submit" className={buttonClass('primary', 'md')}>
              Invite
            </button>
          </form>
        ) : (
          <LeaveButton members={people} onLeave={(memberId) => void removePerson(memberId, true)} />
        )}
      </section>

      {steps && steps.items.length ? (
        <section className={styles.section} aria-labelledby="steps-title">
          <h2 id="steps-title" className="t-title-3">
            Steps
          </h2>
          <ol className={styles.steps}>
            {steps.items.map((s) => (
              <li key={s.id}>
                {s.title}
                {s.done ? <span className={styles.muted}> · done</span> : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </article>
  );
}

const HOME_LABEL: Record<string, string> = {
  apartment: 'Apartment',
  independent_house: 'Independent house',
  row_house: 'Row house',
  villa: 'Villa',
};

/** W0.03: the brief every member designs to; only the owner changes it (on the plan pages). */
function BriefSection({ detail, owner }: { detail: HomeProjectDetail | null; owner: boolean }) {
  if (!detail) return null;
  const b = detail.brief;
  const req = detail.requirements as Record<string, unknown> | null;
  const noted = req
    ? Object.entries(req).filter(
        ([k, v]) =>
          !['schema', 'sources', 'city_rule_set_id'].includes(k) &&
          v !== null &&
          v !== undefined &&
          !(Array.isArray(v) && v.length === 0),
      ).length
    : 0;
  return (
    <section className={styles.section} aria-labelledby="brief-title" data-testid="brief">
      <h2 id="brief-title" className="t-title-3">
        Brief
      </h2>
      {b ? (
        <p>
          {HOME_LABEL[b.home] ?? 'Home'} · {b.bedrooms} bedroom{b.bedrooms === 1 ? '' : 's'} ·{' '}
          {b.bathrooms} bathroom{b.bathrooms === 1 ? '' : 's'} ·{' '}
          {b.kitchen === 'open' ? 'open kitchen' : 'closed kitchen'}
        </p>
      ) : (
        <p className={styles.muted}>No brief written yet.</p>
      )}
      <p className={styles.muted}>
        {noted > 0 ? `${noted} requirements noted.` : 'No requirements noted yet.'}
        {owner ? '' : ' Read only: the owner keeps the brief up to date.'}
      </p>
    </section>
  );
}

/** A member leaves (their own membership row, which the members list names). */
function LeaveButton({
  members,
  onLeave,
}: {
  members: ProjectMemberList | null;
  onLeave: (id: string) => void;
}) {
  const own = members?.viewer_member_id;
  if (!own) return null;
  return (
    <button type="button" className={buttonClass('secondary', 'md')} onClick={() => onLeave(own)}>
      Leave this project
    </button>
  );
}
