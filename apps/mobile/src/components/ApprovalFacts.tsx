import { StyleSheet, View } from 'react-native';
import { useSignedInName } from '@/lib/auth';
import { space } from '@/theme';
import { Text } from './Text';

/**
 * Scenario 2 W0.04: the phone's half of the shared approval sheet (the web's is `ApprovalSheet` in
 * `@tatva/ui-web`, with the same words). Shown inside every accept or approve sheet before the
 * person confirms: what is approved, the version, what it covers, who approves and what it pins.
 * Read out as one group.
 */
export type ApprovalScopeWord = 'commercial' | 'design' | 'execution';

export const APPROVAL_FACTS_COPY = {
  scope: {
    commercial: 'Price and terms',
    design: 'Design',
    execution: 'Ready to build',
  } satisfies Record<ApprovalScopeWord, string>,
  decision: {
    approved: 'Approved',
    rejected: 'Rejected',
    withdrawn: 'Withdrawn',
    superseded: 'Replaced by a newer approval',
  },
  what: 'What you approve',
  version: 'Version',
  scopeLabel: 'Covers',
  who: 'Approved by',
  you: 'You',
  pinned: 'Pinned with it',
  record:
    'Saved in the project’s Approvals history with the exact version. Tatva AI never approves for you.',
} as const;

export function ApprovalFacts({
  subject,
  version,
  scope,
  pins,
}: {
  subject: string;
  version: number;
  scope: ApprovalScopeWord;
  pins?: string[];
}) {
  const C = APPROVAL_FACTS_COPY;
  const name = useSignedInName() ?? C.you;
  const rows: [string, string][] = [
    [C.what, subject],
    [C.version, String(version)],
    [C.scopeLabel, C.scope[scope]],
    [C.who, name],
    ...(pins ?? []).map((p): [string, string] => [C.pinned, p]),
  ];
  return (
    <View
      style={styles.box}
      testID="approval-facts"
      accessible
      accessibilityLabel={rows.map(([k, v]) => `${k}: ${v}`).join('. ')}
    >
      {rows.map(([k, v], i) => (
        <View key={`${k}-${i}`} style={styles.row}>
          <Text variant="caption" tone="tertiary">
            {k}
          </Text>
          <Text variant="body">{v}</Text>
        </View>
      ))}
      <Text variant="caption" tone="tertiary">
        {C.record}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space[8] },
  row: { gap: space[2] },
});
