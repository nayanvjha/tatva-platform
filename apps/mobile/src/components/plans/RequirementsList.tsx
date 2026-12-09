import { REQUIREMENT_STATUS_LABELS, RequirementList, RequirementRow } from '@tatva/contracts';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useLoad } from '@/lib/design';
import { space } from '@/theme';
import { Button } from '../Button';
import { Banner, Skeleton } from '../States';
import { Text } from '../Text';

const enc = encodeURIComponent;
const NoContent = z.undefined();

/** MVP-T18: the project's requirement list (W1.10), the same endpoints the web project page reads. */
export const requirementsApi = {
  list: (id: string) =>
    api.request(`/home-projects/${enc(id)}/requirements`, {
      schema: RequirementList,
      screenId: 'EC-J-06',
    }),
  confirm: (id: string, key: string, version: number) =>
    api.request(`/home-projects/${enc(id)}/requirements/confirmations`, {
      method: 'POST',
      body: { key, version },
      schema: RequirementRow,
      screenId: 'EC-J-06',
    }),
  withdraw: (id: string, key: string) =>
    api.request(`/home-projects/${enc(id)}/requirements/confirmations/${enc(key)}`, {
      method: 'DELETE',
      schema: NoContent,
      screenId: 'EC-J-06',
    }),
};

/** The web's words (`REQUIREMENTS_COPY`), so both read the same. */
export const REQUIREMENTS_APP = {
  title: 'What the plan delivers',
  empty: 'No requirements yet. Tell Tatva what you need in Plan Studio.',
  confirm: 'It is in the plan',
  withdraw: 'Take back',
  assumed: 'Filled in by Tatva',
  failed: 'This could not be saved. Try again.',
  loadFailed: 'The requirement list could not load.',
  tryAgain: 'Try again',
} as const;

/** One row in words: the status first, never colour alone. */
export function requirementLine(r: RequirementRow): string {
  const parts = [`${REQUIREMENT_STATUS_LABELS[r.status]}: ${r.label}.`, `${r.reason}.`];
  if (r.assumed) parts.push(`${REQUIREMENTS_APP.assumed}.`);
  if (r.options.length) parts.push(r.options.join(' '));
  return parts.join(' ');
}

export function RequirementsList({
  projectId,
  canConfirm,
  owner,
}: {
  projectId: string;
  canConfirm: boolean;
  owner: boolean;
}) {
  const list = useLoad(() => requirementsApi.list(projectId), `hp-requirements:${projectId}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const act = async (key: string, run: () => Promise<unknown>) => {
    setBusy(key);
    setMessage(null);
    try {
      await run();
    } catch {
      setMessage(REQUIREMENTS_APP.failed);
    } finally {
      setBusy(null);
      list.reload();
    }
  };

  const data = list.data;
  const version = data?.version ?? null;
  return (
    <View style={styles.block} testID="project-requirements">
      <Text variant="title3" accessibilityRole="header">
        {REQUIREMENTS_APP.title}
      </Text>
      {list.error && !data ? (
        <>
          <Banner tone="neutral" title={REQUIREMENTS_APP.loadFailed} />
          <Button label={REQUIREMENTS_APP.tryAgain} variant="secondary" onPress={list.reload} />
        </>
      ) : null}
      {!data && !list.error ? <Skeleton preset="row" /> : null}
      {message ? (
        <Text variant="small" tone="secondary" accessibilityLiveRegion="polite">
          {message}
        </Text>
      ) : null}
      {data && data.rows.length === 0 ? (
        <Text variant="small" tone="secondary">
          {REQUIREMENTS_APP.empty}
        </Text>
      ) : null}
      {data?.rows.map((r) => {
        const confirmed = r.evidence?.kind === 'person_confirmed';
        return (
          <View key={r.key} style={styles.row} testID={`requirement-${r.key}`}>
            <Text variant="body">{requirementLine(r)}</Text>
            {canConfirm && r.confirmable && r.status !== 'met' && version ? (
              <Button
                label={REQUIREMENTS_APP.confirm}
                variant="secondary"
                disabled={busy !== null}
                onPress={() =>
                  void act(r.key, () => requirementsApi.confirm(projectId, r.key, version))
                }
              />
            ) : null}
            {owner && r.confirmable && confirmed ? (
              <Button
                label={REQUIREMENTS_APP.withdraw}
                variant="tertiary"
                disabled={busy !== null}
                onPress={() => void act(r.key, () => requirementsApi.withdraw(projectId, r.key))}
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[2] },
  row: { gap: space[2], paddingVertical: space[2] },
});
