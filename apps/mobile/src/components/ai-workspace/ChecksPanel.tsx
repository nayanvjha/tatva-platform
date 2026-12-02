/*
 * AI3-10: "Tatva checks" in the phone's Spec tab. The member runs the checks (code on the server,
 * no Tatva AI call) and reads each record: what was checked, the indicator words (never "passes"
 * or "safe"), "Needs an engineer", the missing data, the rule findings and the formula with its
 * numbers. A shelf can be typed in to check (books only, the one sourced load). Every method is a
 * draft, so each record says "an indicator only". The room's design status comes from the server.
 * Hidden while the switch is off (404). Workspace theme tokens only.
 */

import {
  ENGINEERING_INDICATOR_NOTE,
  ENGINEERING_NEEDS_ENGINEER,
  ENGINEERING_STATUS_LABELS,
  SHELF_MATERIAL_LABELS,
  ShelfMaterial,
  type EngineeringCheckLatest,
  type EngineeringCheckRecord,
  type EngineeringCheckRun,
  type MemberCheckItem,
  type ShelfMounting,
  type ValidateProjectRequest,
} from '@tatva/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { workspaceApi, type WsResult } from '@/lib/workspace';
import { radius, size, space, typography } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { DesignStatusChip } from './DesignStatusChip';
import { t } from './workspace-copy';
import { WsButton, WsChips, WsText } from './ws-kit';

export interface ChecksApi {
  latest: (projectId: string, signal?: AbortSignal) => Promise<WsResult<EngineeringCheckLatest>>;
  validate: (
    projectId: string,
    body: ValidateProjectRequest,
    pressId: string,
  ) => Promise<WsResult<EngineeringCheckRun>>;
}

const defaultApi: ChecksApi = {
  latest: (id, signal) => workspaceApi.engineeringChecks(id, { signal }),
  validate: (id, body, pressId) => workspaceApi.validateProject(id, body, pressId),
};

type Load =
  | { kind: 'loading' }
  | { kind: 'off' }
  | { kind: 'error' }
  | { kind: 'ready'; run: EngineeringCheckRun | null; empty: boolean };

/** A typed whole number of millimetres, or null. */
export function wholeMm(raw: string): number | null {
  const v = raw.trim();
  return /^\d{1,5}$/.test(v) ? Number(v) : null;
}

function RecordCard({ rec }: { rec: EngineeringCheckRecord }) {
  return (
    <View style={s.card} testID={`ws-checks-record-${rec.id}`}>
      <WsText variant="label">{rec.subject_label}</WsText>
      <WsText
        variant="small"
        tone={rec.status === 'fail' ? 'danger' : 'primary'}
        testID="ws-checks-status"
      >
        {ENGINEERING_STATUS_LABELS[rec.status]}
      </WsText>
      {rec.needs_engineer ? (
        <WsText variant="small" tone="danger" testID="ws-checks-engineer">
          {ENGINEERING_NEEDS_ENGINEER}
        </WsText>
      ) : null}
      {rec.result.note ? <WsText variant="small">{rec.result.note}</WsText> : null}
      {rec.missing.length > 0 ? (
        <WsText variant="small" tone="secondary" testID="ws-checks-missing">
          {t('ws.checks.missing', { list: rec.missing.join(', ') })}
        </WsText>
      ) : null}
      {rec.result.findings.length > 0 ? (
        <View style={s.findings}>
          <WsText variant="caption" tone="secondary">
            {t('ws.checks.findings')}
          </WsText>
          {rec.result.findings.slice(0, 8).map((f, i) => (
            <WsText key={`${f.rule_id}-${i}`} variant="caption">
              {t('ws.checks.finding', { rule: f.rule_id, message: f.message })}
            </WsText>
          ))}
        </View>
      ) : null}
      {rec.result.formula ? (
        <WsText variant="caption" tone="tertiary">
          {t('ws.checks.formula', { formula: rec.result.formula })}
        </WsText>
      ) : null}
      {rec.method_status !== 'approved' ? (
        <WsText variant="caption" tone="tertiary">
          {t('ws.checks.method', { method: rec.method_id, version: rec.method_version })}
        </WsText>
      ) : null}
    </View>
  );
}

export function ChecksPanel({
  projectId,
  offline = false,
  api = defaultApi,
}: {
  projectId: string;
  offline?: boolean;
  api?: ChecksApi;
}) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [span, setSpan] = useState('');
  const [thickness, setThickness] = useState('');
  const [material, setMaterial] = useState<ShelfMaterial>('plywood_mr');
  const [mounting, setMounting] = useState<ShelfMounting>('both_ends');
  const press = useRef(0);
  const gone = load.kind === 'off';

  useEffect(() => {
    if (gone) return;
    const ctl = new AbortController();
    void api.latest(projectId, ctl.signal).then((r) => {
      if (ctl.signal.aborted) return;
      if (r.ok) setLoad({ kind: 'ready', run: r.data.run, empty: false });
      else if (r.status === 404) setLoad({ kind: 'off' });
      else if (!r.aborted) setLoad({ kind: 'error' });
    });
    return () => ctl.abort();
  }, [api, gone, projectId, attempt]);

  const reload = useCallback(() => {
    setLoad({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  if (load.kind === 'off') return null;

  const run = (withShelf: boolean) => {
    let items: MemberCheckItem[] = [];
    if (withShelf) {
      const s1 = wholeMm(span);
      const s2 = wholeMm(thickness);
      if (s1 === null || s2 === null) {
        setFailure(t('ws.checks.shelf_bad'));
        return;
      }
      items = [{ kind: 'shelf', span_mm: s1, thickness_mm: s2, material, load: 'books', mounting }];
    }
    press.current += 1;
    setRunning(true);
    setFailure(null);
    void api.validate(projectId, { items }, `${Date.now()}-${press.current}`).then((r) => {
      setRunning(false);
      if (r.ok) {
        setLoad({ kind: 'ready', run: r.data, empty: r.data.records.length === 0 });
        if (withShelf) {
          setSpan('');
          setThickness('');
        }
      } else if (r.status === 404) setLoad({ kind: 'off' });
      else setFailure(r.status === 429 ? t('ws.checks.fail_busy') : t('ws.checks.fail'));
    });
  };

  const current = load.kind === 'ready' ? load.run : null;
  const disabled = offline || running;

  return (
    <View style={s.box} testID="ws-checks">
      <WsText variant="label" header>
        {t('ws.checks.title')}
      </WsText>
      <WsText variant="caption" tone="secondary">
        {t('ws.checks.note')}
      </WsText>
      <WsButton
        testID="ws-checks-run"
        label={running ? t('ws.checks.running') : t('ws.checks.run')}
        busy={running}
        disabled={disabled}
        onPress={() => run(false)}
      />

      <View style={s.form} testID="ws-checks-shelf">
        <WsText variant="small">{t('ws.checks.shelf')}</WsText>
        <TextInput
          testID="ws-checks-span"
          accessibilityLabel={t('ws.checks.span')}
          placeholder={t('ws.checks.span')}
          placeholderTextColor={c.textTertiary}
          keyboardType="number-pad"
          value={span}
          onChangeText={setSpan}
          editable={!disabled}
          maxLength={5}
          style={s.input}
        />
        <TextInput
          testID="ws-checks-thickness"
          accessibilityLabel={t('ws.checks.thickness')}
          placeholder={t('ws.checks.thickness')}
          placeholderTextColor={c.textTertiary}
          keyboardType="number-pad"
          value={thickness}
          onChangeText={setThickness}
          editable={!disabled}
          maxLength={3}
          style={s.input}
        />
        <WsChips
          label={t('ws.checks.material')}
          options={ShelfMaterial.options.map((v) => ({
            value: v,
            label: SHELF_MATERIAL_LABELS[v],
          }))}
          value={material}
          onChange={setMaterial}
          disabled={disabled}
          testID="ws-checks-material"
        />
        <WsChips
          label={t('ws.checks.mounting')}
          options={[
            { value: 'both_ends' as const, label: t('ws.checks.both_ends') },
            { value: 'floating' as const, label: t('ws.checks.floating') },
          ]}
          value={mounting}
          onChange={setMounting}
          disabled={disabled}
          testID="ws-checks-mounting"
        />
        <WsText variant="caption" tone="secondary">
          {t('ws.checks.load')}
        </WsText>
        <WsButton
          testID="ws-checks-shelf-run"
          label={t('ws.checks.run')}
          variant="secondary"
          small
          disabled={disabled || !span.trim() || !thickness.trim()}
          onPress={() => run(true)}
        />
      </View>

      {failure ? (
        <WsText variant="small" tone="danger" live testID="ws-checks-failure">
          {failure}
        </WsText>
      ) : null}

      {load.kind === 'loading' ? (
        <WsText variant="small" tone="secondary" live testID="ws-checks-loading">
          {t('ws.checks.loading')}
        </WsText>
      ) : load.kind === 'error' ? (
        <View testID="ws-checks-error">
          <WsText variant="small" tone="danger" live>
            {t('ws.checks.error')}
          </WsText>
          <WsButton label={t('ws.checks.retry')} variant="secondary" small onPress={reload} />
        </View>
      ) : load.empty ? (
        <WsText variant="small" tone="secondary" live testID="ws-checks-empty">
          {t('ws.checks.empty')}
        </WsText>
      ) : !current ? (
        <WsText variant="small" tone="secondary" testID="ws-checks-none">
          {t('ws.checks.none')}
        </WsText>
      ) : (
        <View style={s.list} testID="ws-checks-run-result">
          {current.room ? <DesignStatusChip status={current.design_status} /> : null}
          <WsText variant="small" live testID="ws-checks-summary">
            {t('ws.checks.summary', {
              fail: current.summary.fail,
              incomplete: current.summary.incomplete,
              pass: current.summary.pass,
              engineer: current.summary.needs_engineer,
            })}
          </WsText>
          {current.records.map((rec) => (
            <RecordCard key={rec.id} rec={rec} />
          ))}
          <WsText variant="caption" tone="secondary" testID="ws-checks-indicator">
            {ENGINEERING_INDICATOR_NOTE}
          </WsText>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  box: {
    gap: space[8],
    padding: space[12],
    borderRadius: radius.tile,
    backgroundColor: c.bgSubtle,
  },
  card: {
    gap: space[4],
    padding: space[12],
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
    backgroundColor: c.surfaceCard,
  },
  form: { gap: space[8] },
  list: { gap: space[8] },
  findings: { gap: space[2] },
  input: {
    ...typography.body,
    minHeight: size.target,
    paddingHorizontal: space[12],
    borderRadius: radius.xs,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
    backgroundColor: c.surfaceCard,
    color: c.textPrimary,
  },
});
