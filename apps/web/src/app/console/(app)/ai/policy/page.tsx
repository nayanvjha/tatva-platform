import type { Metadata } from 'next';
import { PageHeader } from '@/components/admin/PageHeader';
import { AI_POLICY_LEVELS, AI_POLICY_LINK, AI_POLICY_RULES } from '@/content/console/ai-policy';
import { requireStaff } from '@/lib/admin-session';

export const metadata: Metadata = { title: 'Tatva AI rules policy' };

/** Scenario 2 W1.03: what Tatva AI may and may not claim, with the test behind each rule. */
export default async function AiPolicyPage() {
  await requireStaff();
  return (
    <>
      <PageHeader eyebrow="Tatva AI" title={AI_POLICY_LINK} />
      <h2>What an output is</h2>
      <ul>
        {AI_POLICY_LEVELS.map((l) => (
          <li key={l.label}>
            <strong>{l.label}.</strong> {l.is} {l.isNot}
          </li>
        ))}
      </ul>
      <h2>The rules</h2>
      <ol>
        {AI_POLICY_RULES.map((r) => (
          <li key={r.title}>
            <strong>{r.title}</strong> {r.line} <small>Checked by {r.test}.</small>
          </li>
        ))}
      </ol>
    </>
  );
}
