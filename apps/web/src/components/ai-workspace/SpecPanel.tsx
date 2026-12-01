'use client';

/*
 * AI3-08: the "Spec" tab on the web, the same content as the phone tab. The dimensioned design
 * specification from `GET /workspace/projects/:id/spec`: the room's sizes with their state, each
 * piece with its size and where the size comes from, materials by surface, lighting, the open
 * items and the design status. Everything shown comes from the server; the page computes no size.
 * Hidden while the switch is off (the route answers 404). "Make a PDF" asks J-41 for the spec as a
 * PDF, polls every 2 s and offers the ready file. Existing tokens only.
 */

import {
  DESIGN_SPEC_SOURCE_LABELS,
  DESIGN_SPEC_SURFACE_LABELS,
  type DesignSpec,
  type DesignSpecExport,
  type DesignSpecMeasure,
  type DesignSpecPiece,
} from '@tatva/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { buttonClass } from '@/components/ui/button-class';
import type { MemberResult } from '@/lib/member-api';
import { DesignStatusChip } from './DesignStatusChip';
import { createSpecExport, readSpec, readSpecExport } from './workspace-client';
import { t } from './workspace-copy';
import styles from './workspace.module.css';

/** The existing run pattern: 2 s between reads while the PDF is made. */
export const SPEC_PDF_POLL_MS = 2000;

export interface SpecApi {
  get: (projectId: string, signal?: AbortSignal) => Promise<MemberResult<DesignSpec>>;
  createExport: (projectId: string) => Promise<MemberResult<DesignSpecExport>>;
  getExport: (projectId: string, exportId: string) => Promise<MemberResult<DesignSpecExport>>;
}

const defaultApi: SpecApi = {
  get: (id, signal) => readSpec(id, { signal }),
  createExport: (id) => createSpecExport(id),
  getExport: (id, exportId) => readSpecExport(id, exportId),
};

export type SpecLoad =
  { kind: 'loading' } | { kind: 'off' } | { kind: 'error' } | { kind: 'ready'; spec: DesignSpec };

export interface SpecState {
  load: SpecLoad;
  /** True while the switch is on (anything but a 404): the tab shows. */
  on: boolean;
  retry: () => void;
}

/** Reads the spec, again whenever `refreshKey` changes; a 404 hides the tab for this project. */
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
      else setLoad({ kind: 'error' });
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

type PdfState =
  | { kind: 'idle' }
  | { kind: 'preparing'; exp: DesignSpecExport | null }
  | { kind: 'ready'; exp: DesignSpecExport }
  | { kind: 'failed' };

/** "Make a PDF": ask, poll every 2 s, then offer the ready file. */
export function useSpecPdf(projectId: string, api: SpecApi = defaultApi) {
  const [state, setState] = useState<PdfState>({ kind: 'idle' });
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const start = useCallback(() => {
    setState({ kind: 'preparing', exp: null });
    void api.createExport(projectId).then((r) => {
      if (!live.current) return;
      if (!r.ok) setState({ kind: 'failed' });
      else if (r.data.status === 'ready' && r.data.url) setState({ kind: 'ready', exp: r.data });
      else setState({ kind: 'preparing', exp: r.data });
    });
  }, [api, projectId]);
  useEffect(() => {
    if (state.kind !== 'preparing' || !state.exp) return;
    const id = state.exp.id;
    const timer = setTimeout(() => {
      void api.getExport(projectId, id).then((r) => {
        if (!live.current) return;
        if (!r.ok || r.data.status === 'failed' || r.data.status === 'cancelled')
          setState({ kind: 'failed' });
        else if (r.data.status === 'ready' && r.data.url) setState({ kind: 'ready', exp: r.data });
        else setState({ kind: 'preparing', exp: r.data });
      });
    }, SPEC_PDF_POLL_MS);
    return () => clearTimeout(timer);
  }, [api, projectId, state]);
  return { state, start };
}

export function SpecPanel({
  projectId,
  spec,
  online = true,
  api = defaultApi,
}: {
  projectId: string;
  spec: SpecState;
  online?: boolean;
  api?: SpecApi;
}) {
  const pdf = useSpecPdf(projectId, api);
  const load = spec.load;
  if (load.kind === 'off') return null;
  if (load.kind === 'loading') return <p role="status">{t('ws.spec.loading')}</p>;
  if (load.kind === 'error')
    return (
      <div className={styles.memoryBox} data-spec-error="">
        <p className={styles.error} role="alert">
          {t('ws.spec.error')}
        </p>
        <button type="button" className={buttonClass('secondary')} onClick={spec.retry}>
          {t('ws.spec.retry')}
        </button>
      </div>
    );
  const d = load.spec;
  return (
    <section className={styles.memoryBox} aria-label={t('ws.spec.title')} data-spec="">
      <p className={styles.label}>{t('ws.spec.title')}</p>
      <DesignStatusChip status={d.design_status} />
      <p className={styles.meta}>{t('ws.spec.note')}</p>

      <p className={styles.label}>{t('ws.spec.room')}</p>
      {d.room ? (
        <ul className={styles.memoryList} data-spec-room="">
          <li>{t('ws.spec.width', { value: measureLine(d.room.width) })}</li>
          <li>{t('ws.spec.depth', { value: measureLine(d.room.depth) })}</li>
          <li>{t('ws.spec.ceiling', { value: measureLine(d.room.ceiling_height) })}</li>
          {d.room.openings.map((o) => (
            <li key={o.id}>
              {t('ws.spec.opening', {
                kind: o.kind === 'door' ? t('ws.spec.door') : t('ws.spec.window'),
                wall: o.wall,
                value: measureLine(o.width),
              })}
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.help}>{t('ws.spec.no_room')}</p>
      )}

      <p className={styles.label}>{t('ws.spec.pieces')}</p>
      {d.pieces.length === 0 ? (
        <p className={styles.help}>{t('ws.spec.no_pieces')}</p>
      ) : (
        <ul className={styles.memoryList}>
          {d.pieces.map((p) => (
            <li key={p.ref} className={styles.figureRow} data-spec-piece={p.ref}>
              <span className={styles.chatText}>
                {p.name}
                <br />
                <span className={styles.meta}>{pieceSize(p)}</span>
                {p.product ? (
                  <>
                    <br />
                    <span className={styles.meta}>
                      {t('ws.spec.product', { brand: p.product.brand, name: p.product.name })}
                    </span>
                  </>
                ) : null}
                {p.placed ? null : (
                  <>
                    <br />
                    <span className={styles.meta}>{t('ws.spec.not_placed')}</span>
                  </>
                )}
              </span>
              {p.source ? (
                <span className={styles.badge} data-spec-source={p.source}>
                  {DESIGN_SPEC_SOURCE_LABELS[p.source]}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <p className={styles.label}>{t('ws.spec.materials')}</p>
      {d.materials.length === 0 ? (
        <p className={styles.help}>{t('ws.spec.no_materials')}</p>
      ) : (
        <ul className={styles.memoryList}>
          {d.materials.map((m) => (
            <li key={`${m.surface}:${m.name}`}>
              {t('ws.spec.material_line', {
                surface: DESIGN_SPEC_SURFACE_LABELS[m.surface],
                name: m.name,
              })}
              {m.note ? <span className={styles.meta}> {m.note.title}</span> : null}
            </li>
          ))}
        </ul>
      )}

      <p className={styles.label}>{t('ws.spec.lighting')}</p>
      {d.lighting_points.length === 0 && d.lighting_ideas.length === 0 ? (
        <p className={styles.help}>{t('ws.spec.no_lighting')}</p>
      ) : (
        <ul className={styles.memoryList}>
          {d.lighting_points.map((l) => (
            <li key={l.id}>{t('ws.spec.switch_board', { wall: l.wall, height: l.height_mm })}</li>
          ))}
          {d.lighting_ideas.map((idea) => (
            <li key={idea}>{t('ws.spec.idea', { text: idea })}</li>
          ))}
        </ul>
      )}

      <p className={styles.label}>{t('ws.spec.open_items')}</p>
      {d.open_items.length === 0 ? (
        <p className={styles.help}>{t('ws.spec.no_open_items')}</p>
      ) : (
        <ul className={styles.memoryList}>
          {d.open_items.map((o, i) => (
            <li key={`${o.kind}:${o.ref ?? i}`} data-spec-open-item={o.kind}>
              {o.text}
            </li>
          ))}
        </ul>
      )}

      {pdf.state.kind === 'ready' && pdf.state.exp.url ? (
        <div>
          <p role="status">{t('ws.spec.pdf_ready')}</p>
          <a
            className={buttonClass('primary')}
            href={pdf.state.exp.url}
            download={pdf.state.exp.file_name}
            rel="noopener"
          >
            {t('ws.spec.pdf_save')}
          </a>
        </div>
      ) : (
        <div>
          {pdf.state.kind === 'failed' ? (
            <p className={styles.error} role="alert">
              {t('ws.spec.pdf_failed')}
            </p>
          ) : null}
          <button
            type="button"
            className={buttonClass('secondary')}
            disabled={!online || pdf.state.kind === 'preparing'}
            onClick={pdf.start}
            data-spec-pdf=""
          >
            {pdf.state.kind === 'preparing' ? t('ws.spec.pdf_preparing') : t('ws.spec.pdf')}
          </button>
        </div>
      )}
    </section>
  );
}
