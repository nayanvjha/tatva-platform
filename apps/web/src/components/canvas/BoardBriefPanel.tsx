'use client';

import {
  BOARD_BRIEF_KIND_LABELS,
  COPIED_REFERENCE_WARNING,
  GENERATED_PICTURE_LABEL,
  type BoardBrief,
  type BoardBriefField,
  type BoardPlanStartResult,
  type BoardRoomImage,
  type CanvasImport,
} from '@tatva/contracts';
import { OutputLevelBadge } from '@tatva/ui-web';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelRoomImage,
  interpretBoard,
  listBoardBriefs,
  listRoomImages,
  planFromBoard,
  patchBoardBrief,
  startRoomImage,
} from './canvas-client';
import styles from './canvas.module.css';

/** Runs an async handler from a JSX event attribute without returning its promise. */
const fire =
  <A extends unknown[]>(fn: (...a: A) => Promise<unknown>) =>
  (...a: A): void => {
    void fn(...a);
  };

export const BRIEF_WORDS = {
  title: 'Board brief',
  make: 'Make a brief',
  reading: 'Reading your board',
  draft: 'Tatva AI draft. Keep, edit or remove each line, then approve it.',
  approved: 'Approved. This brief is read only; make a new one to change it.',
  used: 'Added to your requirement list, marked From your board.',
  off: 'Not set up yet',
  failed: 'The brief could not be made. Try again.',
  stale: 'Someone changed this brief. It has been reloaded.',
  notInProject: 'Move this canvas into a project to make a brief.',
  wordsOnly: (n: number) =>
    `${n} picture${n === 1 ? '' : 's'} went as words only, because ${n === 1 ? 'its' : 'their'} rights do not allow Tatva AI use.`,
  none: 'No brief yet.',
} as const;

/** W2.03: the words on a Tatva AI room picture and its frame, and the copy check warning. */
export const GENERATED_LABEL = GENERATED_PICTURE_LABEL;
export const COPIED_WARNING = COPIED_REFERENCE_WARNING;

export const ROOM_WORDS = {
  show: 'Show me this room',
  inputs: 'What Tatva AI will use',
  waiting: 'Waiting to start',
  making: 'Making your picture',
  done: `Your picture is on the canvas in a frame marked ${GENERATED_LABEL}.`,
  failed: 'The picture could not be made. Try again.',
  off: 'Not set up yet',
  cancel: 'Cancel',
  cancelled: 'Cancelled. Nothing more will be made.',
  copied: `${COPIED_WARNING}. It is shown with this warning.`,
  made: 'Pictures made from this board',
  wordsOnly: (n: number) =>
    `${n} picture${n === 1 ? '' : 's'} will go as words only, because ${n === 1 ? 'it is' : 'they are'} your own or ${n === 1 ? 'its' : 'their'} rights do not allow Tatva AI use.`,
} as const;

export const PLAN_WORDS = {
  title: 'Plan this',
  whole: 'The whole home',
  one: 'Just one room',
  intro:
    'Tatva uses only sizes you or your project already have. Anything missing is asked for, never guessed.',
  make: 'Start the plan',
  making: 'Starting your plan',
  needs: 'We need a few sizes first',
  ready: 'Your plan is ready in Plan Studio. Room sizes are marked as typed by you.',
  open: 'Open in Plan Studio',
  failed: 'The plan could not be started. Try again.',
} as const;

const ROOM_CHOICES: readonly [string, string][] = [
  ['living', 'Living room'],
  ['bedroom', 'Bedroom'],
  ['master_bedroom', 'Main bedroom'],
  ['kids_bedroom', "Children's bedroom"],
  ['kitchen', 'Kitchen'],
  ['dining', 'Dining'],
  ['study', 'Study'],
];

const ACTIVE: ReadonlySet<BoardRoomImage['status']> = new Set(['queued', 'running', 'partial']);
type RoomPhase = 'idle' | 'waiting' | 'making' | 'done' | 'failed' | 'off' | 'cancelled';

type Phase = 'idle' | 'reading' | 'off' | 'failed' | 'not_in_project';

/**
 * Scenario 2 W2.02: Make a brief from this canvas. Tatva AI reads the visible board once; each line
 * cites the items it came from (a source chip selects them on the canvas). The person keeps, edits
 * or removes lines, approves, then uses the brief: the kept lines become Open requirement rows.
 * A viewer reads approved briefs only.
 */
export function BoardBriefPanel({
  docId,
  canEdit,
  names,
  onHighlight,
  onClose,
  roomImage = false,
  planThis = false,
  place,
  where = () => ({ x: 0, y: 0 }),
  pollMs = 3000,
}: {
  docId: string;
  canEdit: boolean;
  /** A short name for each board item, for the source chips. */
  names: ReadonlyMap<string, string>;
  onHighlight: (ids: string[]) => void;
  onClose: () => void;
  /** W2.03: `features.image_generate`; off hides Show me this room. */
  roomImage?: boolean;
  /** W2.04: `features.plan_studio`; off hides Plan this. */
  planThis?: boolean;
  /** Places an import on the canvas (the editor's import path, one undo step). */
  place?: (body: CanvasImport) => Promise<boolean>;
  where?: () => { x: number; y: number };
  pollMs?: number;
}) {
  const [brief, setBrief] = useState<BoardBrief | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [rooms, setRooms] = useState<BoardRoomImage[]>([]);
  const [roomPhase, setRoomPhase] = useState<RoomPhase>('idle');
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const [current, setCurrent] = useState<string | null>(null);
  const placing = useRef(new Set<string>());
  // The editor makes new functions on each render; read the latest without re-running the loaders.
  const placeRef = useRef(place);
  const whereRef = useRef(where);
  useEffect(() => {
    placeRef.current = place;
    whereRef.current = where;
  });

  /** Places my finished pictures that are not on the canvas yet (once each; the server refuses repeats). */
  const placeNew = useCallback(
    async (items: BoardRoomImage[]) => {
      const put = placeRef.current;
      if (!put || !canEdit) return;
      let i = 0;
      const at = whereRef.current();
      for (const r of items) {
        if (!r.mine) continue;
        for (const o of r.outputs) {
          if (o.placed || placing.current.has(o.output_id)) continue;
          placing.current.add(o.output_id);
          await put({
            source: 'ai_output',
            output_id: o.output_id,
            x: at.x + i * 40,
            y: at.y + i * 40,
          });
          i += 1;
        }
      }
    },
    [canEdit],
  );

  const loadRooms = useCallback(async () => {
    const r = await listRoomImages(docId);
    if (!r.ok) return null;
    setRooms(r.data.items);
    await placeNew(r.data.items);
    return r.data.items;
  }, [docId, placeNew]);

  useEffect(() => {
    if (!roomImage) return;
    let live = true;
    void listRoomImages(docId).then(async (r) => {
      if (!live || !r.ok) return;
      setRooms(r.data.items);
      await placeNew(r.data.items);
    });
    return () => {
      live = false;
    };
  }, [roomImage, docId, placeNew]);

  // While my run is going, read it again every few seconds until it ends.
  useEffect(() => {
    if (!current || (roomPhase !== 'waiting' && roomPhase !== 'making')) return;
    const t = setTimeout(() => {
      void loadRooms().then((items) => {
        const run = items?.find((x) => x.run_id === current);
        if (!run) return;
        if (run.status === 'queued') setRoomPhase('waiting');
        else if (ACTIVE.has(run.status)) setRoomPhase('making');
        else if (run.status === 'done') setRoomPhase('done');
        else if (run.status === 'cancelled') setRoomPhase('cancelled');
        else setRoomPhase('failed');
      });
    }, pollMs);
    return () => clearTimeout(t);
  }, [current, roomPhase, loadRooms, pollMs, rooms]);

  const showRoom = async () => {
    if (!brief) return;
    setRoomPhase('waiting');
    const r = await startRoomImage(docId, {
      brief_run_id: brief.run_id,
      ...(leftOut.size ? { exclude_element_ids: [...leftOut] } : {}),
    });
    if (r.ok) {
      setCurrent(r.data.run_id);
      return;
    }
    setRoomPhase(
      r.code === 'FEATURE_OFF' ||
        (r.code === 'AI_DISABLED' && r.details.reason !== 'provider_unavailable')
        ? 'off'
        : 'failed',
    );
  };

  const [planMode, setPlanMode] = useState<'whole_home' | 'one_room'>('whole_home');
  const [sizes, setSizes] = useState<Record<string, string>>({ room_type: 'living' });
  const [planBusy, setPlanBusy] = useState(false);
  const [planResult, setPlanResult] = useState<BoardPlanStartResult | null>(null);
  const [planFailed, setPlanFailed] = useState(false);

  const mm = (k: string) => {
    const n = Number(sizes[k]);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
  };
  const startPlan = async () => {
    if (!brief) return;
    setPlanBusy(true);
    setPlanFailed(false);
    const measurements =
      planMode === 'one_room'
        ? mm('room_length_mm') && mm('room_width_mm')
          ? {
              room: {
                type: (sizes.room_type ?? 'living') as never,
                length_mm: mm('room_length_mm')!,
                width_mm: mm('room_width_mm')!,
              },
            }
          : undefined
        : mm('plot_width_mm') && mm('plot_depth_mm')
          ? { plot_width_mm: mm('plot_width_mm')!, plot_depth_mm: mm('plot_depth_mm')! }
          : undefined;
    const r = await planFromBoard(docId, {
      brief_run_id: brief.run_id,
      mode: planMode,
      ...(measurements ? { measurements } : {}),
    });
    setPlanBusy(false);
    if (r.ok) setPlanResult(r.data);
    else setPlanFailed(true);
  };

  const sizeField = (key: string, label: string) => (
    <p key={key}>
      <label htmlFor={`plan-${key}`}>{label} (mm)</label>{' '}
      <input
        id={`plan-${key}`}
        className={styles.commentInput}
        inputMode="numeric"
        value={sizes[key] ?? ''}
        onChange={(e) => setSizes((s) => ({ ...s, [key]: e.target.value.replace(/[^0-9]/g, '') }))}
        data-testid={`plan-${key}`}
      />
    </p>
  );

  const planSection = () => {
    const missing = planResult?.status === 'needs_measurements' ? planResult.missing : [];
    return (
      <section aria-label={PLAN_WORDS.title} data-testid="plan-section">
        <h3 className={styles.panelTitle}>{PLAN_WORDS.title}</h3>
        <p className={styles.muted}>{PLAN_WORDS.intro}</p>
        <fieldset>
          <legend className="visually-hidden">{PLAN_WORDS.title}</legend>
          {(
            [
              ['whole_home', PLAN_WORDS.whole],
              ['one_room', PLAN_WORDS.one],
            ] as const
          ).map(([value, label]) => (
            <label key={value}>
              <input
                type="radio"
                name="plan-mode"
                value={value}
                checked={planMode === value}
                onChange={() => setPlanMode(value)}
              />{' '}
              {label}{' '}
            </label>
          ))}
        </fieldset>
        {planMode === 'one_room' ? (
          <>
            <p>
              <label htmlFor="plan-room_type">Which room</label>{' '}
              <select
                id="plan-room_type"
                value={sizes.room_type}
                onChange={(e) => setSizes((s) => ({ ...s, room_type: e.target.value }))}
              >
                {ROOM_CHOICES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </p>
            {sizeField('room_length_mm', 'Inside length')}
            {sizeField('room_width_mm', 'Inside width')}
          </>
        ) : (
          <>
            {sizeField('plot_width_mm', 'Plot width')}
            {sizeField('plot_depth_mm', 'Plot depth')}
          </>
        )}
        <button
          type="button"
          className={styles.primary}
          onClick={fire(startPlan)}
          disabled={planBusy}
          data-testid="plan-start"
        >
          {planBusy ? PLAN_WORDS.making : PLAN_WORDS.make}
        </button>
        <div aria-live="polite" data-testid="plan-status">
          {planFailed ? <p role="alert">{PLAN_WORDS.failed}</p> : null}
          {missing.length > 0 ? (
            <>
              <p role="alert">{PLAN_WORDS.needs}</p>
              <ul>
                {missing.map((m) => (
                  <li key={m.field}>{m.reason}</li>
                ))}
              </ul>
            </>
          ) : null}
          {planResult?.status === 'ready' ? (
            <>
              <p>{PLAN_WORDS.ready}</p>
              {planResult.left_out.map((l) => (
                <p key={l.words} className={styles.muted}>
                  {l.words}: {l.reason}
                </p>
              ))}
              <a href={`/studio/plan?plan=${encodeURIComponent(planResult.plan_id)}`}>
                {PLAN_WORDS.open}
              </a>
            </>
          ) : null}
        </div>
      </section>
    );
  };

  const cancelRoom = async () => {
    if (!current) return;
    await cancelRoomImage(current);
    setRoomPhase('cancelled');
  };

  useEffect(() => {
    let live = true;
    void listBoardBriefs(docId).then((r) => {
      if (!live) return;
      setBrief(r.ok ? (r.data.items[0] ?? null) : null);
      setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [docId]);

  const make = async () => {
    setPhase('reading');
    setNote('');
    const r = await interpretBoard(docId);
    if (r.ok) {
      setBrief(r.data.brief);
      setPhase('idle');
      return;
    }
    setPhase(
      r.code === 'AI_DISABLED' && r.details.reason !== 'provider_unavailable'
        ? 'off'
        : r.code === 'CANVAS_NOT_IN_PROJECT'
          ? 'not_in_project'
          : 'failed',
    );
  };

  const change = async (body: {
    fields?: { id: string; text?: string; kept?: boolean }[];
    approve?: true;
    use?: true;
  }) => {
    if (!brief) return;
    const r = await patchBoardBrief(docId, brief.run_id, { ...body, version: brief.version });
    if (r.ok) {
      setBrief(r.data);
      setNote(body.use ? BRIEF_WORDS.used : '');
      return;
    }
    if (r.code === 'INVALID_STATE' || r.code === 'BRIEF_APPROVED') {
      const again = await listBoardBriefs(docId);
      if (again.ok) setBrief(again.data.items.find((b) => b.run_id === brief.run_id) ?? null);
      setNote(BRIEF_WORDS.stale);
      return;
    }
    setNote(BRIEF_WORDS.failed);
  };

  const approved = brief?.state === 'approved';
  const editable = canEdit && !!brief && !approved;
  const line = (f: BoardBriefField) => (
    <li key={f.id} className={styles.thread} data-kept={f.kept ? 'true' : 'false'}>
      <p className={styles.muted}>{BOARD_BRIEF_KIND_LABELS[f.kind]}</p>
      {editing === f.id ? (
        <form
          className={styles.commentForm}
          onSubmit={(e) => {
            e.preventDefault();
            setEditing(null);
            void change({ fields: [{ id: f.id, text }] });
          }}
        >
          <label className="visually-hidden" htmlFor={`brief-${f.id}`}>
            Edit {BOARD_BRIEF_KIND_LABELS[f.kind]}
          </label>
          <input
            id={`brief-${f.id}`}
            className={styles.commentInput}
            value={text}
            maxLength={200}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className={styles.primary}>
            Save
          </button>
        </form>
      ) : (
        <p style={f.kept ? undefined : { textDecoration: 'line-through' }}>
          {f.hex ? (
            <span
              aria-hidden="true"
              style={{
                display: 'inline-block',
                width: 12,
                height: 12,
                marginRight: 'var(--tv-space-4)',
                background: f.hex,
                border: '1px solid currentColor',
              }}
            />
          ) : null}
          {f.text}
        </p>
      )}
      <div>
        {f.source_ids.map((id) => (
          <button
            key={id}
            type="button"
            className={styles.textButton}
            onClick={() => onHighlight(f.source_ids)}
            aria-label={`Show the item it came from: ${names.get(id) ?? 'removed item'}`}
            data-testid="brief-source"
          >
            {names.get(id) ?? 'Removed item'}
          </button>
        ))}
      </div>
      {editable ? (
        <div>
          <button
            type="button"
            className={styles.textButton}
            onClick={fire(() => change({ fields: [{ id: f.id, kept: !f.kept }] }))}
          >
            {f.kept ? 'Remove' : 'Keep'}
          </button>
          <button
            type="button"
            className={styles.textButton}
            onClick={() => {
              setEditing(f.id);
              setText(f.text);
            }}
          >
            Edit
          </button>
        </div>
      ) : null}
    </li>
  );

  const roomSection = (b: BoardBrief) => {
    const cited = [...new Set(b.fields.filter((f) => f.kept).flatMap((f) => f.source_ids))];
    const busy = roomPhase === 'waiting' || roomPhase === 'making';
    const latest = rooms.find((r) => r.run_id === current);
    return (
      <section aria-label={ROOM_WORDS.show} data-testid="room-section">
        <h3 className={styles.panelTitle}>{ROOM_WORDS.inputs}</h3>
        <p className={styles.muted}>
          Brief version {b.version}, {b.fields.filter((f) => f.kept).length} kept lines.
        </p>
        {b.words_only_ids.length > 0 ? (
          <p className={styles.muted}>{ROOM_WORDS.wordsOnly(b.words_only_ids.length)}</p>
        ) : null}
        <ul className={styles.threadList}>
          {cited.map((id) => (
            <li key={id} data-left-out={leftOut.has(id) ? 'true' : 'false'}>
              <span style={leftOut.has(id) ? { textDecoration: 'line-through' } : undefined}>
                {names.get(id) ?? 'Removed item'}
              </span>{' '}
              {canEdit ? (
                <button
                  type="button"
                  className={styles.textButton}
                  disabled={busy}
                  onClick={() =>
                    setLeftOut((s) => {
                      const next = new Set(s);
                      if (next.has(id)) next.delete(id);
                      else next.add(id);
                      return next;
                    })
                  }
                >
                  {leftOut.has(id) ? 'Put back' : 'Leave out'}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        {canEdit ? (
          <button
            type="button"
            className={styles.primary}
            onClick={fire(showRoom)}
            disabled={busy}
            data-testid="room-show"
          >
            {ROOM_WORDS.show}
          </button>
        ) : null}
        {canEdit && busy && current ? (
          <button
            type="button"
            className={styles.textButton}
            onClick={fire(cancelRoom)}
            data-testid="room-cancel"
          >
            {ROOM_WORDS.cancel}
          </button>
        ) : null}
        <p className={styles.muted} aria-live="polite" data-testid="room-status">
          {roomPhase === 'waiting'
            ? ROOM_WORDS.waiting
            : roomPhase === 'making'
              ? ROOM_WORDS.making
              : roomPhase === 'done'
                ? ROOM_WORDS.done
                : roomPhase === 'failed'
                  ? ROOM_WORDS.failed
                  : roomPhase === 'off'
                    ? ROOM_WORDS.off
                    : roomPhase === 'cancelled'
                      ? ROOM_WORDS.cancelled
                      : ''}
        </p>
        {latest?.outputs.some((o) => o.copied_reference) ? (
          <p className={styles.muted} role="alert">
            {ROOM_WORDS.copied}
          </p>
        ) : null}
      </section>
    );
  };

  /** The inputs sheet: each picture made from this board, with the brief and items it came from. */
  const madeList = () => (
    <section aria-label={ROOM_WORDS.made} data-testid="room-made">
      <h3 className={styles.panelTitle}>{ROOM_WORDS.made}</h3>
      <OutputLevelBadge level={1} />
      <ol className={styles.threadList}>
        {rooms.map((r) => (
          <li key={r.run_id} data-testid="room-run">
            <p>
              {GENERATED_LABEL}, from brief version {r.brief_version}
              {r.outputs.length
                ? `, ${r.outputs.length} picture${r.outputs.length === 1 ? '' : 's'}`
                : ''}
            </p>
            <p className={styles.muted}>
              Made from:{' '}
              {r.element_ids.map((id) => names.get(id) ?? 'Removed item').join(', ') ||
                'the brief only'}
            </p>
            {r.words_only_ids.length > 0 ? (
              <p className={styles.muted}>{ROOM_WORDS.wordsOnly(r.words_only_ids.length)}</p>
            ) : null}
            {r.outputs.some((o) => o.copied_reference) ? (
              <p className={styles.muted}>{ROOM_WORDS.copied}</p>
            ) : null}
            {r.status === 'failed' ? <p className={styles.muted}>{ROOM_WORDS.failed}</p> : null}
            <button
              type="button"
              className={styles.textButton}
              onClick={() => onHighlight(r.element_ids)}
            >
              Show the items it came from
            </button>
          </li>
        ))}
      </ol>
    </section>
  );

  return (
    <aside className={styles.outline} aria-label={BRIEF_WORDS.title} data-testid="brief-panel">
      <div className={styles.panelHead}>
        <h2 className={styles.panelTitle}>{BRIEF_WORDS.title}</h2>
        <button type="button" className={styles.textButton} onClick={onClose}>
          Close
        </button>
      </div>
      {canEdit && (!brief || approved) ? (
        <button
          type="button"
          className={styles.primary}
          onClick={fire(make)}
          disabled={phase === 'reading'}
          data-testid="brief-make"
        >
          {BRIEF_WORDS.make}
        </button>
      ) : null}
      <p className={styles.muted} aria-live="polite">
        {phase === 'reading'
          ? BRIEF_WORDS.reading
          : phase === 'off'
            ? BRIEF_WORDS.off
            : phase === 'failed'
              ? BRIEF_WORDS.failed
              : phase === 'not_in_project'
                ? BRIEF_WORDS.notInProject
                : note}
      </p>
      {loaded && !brief && phase === 'idle' ? (
        <p className={styles.muted}>{BRIEF_WORDS.none}</p>
      ) : null}
      {brief ? (
        <>
          <p className={styles.muted}>{approved ? BRIEF_WORDS.approved : BRIEF_WORDS.draft}</p>
          {brief.words_only_ids.length > 0 ? (
            <p className={styles.muted}>{BRIEF_WORDS.wordsOnly(brief.words_only_ids.length)}</p>
          ) : null}
          <ol className={styles.threadList}>{brief.fields.map(line)}</ol>
          {editable ? (
            <button
              type="button"
              className={styles.primary}
              onClick={fire(() => change({ approve: true }))}
              disabled={!brief.fields.some((f) => f.kept)}
              data-testid="brief-approve"
            >
              Approve this brief
            </button>
          ) : null}
          {canEdit && approved && !brief.used ? (
            <button
              type="button"
              className={styles.primary}
              onClick={fire(() => change({ use: true }))}
              data-testid="brief-use"
            >
              Use this brief
            </button>
          ) : null}
          {brief.used ? <p className={styles.muted}>{BRIEF_WORDS.used}</p> : null}
          {roomImage && approved ? roomSection(brief) : null}
          {planThis && approved && canEdit ? planSection() : null}
        </>
      ) : null}
      {roomImage && rooms.length > 0 ? madeList() : null}
    </aside>
  );
}
