'use client';

import { AdminProjectList } from '@tatva/contracts';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { adminRead } from '@/lib/admin-client';
import { longDate } from '@/lib/admin-list';
import { PROJECT_ADMIN_COPY as COPY, PROJECT_STATUS_LABEL } from '@/lib/project-record-admin';
import styles from './operations.module.css';

/** The list part, drawn from data (tested on its own). Nothing shows while the conversation has none. */
export function ConversationProjectLinks({ projects }: { projects: AdminProjectList['data'] }) {
  if (projects.length === 0) return null;
  return (
    <div>
      <p className={styles.label}>{COPY.conversationProjects}</p>
      <ul className={styles.list}>
        {projects.map((p) => (
          <li key={p.id}>
            <Link href={`/projects/${p.id}`}>{p.title}</Link>{' '}
            <span className={styles.caption}>
              {PROJECT_STATUS_LABEL[p.status]}, started {longDate(p.created_at)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The way into ADM-PR-01 from a conversation shown in the console (the message report case, PR1.4,
 * D-PR1-56). Reads `GET /admin/projects?conversation_id=` with the case's access reason (audited
 * `project.list`); shows nothing when the conversation has no project, and one quiet line if it fails.
 */
export function ConversationProjects({
  conversationId,
  reason,
}: {
  conversationId: string;
  reason: string;
}) {
  const [projects, setProjects] = useState<AdminProjectList['data'] | null | 'failed'>(null);
  useEffect(() => {
    let live = true;
    adminRead(`/projects?conversation_id=${conversationId}`, AdminProjectList, {
      accessReason: reason,
    })
      .then((list) => live && setProjects(list.data))
      .catch(() => live && setProjects('failed'));
    return () => {
      live = false;
    };
  }, [conversationId, reason]);
  if (projects === 'failed')
    return <p className={styles.caption}>{COPY.conversationProjectsFailed}</p>;
  if (projects === null) return null;
  return <ConversationProjectLinks projects={projects} />;
}
