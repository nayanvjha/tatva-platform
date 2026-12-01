/*
 * AI3-08: the "Spec" tab on the phone, the same content as the web tab. The dimensioned design
 * specification from `GET /workspace/projects/:id/spec`: the room's sizes with their state, each
 * piece with its size and where the size comes from, materials by surface, lighting, the open
 * items and the design status. Everything shown comes from the server; the phone computes no
 * size. Hidden while the switch is off (the route answers 404). "Make a PDF" asks J-41 for the
 * spec as a PDF, polls every 2 s and hands the file to the share sheet. Workspace theme tokens
 * only.
 */

import {
  DESIGN_SPEC_SOURCE_LABELS,
  DESIGN_SPEC_SURFACE_LABELS,
  type DesignSpec,
  type DesignSpecExport,
  type DesignSpecMeasure,
  type DesignSpecPiece,
} from '@tatva/contracts';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { workspaceApi, type WsResult } from '@/lib/workspace';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { DesignStatusChip } from './DesignStatusChip';
import { t } from './workspace-copy';
import { WsButton, WsSection, WsText } from './ws-kit';

/** The existing run pattern: 2 s between reads while the PDF is made. */
export const SPEC_PDF_POLL_MS = 2000;

export interface SpecApi {
  get: (projectId: string, signal?: AbortSignal) => Promise<WsResult<DesignSpec>>;
  createExport: (projectId: string, pressId: string) => Promise<WsResult<DesignSpecExport>>;
  getExport: (projectId: string, exportId: string) => Promise<WsResult<DesignSpecExport>>;
}

const defaultApi: SpecApi = {
  get: (id, signal) => workspaceApi.spec(id, { signal }),
  createExport: (id, pressId) => workspaceApi.createSpecExport(id, pressId),
  getExport: (id, exportId) => workspaceApi.specExport(id, exportId),
};

export type SpecLoad =
  { kind: 'loading' } | { kind: 'off' } | { kind: 'error' } | { kind: 'ready'; spec: DesignSpec };

export interface SpecState {
  load: SpecLoad;
  /** True while the switch is on (anything but a 404): the tab shows. */
  on: boolean;
  retry: () => void;
}

/**
 * Reads the spec for the project, again whenever `refreshKey` changes (new designs or rooms). A
 * 404 means the switch is off: the tab hides and nothing is read again for this project.
 */
export function useDesignSpec(
  projectId: string,
  refreshKey: string | number,
  api: SpecApi = defaultApi,
): SpecState {
  const [load, setLoad] = useState<SpecLoad>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const gone = load.kind === 'off';
  useEffect(() => {
    if (gone) return;
    const ctl = new AbortController();
    void api.get(projectId, ctl.signal).then((r) => {
      if (ctl.signal.aborted) return;
      if (r.ok) setLoad({ kind: 'ready', spec: r.data });
      else if (r.status === 404) setLoad({ kind: 'off' });
      else if (!r.aborted) setLoad({ kind: 'error' });
    });
    return () => ctl.abort();
  }, [api, gone, projectId, refreshKey, attempt]);
  const retry = useCallback(() => {
    setLoad({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }, []);
  return { load, on: load.kind !== 'off', retry };
}

/** "4,200 mm, estimated": the server's value and the state it carries. */
export function measureLine(m: DesignSpecMeasure): string {
  const state =
    m.state === 'site_verified'
      ? t('ws.spec.state_site_verified')
      : m.state === 'calibrated'
        ? t('ws.spec.state_calibrated')
        : t('ws.spec.state_estimated');
  return `${m.value_mm.toLocaleString('en-IN')} mm, ${state}`;
}

export function pieceSize(p: DesignSpecPiece): string {
  if (!p.size) return t('ws.spec.no_size');
  return t('ws.spec.size', { w: p.size.width_mm, d: p.size.depth_mm, h: p.size.height_mm });
}

function kb(bytes: number | null): string {
  if (!bytes) return '';
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

type PdfState =
  | { kind: 'idle' }
  | { kind: 'preparing'; exp: DesignSpecExport | null }
  | { kind: 'ready'; exp: DesignSpecExport }
  | { kind: 'failed' };

/** "Make a PDF": ask, poll every 2 s, then share or save the ready file. */
export function useSpecPdf(projectId: string, api: SpecApi = defaultApi) {
  const [state, setState] = useState<PdfState>({ kind: 'idle' });
  const press = useRef(0);
  const start = useCallback(() => {
    press.current += 1;
    setState({ kind: 'preparing', exp: null });
    void api.createExport(projectId, `${Date.now()}-${press.current}`).then((r) => {
      if (!r.ok) setState({ kind: 'failed' });
      else
        setState(
          r.data.status === 'ready'
            ? { kind: 'ready', exp: r.data }
            : { kind: 'preparing', exp: r.data },
        );
    });
  }, [api, projectId]);
  useEffect(() => {
    if (state.kind !== 'preparing' || !state.exp) return;
    const id = state.exp.id;
    const timer = setTimeout(() => {
      void api.getExport(projectId, id).then((r) => {
        if (!r.ok || r.data.status === 'failed' || r.data.status === 'cancelled')
          setState({ kind: 'failed' });
        else if (r.data.status === 'ready') setState({ kind: 'ready', exp: r.data });
        else setState({ kind: 'preparing', exp: r.data });
      });
    }, SPEC_PDF_POLL_MS);
    return () => clearTimeout(timer);
  }, [api, projectId, state]);
  return { state, start, reset: () => setState({ kind: 'idle' }) };
}

async function sharePdf(exp: DesignSpecExport): Promise<void> {
  if (!exp.url) return;
  const file = new File(Paths.cache, exp.file_name);
  try {
    if (file.exists) file.delete();
    await File.downloadFileAsync(exp.url, file);
    await Sharing.shareAsync(file.uri, {
      mimeType: 'application/pdf',
      UTI: 'com.adobe.pdf',
      dialogTitle: exp.file_name,
    });
  } catch {
    // Dismissing the share sheet is not an error.
  } finally {
    try {
      if (file.exists) file.delete();
    } catch {
      // Nothing to forget.
    }
  }
}

export function SpecPanel({
  projectId,
  spec,
  offline = false,
  api = defaultApi,
}: {
  projectId: string;
  spec: SpecState;
  offline?: boolean;
  api?: SpecApi;
}) {
  const pdf = useSpecPdf(projectId, api);
  const [sharing, setSharing] = useState(false);
  const load = spec.load;
  if (load.kind === 'off') return null;
  if (load.kind === 'loading')
    return (
      <View style={s.box} testID="ws-spec-loading">
        <WsText variant="small" tone="secondary" live>
          {t('ws.spec.loading')}
        </WsText>
      </View>
    );
  if (load.kind === 'error')
    return (
      <View style={s.box} testID="ws-spec-error">
        <WsText variant="small" tone="danger" live>
          {t('ws.spec.error')}
        </WsText>
        <WsButton label={t('ws.spec.retry')} variant="secondary" small onPress={spec.retry} />
      </View>
    );
  const d = load.spec;
  return (
    <View style={s.box} testID="ws-spec">
      <WsText variant="label" header>
        {t('ws.spec.title')}
      </WsText>
      <DesignStatusChip status={d.design_status} testID="ws-spec-status" />
      <WsText variant="caption" tone="secondary">
        {t('ws.spec.note')}
      </WsText>

      <WsSection title={t('ws.spec.room')}>
        {d.room ? (
          <View testID="ws-spec-room">
            <WsText variant="small">
              {t('ws.spec.width', { value: measureLine(d.room.width) })}
            </WsText>
            <WsText variant="small">
              {t('ws.spec.depth', { value: measureLine(d.room.depth) })}
            </WsText>
            <WsText variant="small">
              {t('ws.spec.ceiling', { value: measureLine(d.room.ceiling_height) })}
            </WsText>
            {d.room.openings.map((o) => (
              <WsText key={o.id} variant="small">
                {t('ws.spec.opening', {
                  kind: o.kind === 'door' ? t('ws.spec.door') : t('ws.spec.window'),
                  wall: o.wall,
                  value: measureLine(o.width),
                })}
              </WsText>
            ))}
          </View>
        ) : (
          <WsText variant="small" tone="secondary">
            {t('ws.spec.no_room')}
          </WsText>
        )}
      </WsSection>

      <WsSection title={t('ws.spec.pieces')}>
        {d.pieces.length === 0 ? (
          <WsText variant="small" tone="secondary">
            {t('ws.spec.no_pieces')}
          </WsText>
        ) : (
          d.pieces.map((p) => (
            <View key={p.ref} style={s.piece} testID="ws-spec-piece">
              <View style={s.text}>
                <WsText variant="small">{p.name}</WsText>
                <WsText variant="caption" tone="secondary">
                  {pieceSize(p)}
                </WsText>
                {p.product ? (
                  <WsText variant="caption" tone="secondary">
                    {t('ws.spec.product', { brand: p.product.brand, name: p.product.name })}
                  </WsText>
                ) : null}
                {p.placed ? null : (
                  <WsText variant="caption" tone="secondary">
                    {t('ws.spec.not_placed')}
                  </WsText>
                )}
              </View>
              {p.source ? (
                <View style={s.tag} testID={`ws-spec-source-${p.source}`}>
                  <WsText variant="caption" tone="secondary">
                    {DESIGN_SPEC_SOURCE_LABELS[p.source]}
                  </WsText>
                </View>
              ) : null}
            </View>
          ))
        )}
      </WsSection>

      <WsSection title={t('ws.spec.materials')}>
        {d.materials.length === 0 ? (
          <WsText variant="small" tone="secondary">
            {t('ws.spec.no_materials')}
          </WsText>
        ) : (
          d.materials.map((m) => (
            <View key={`${m.surface}:${m.name}`} testID="ws-spec-material">
              <WsText variant="small">
                {t('ws.spec.material_line', {
                  surface: DESIGN_SPEC_SURFACE_LABELS[m.surface],
                  name: m.name,
                })}
              </WsText>
              {m.note ? (
                <WsText variant="caption" tone="secondary">
                  {m.note.title}
                </WsText>
              ) : null}
            </View>
          ))
        )}
      </WsSection>

      <WsSection title={t('ws.spec.lighting')}>
        {d.lighting_points.map((l) => (
          <WsText key={l.id} variant="small">
            {t('ws.spec.switch_board', { wall: l.wall, height: l.height_mm })}
          </WsText>
        ))}
        {d.lighting_ideas.map((idea) => (
          <WsText key={idea} variant="small">
            {t('ws.spec.idea', { text: idea })}
          </WsText>
        ))}
        {d.lighting_points.length === 0 && d.lighting_ideas.length === 0 ? (
          <WsText variant="small" tone="secondary">
            {t('ws.spec.no_lighting')}
          </WsText>
        ) : null}
      </WsSection>

      <WsSection title={t('ws.spec.open_items')}>
        {d.open_items.length === 0 ? (
          <WsText variant="small" tone="secondary">
            {t('ws.spec.no_open_items')}
          </WsText>
        ) : (
          d.open_items.map((o, i) => (
            <WsText key={`${o.kind}:${o.ref ?? i}`} variant="small" testID="ws-spec-open-item">
              {o.text}
            </WsText>
          ))
        )}
      </WsSection>

      {pdf.state.kind === 'ready' ? (
        <View style={s.pdf} testID="ws-spec-pdf-ready">
          <WsText variant="small" live>
            {t('ws.spec.pdf_ready', { size: kb(pdf.state.exp.byte_size) })}
          </WsText>
          <WsButton
            testID="ws-spec-pdf-share"
            label={t('ws.spec.pdf_share')}
            busy={sharing}
            onPress={() => {
              if (pdf.state.kind !== 'ready') return;
              setSharing(true);
              void sharePdf(pdf.state.exp).finally(() => {
                setSharing(false);
                pdf.reset();
              });
            }}
          />
        </View>
      ) : (
        <View style={s.pdf}>
          {pdf.state.kind === 'failed' ? (
            <WsText variant="small" tone="danger" live testID="ws-spec-pdf-failed">
              {t('ws.spec.pdf_failed')}
            </WsText>
          ) : null}
          <WsButton
            testID="ws-spec-pdf"
            label={pdf.state.kind === 'preparing' ? t('ws.spec.pdf_preparing') : t('ws.spec.pdf')}
            variant="secondary"
            busy={pdf.state.kind === 'preparing'}
            disabled={offline || pdf.state.kind === 'preparing'}
            onPress={pdf.start}
          />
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
  piece: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.target,
  },
  text: { flex: 1 },
  tag: {
    paddingHorizontal: space[8],
    paddingVertical: space[2],
    borderRadius: radius.xs,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
    backgroundColor: c.surfaceCard,
  },
  pdf: { gap: space[8] },
});
