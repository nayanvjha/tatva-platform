/*
 * AI3-09: furniture specs in the phone's Spec tab ("Design a dining chair"). The member picks what
 * they are designing and describes it; one Tatva AI call proposes values and the server decides
 * what is kept. Each spec card shows the status chip, every value with "You gave this" or
 * "Proposed by Tatva AI" and its Tatva range (assumptions say so), the materials from the Tatva
 * library, and the "Missing before it can be made" list, where the member adds each missing value.
 * Strength always reads "needs test data". "Make a concept picture" starts AI3-07's "Start from an
 * idea" run with the spec's brief (no sizes) and opens its result. Everything shown comes from the
 * server; the phone checks nothing itself. Hidden while the switch is off (404). Workspace theme
 * tokens only.
 */

import {
  FURNITURE_MATERIAL_PART_LABELS,
  FURNITURE_SPEC_CATEGORIES,
  FURNITURE_SPEC_CATEGORY_LABELS,
  FURNITURE_VALUE_ORIGIN_LABELS,
  furnitureConceptBrief,
  furnitureValueText,
  type AiImageRun,
  type CreateFurnitureSpecInput,
  type FurnitureRuleRef,
  type FurnitureSpecCategory,
  type FurnitureSpecList,
  type FurnitureSpecMissing,
  type FurnitureSpecView,
  type ImageConceptBody,
  type UpdateFurnitureSpec,
} from '@tatva/contracts';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { workspaceApi, type WsFailure, type WsResult } from '@/lib/workspace';
import { radius, size, space, typography } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { DesignStatusChip } from './DesignStatusChip';
import { ideaRunHref } from './IdeaEntry';
import { t } from './workspace-copy';
import { WsButton, WsChips, WsSection, WsText } from './ws-kit';

export interface FurnitureApi {
  list: (projectId: string, signal?: AbortSignal) => Promise<WsResult<FurnitureSpecList>>;
  create: (
    projectId: string,
    body: CreateFurnitureSpecInput,
    pressId: string,
  ) => Promise<WsResult<FurnitureSpecView>>;
  update: (
    projectId: string,
    specId: string,
    body: UpdateFurnitureSpec,
  ) => Promise<WsResult<FurnitureSpecView>>;
  remove: (projectId: string, specId: string) => Promise<WsResult<undefined>>;
  startConcept: (body: ImageConceptBody, pressId: string) => Promise<WsResult<AiImageRun>>;
}

const defaultApi: FurnitureApi = {
  list: (id, signal) => workspaceApi.furnitureSpecs(id, { signal }),
  create: (id, body, pressId) => workspaceApi.createFurnitureSpec(id, body, pressId),
  update: (id, specId, body) => workspaceApi.updateFurnitureSpec(id, specId, body),
  remove: (id, specId) => workspaceApi.removeFurnitureSpec(id, specId),
  startConcept: (body, pressId) => workspaceApi.startConcept(body, pressId),
};

export type FurnitureLoad =
  | { kind: 'loading' }
  | { kind: 'off' }
  | { kind: 'error' }
  | { kind: 'ready'; items: FurnitureSpecView[] };

/** Reads the project's specs; a 404 means the switch is off and nothing is read again. */
export function useFurnitureSpecs(projectId: string, api: FurnitureApi = defaultApi) {
  const [load, setLoad] = useState<FurnitureLoad>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const gone = load.kind === 'off';
  useEffect(() => {
    if (gone) return;
    const ctl = new AbortController();
    void api.list(projectId, ctl.signal).then((r) => {
      if (ctl.signal.aborted) return;
      if (r.ok) setLoad({ kind: 'ready', items: r.data.items });
      else if (r.status === 404) setLoad({ kind: 'off' });
      else if (!r.aborted) setLoad({ kind: 'error' });
    });
    return () => ctl.abort();
  }, [api, gone, projectId, attempt]);
  const reload = useCallback(() => {
    setLoad({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }, []);
  /** Put one spec in place (new ones first), or drop it with `null`. */
  const put = useCallback((id: string, spec: FurnitureSpecView | null) => {
    setLoad((l) => {
      if (l.kind !== 'ready') return l;
      const rest = l.items.filter((x) => x.id !== id);
      if (!spec) return { kind: 'ready', items: rest };
      const at = l.items.findIndex((x) => x.id === id);
      const items = [...l.items];
      if (at >= 0) items[at] = spec;
      else items.unshift(spec);
      return { kind: 'ready', items };
    });
  }, []);
  return { load, reload, put };
}

/** The member's words for a create failure (never the server's text). */
export function createFailureText(f: WsFailure): string {
  if (f.status === 503) return t('ws.furn.fail_setup');
  if (f.status === 422) return t('ws.furn.fail_blocked');
  if (f.status === 409) return t('ws.furn.fail_limit');
  if (f.status === 429) return t('ws.furn.fail_busy');
  return t('ws.furn.fail');
}

/** "Tatva range 430 to 485 mm (FUR-CHR-01, a Tatva assumption)". */
export function rangeLine(rule: FurnitureRuleRef): string {
  const range =
    rule.min !== null && rule.max !== null
      ? t('ws.furn.range_between', { min: rule.min, max: rule.max })
      : rule.min !== null
        ? t('ws.furn.range_min', { min: rule.min })
        : t('ws.furn.range_max', { max: rule.max ?? 0 });
  return t('ws.furn.range', {
    range,
    rule: rule.rule_id,
    basis: rule.assumption ? t('ws.furn.basis_assumption') : t('ws.furn.basis_standard'),
  });
}

/** A typed missing value, or null when it does not read as one (whole numbers for sizes). */
export function parseMissing(m: FurnitureSpecMissing, raw: string): number | string | null {
  const text = raw.trim();
  if (!text) return null;
  if (m.unit === 'text') return text.slice(0, 120);
  return /^\d+$/.test(text) ? Number(text) : null;
}

function MissingRow({
  item,
  disabled,
  onAdd,
}: {
  item: FurnitureSpecMissing;
  disabled: boolean;
  onAdd: (value: number | string) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const value = parseMissing(item, text);
  return (
    <View style={s.missing} testID={`ws-furn-missing-${item.parameter}`}>
      <WsText variant="small">{item.label}</WsText>
      <View style={s.addRow}>
        <TextInput
          testID={`ws-furn-input-${item.parameter}`}
          accessibilityLabel={item.label}
          value={text}
          onChangeText={setText}
          editable={!disabled && !busy}
          keyboardType={item.unit === 'text' ? 'default' : 'number-pad'}
          placeholder={item.unit === 'text' ? '' : item.unit === 'mm' ? 'mm' : ''}
          placeholderTextColor={c.textTertiary}
          maxLength={120}
          style={s.input}
        />
        <WsButton
          testID={`ws-furn-add-${item.parameter}`}
          label={t('ws.furn.add')}
          accessibilityLabel={t('ws.furn.add_label', { label: item.label })}
          variant="secondary"
          small
          busy={busy}
          disabled={disabled || value === null}
          onPress={() => {
            if (value === null) return;
            setBusy(true);
            void onAdd(value).then((ok) => {
              setBusy(false);
              if (ok) setText('');
            });
          }}
        />
      </View>
    </View>
  );
}

export function FurnitureCard({
  spec,
  disabled,
  onUpdate,
  onRemove,
  onPicture,
}: {
  spec: FurnitureSpecView;
  disabled: boolean;
  onUpdate: (
    spec: FurnitureSpecView,
    value: UpdateFurnitureSpec['values'][number],
  ) => Promise<boolean>;
  onRemove: (spec: FurnitureSpecView) => Promise<boolean>;
  onPicture: (spec: FurnitureSpecView) => Promise<boolean>;
}) {
  const [note, setNote] = useState<string | null>(null);
  const [picturing, setPicturing] = useState(false);
  const [removing, setRemoving] = useState(false);
  return (
    <View style={s.card} testID={`ws-furn-card-${spec.id}`}>
      <WsText variant="label" header>
        {spec.title}
      </WsText>
      <DesignStatusChip status={spec.design_status} testID="ws-furn-status" />

      <WsSection title={t('ws.furn.values')}>
        {spec.values.length === 0 ? (
          <WsText variant="small" tone="secondary">
            {t('ws.furn.no_values')}
          </WsText>
        ) : (
          spec.values.map((v) => (
            <View key={v.parameter} testID={`ws-furn-value-${v.parameter}`} style={s.value}>
              <View style={s.valueText}>
                <WsText variant="small">
                  {t('ws.furn.value', {
                    label: v.label,
                    value: furnitureValueText(v.unit, v.value),
                  })}
                </WsText>
                {v.rule ? (
                  <WsText variant="caption" tone="secondary">
                    {rangeLine(v.rule)}
                  </WsText>
                ) : null}
                {v.range === 'below' || v.range === 'above' ? (
                  <WsText variant="caption" tone="danger" testID={`ws-furn-outside-${v.parameter}`}>
                    {v.range === 'below' ? t('ws.furn.below') : t('ws.furn.above')}
                  </WsText>
                ) : null}
              </View>
              <View style={s.tag} testID={`ws-furn-origin-${v.origin}`}>
                <WsText variant="caption" tone="secondary">
                  {FURNITURE_VALUE_ORIGIN_LABELS[v.origin]}
                </WsText>
              </View>
              <WsButton
                testID={`ws-furn-clear-${v.parameter}`}
                label={t('ws.furn.clear')}
                accessibilityLabel={t('ws.furn.clear_label', { label: v.label })}
                variant="tertiary"
                small
                disabled={disabled}
                onPress={() => {
                  setNote(null);
                  void onUpdate(spec, { parameter: v.parameter, value: null }).then((ok) => {
                    if (!ok) setNote(t('ws.furn.add_failed'));
                  });
                }}
              />
            </View>
          ))
        )}
      </WsSection>

      <WsSection title={t('ws.furn.materials')}>
        {spec.materials.length === 0 ? (
          <WsText variant="small" tone="secondary">
            {t('ws.furn.no_materials')}
          </WsText>
        ) : (
          spec.materials.map((m) => (
            <WsText key={`${m.part}:${m.ref_id}`} variant="small" testID="ws-furn-material">
              {t('ws.furn.material', {
                part: FURNITURE_MATERIAL_PART_LABELS[m.part],
                name: m.name,
              })}
            </WsText>
          ))
        )}
      </WsSection>

      <WsSection title={t('ws.furn.missing')}>
        {spec.missing.length === 0 ? (
          <WsText variant="small" tone="secondary">
            {t('ws.furn.nothing_missing')}
          </WsText>
        ) : (
          spec.missing.map((m) => (
            <MissingRow
              key={m.parameter}
              item={m}
              disabled={disabled}
              onAdd={async (value) => {
                setNote(null);
                const ok = await onUpdate(spec, { parameter: m.parameter, value });
                if (!ok) setNote(t('ws.furn.add_failed'));
                return ok;
              }}
            />
          ))
        )}
      </WsSection>

      <WsText variant="caption" tone="secondary" testID="ws-furn-structure">
        {t('ws.furn.structure')}
      </WsText>
      {note ? (
        <WsText variant="small" tone="danger" live testID="ws-furn-card-note">
          {note}
        </WsText>
      ) : null}
      <View style={s.actions}>
        <WsButton
          testID="ws-furn-picture"
          label={t('ws.furn.picture')}
          variant="secondary"
          small
          busy={picturing}
          disabled={disabled || picturing}
          onPress={() => {
            setPicturing(true);
            setNote(null);
            void onPicture(spec).then((ok) => {
              setPicturing(false);
              if (!ok) setNote(t('ws.furn.picture_failed'));
            });
          }}
        />
        <WsButton
          testID="ws-furn-remove"
          label={t('ws.furn.remove')}
          accessibilityLabel={t('ws.furn.remove_label', { title: spec.title })}
          variant="tertiary"
          small
          busy={removing}
          disabled={disabled || removing}
          onPress={() => {
            setRemoving(true);
            setNote(null);
            void onRemove(spec).then((ok) => {
              setRemoving(false);
              if (!ok) setNote(t('ws.furn.remove_failed'));
            });
          }}
        />
      </View>
    </View>
  );
}

export function FurniturePanel({
  projectId,
  offline = false,
  api = defaultApi,
  onConcept = (runId) => router.push(ideaRunHref(runId)),
}: {
  projectId: string;
  offline?: boolean;
  api?: FurnitureApi;
  onConcept?: (runId: string) => void;
}) {
  const specs = useFurnitureSpecs(projectId, api);
  const [category, setCategory] = useState<FurnitureSpecCategory>('chair');
  const [text, setText] = useState('');
  const [making, setMaking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const press = useRef(0);
  const load = specs.load;
  if (load.kind === 'off') return null;

  const make = () => {
    press.current += 1;
    setMaking(true);
    setFailure(null);
    void api
      .create(projectId, { category, text: text.trim() }, `${Date.now()}-${press.current}`)
      .then((r) => {
        setMaking(false);
        if (r.ok) {
          setText('');
          specs.put(r.data.id, r.data);
        } else setFailure(createFailureText(r));
      });
  };

  return (
    <View style={s.box} testID="ws-furn">
      <WsText variant="label" header>
        {t('ws.furn.title')}
      </WsText>
      <WsText variant="caption" tone="secondary">
        {t('ws.furn.note')}
      </WsText>
      <WsChips
        label={t('ws.furn.category')}
        options={FURNITURE_SPEC_CATEGORIES.map((v) => ({
          value: v,
          label: FURNITURE_SPEC_CATEGORY_LABELS[v],
        }))}
        value={category}
        onChange={setCategory}
        disabled={offline || making}
        testID="ws-furn-category"
      />
      <TextInput
        testID="ws-furn-text"
        accessibilityLabel={t('ws.furn.describe')}
        value={text}
        onChangeText={setText}
        editable={!offline && !making}
        placeholder={t('ws.furn.describe_hint')}
        placeholderTextColor={c.textTertiary}
        maxLength={600}
        multiline
        style={s.input}
      />
      {failure ? (
        <WsText variant="small" tone="danger" live testID="ws-furn-failure">
          {failure}
        </WsText>
      ) : null}
      <WsButton
        testID="ws-furn-make"
        label={making ? t('ws.furn.making') : t('ws.furn.make')}
        busy={making}
        disabled={offline || making || text.trim().length === 0}
        onPress={make}
      />

      {load.kind === 'loading' ? (
        <WsText variant="small" tone="secondary" live testID="ws-furn-loading">
          {t('ws.furn.loading')}
        </WsText>
      ) : load.kind === 'error' ? (
        <View testID="ws-furn-error">
          <WsText variant="small" tone="danger" live>
            {t('ws.furn.error')}
          </WsText>
          <WsButton label={t('ws.furn.retry')} variant="secondary" small onPress={specs.reload} />
        </View>
      ) : load.items.length === 0 ? (
        <WsText variant="small" tone="secondary">
          {t('ws.furn.none')}
        </WsText>
      ) : (
        load.items.map((spec) => (
          <FurnitureCard
            key={spec.id}
            spec={spec}
            disabled={offline}
            onUpdate={async (sp, v) => {
              const r = await api.update(projectId, sp.id, {
                version: sp.version,
                values: [v],
              });
              if (r.ok) {
                specs.put(sp.id, r.data);
                return true;
              }
              if (r.status === 409 || r.status === 404) {
                setChanged(true);
                specs.reload();
              }
              return false;
            }}
            onRemove={async (sp) => {
              const r = await api.remove(projectId, sp.id);
              if (r.ok || r.status === 404) specs.put(sp.id, null);
              return r.ok || r.status === 404;
            }}
            onPicture={async (sp) => {
              const r = await api.startConcept(
                { brief: furnitureConceptBrief(sp), count: 1 },
                `furn-${sp.id}-${sp.version}-${Date.now()}`,
              );
              if (r.ok) onConcept(r.data.run_id);
              return r.ok;
            }}
          />
        ))
      )}
      {changed ? (
        <WsText variant="small" tone="secondary" live testID="ws-furn-changed">
          {t('ws.furn.changed')}
        </WsText>
      ) : null}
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
    gap: space[8],
    padding: space[12],
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
    backgroundColor: c.surfaceCard,
  },
  value: { flexDirection: 'row', alignItems: 'center', gap: space[8], minHeight: size.target },
  valueText: { flex: 1 },
  tag: {
    paddingHorizontal: space[8],
    paddingVertical: space[2],
    borderRadius: radius.xs,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
    backgroundColor: c.surfaceCard,
  },
  missing: { gap: space[4] },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  input: {
    ...typography.body,
    flex: 1,
    color: c.textPrimary,
    minHeight: size.field,
    paddingHorizontal: space[12],
    paddingVertical: space[8],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
