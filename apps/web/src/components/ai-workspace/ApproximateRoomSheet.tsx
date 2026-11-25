'use client';

/*
 * ARD 11: "Make an approximate room" (prompt 11 Frontend web and G). The entry sits in the context
 * panel: hidden while `scene_state` is off, "Read the room first" until a done reading with v3,
 * then the sheet: room type and name, the three sizes with a unit switch (each shown in rounded
 * millimetres), which wall the camera faces, the reading's windows and doors with a wall each,
 * the furniture to try, and "I measured this room on site". Create is disabled with its reason.
 * After Create: a result card with the "Approximate layout from a photo" badge, a read-only plan
 * preview, what was placed and not placed in plain words, the sizes as typed ("estimated" unless
 * measured on site) and the app link. There is no web room editor.
 */

import {
  RoomType,
  type ApproximateSceneRequest,
  type ApproximateSceneResult,
  type WorkspaceProject,
  type WorkspaceSceneProject,
} from '@tatva/contracts';
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/Button';
import type { MemberResult } from '@/lib/member-api';
import {
  PLAN_WALLS,
  SIZE_KEYS,
  SIZE_UNITS,
  appLink,
  buildRequest,
  defaultName,
  defaultRoomType,
  editedReading,
  emptySizes,
  furnitureRows,
  nameOk,
  openingLabel,
  openingRows,
  openingSegment,
  previewFromProject,
  previewFromRequest,
  refWords,
  roomLabel,
  sceneEntry,
  sceneFailure,
  sizeMm,
  sizesIssue,
  sourceVersionId,
  typedSize,
  withCamera,
  type FurnitureRow,
  type OpeningRow,
  type OpeningWall,
  type PlanPreview,
  type PlanWall,
  type PreviewProject,
  type SizeKey,
  type SizeUnit,
  type Sizes,
} from './approximate-room-model';
import { RadioGroup } from './RadioGroup';
import { createScene, readScenePreview } from './workspace-client';
import { t, type WsKey } from './workspace-copy';
import styles from './workspace.module.css';
import own from './approximate-room.module.css';

export interface SceneClient {
  create: (
    id: string,
    body: ApproximateSceneRequest,
  ) => Promise<MemberResult<ApproximateSceneResult>>;
  preview: (designProjectId: string) => Promise<MemberResult<PreviewProject>>;
}

const DEFAULT_CLIENT: SceneClient = {
  create: (id, body) => createScene(id, body),
  preview: (designId) => readScenePreview(designId),
};

const SIZE_LABEL: Record<SizeKey, WsKey> = {
  width: 'ws.scene.width',
  depth: 'ws.scene.depth',
  height: 'ws.scene.height',
};
const WALL_LABEL: Record<OpeningWall, WsKey> = {
  north: 'ws.scene.wall.north',
  east: 'ws.scene.wall.east',
  south: 'ws.scene.wall.south',
  west: 'ws.scene.wall.west',
  not_in_room: 'ws.scene.wall.not_in_room',
};

/** What the result card shows, kept from the press (the sizes exactly as typed). */
export interface CreatedRoom {
  result: ApproximateSceneResult;
  request: ApproximateSceneRequest;
  typed: { key: SizeKey; text: string }[];
  words: Map<string, string>;
  onSite: boolean;
}

type Phase =
  | { k: 'closed' }
  | { k: 'open' }
  | { k: 'creating' }
  | { k: 'failed'; key: WsKey; ref: string | null }
  | { k: 'created'; room: CreatedRoom };

export interface ApproximateRoomPanelProps {
  project: WorkspaceProject;
  online: boolean;
  /** The photo thumbnail beside the camera wall picker, when there is one. */
  photoSrc?: string | null;
  /** Refetch the project payload (its `scene_projects` then list the new room). */
  onCreated: () => void;
  client?: SceneClient;
}

/** The context panel section: entry, sheet, the new room's card and the rooms made before. */
export function ApproximateRoomPanel({
  project,
  online,
  photoSrc = null,
  onCreated,
  client = DEFAULT_CLIENT,
}: ApproximateRoomPanelProps) {
  const entry = sceneEntry(project);
  const [phase, setPhase] = useState<Phase>({ k: 'closed' });
  const headingId = useId();
  const readFirstId = useId();
  if (entry === 'hidden') return null;
  const earlier = (project.scene_projects ?? []).filter(
    (s) => phase.k !== 'created' || s.id !== phase.room.result.design_project_id,
  );
  const sheetOpen = phase.k === 'open' || phase.k === 'creating' || phase.k === 'failed';
  return (
    <section className={styles.section} aria-labelledby={headingId} data-scene="">
      <h3 id={headingId} className={styles.label}>
        {t('ws.scene.entry')}
      </h3>
      {entry === 'read_first' ? (
        <>
          <Button variant="secondary" disabled aria-describedby={readFirstId}>
            {t('ws.scene.entry')}
          </Button>
          <p id={readFirstId} className={styles.help}>
            {t('ws.scene.read_first')}
          </p>
        </>
      ) : sheetOpen ? (
        <ApproximateRoomSheet
          project={project}
          online={online}
          photoSrc={photoSrc}
          creating={phase.k === 'creating'}
          failure={phase.k === 'failed' ? phase : null}
          onClose={() => setPhase({ k: 'closed' })}
          onCreate={async (req, extra) => {
            setPhase({ k: 'creating' });
            const r = await client.create(project.id, req);
            if (!r.ok) {
              setPhase({ k: 'failed', ...sceneFailure(r) });
              return;
            }
            setPhase({ k: 'created', room: { result: r.data, request: req, ...extra } });
            onCreated();
          }}
        />
      ) : (
        <Button variant="secondary" onClick={() => setPhase({ k: 'open' })}>
          {t('ws.scene.entry')}
        </Button>
      )}
      {phase.k === 'created' ? <SceneResultCard room={phase.room} client={client} /> : null}
      {earlier.length > 0 ? <SceneProjectList items={earlier} /> : null}
    </section>
  );
}

// ---- the sheet ------------------------------------------------------------------------------------

export interface ApproximateRoomSheetProps {
  project: WorkspaceProject;
  online: boolean;
  photoSrc: string | null;
  creating: boolean;
  failure: { key: WsKey; ref: string | null } | null;
  onClose: () => void;
  onCreate: (
    req: ApproximateSceneRequest,
    extra: Omit<CreatedRoom, 'result' | 'request'>,
  ) => void | Promise<void>;
}

export function ApproximateRoomSheet({
  project,
  online,
  photoSrc,
  creating,
  failure,
  onClose,
  onCreate,
}: ApproximateRoomSheetProps) {
  const v3 = useMemo(() => editedReading(project), [project]);
  const initialType = defaultRoomType(v3, project.room_type);
  const [roomType, setRoomType] = useState<RoomType>(initialType);
  const [name, setName] = useState(defaultName(initialType));
  const [nameTouched, setNameTouched] = useState(false);
  const [unit, setUnit] = useState<SizeUnit>('m');
  const [sizes, setSizes] = useState<Sizes>(emptySizes);
  const [camera, setCamera] = useState<PlanWall>('north');
  const [openings, setOpenings] = useState<OpeningRow[]>(() =>
    v3 ? openingRows(v3, 'north') : [],
  );
  const [furniture, setFurniture] = useState<FurnitureRow[]>(() => (v3 ? furnitureRows(v3) : []));
  const [onSite, setOnSite] = useState(false);
  const ids = useId();

  const issue = sizesIssue(unit, sizes);
  const source = sourceVersionId(project);
  const form = { roomType, name, unit, sizes, camera, openings, furniture, onSite };
  const request = source ? buildRequest(form, source) : null;
  const reason: WsKey | null = issue
    ? (`ws.scene.${issue}` as WsKey)
    : !nameOk(name)
      ? 'ws.scene.name_help'
      : !online
        ? 'ws.state.offline'
        : null;
  const failedItem = failure?.ref ? openings.find((o) => o.ref === failure.ref) : undefined;

  const create = () => {
    if (!request || reason || creating || !v3) return;
    void onCreate(request, {
      typed: SIZE_KEYS.map((key) => ({ key, text: typedSize(unit, sizes[key]) })),
      words: refWords(v3, camera),
      onSite,
    });
  };

  return (
    <div className={own.sheet} data-scene-sheet="">
      <h4 className={styles.label}>{t('ws.scene.title')}</h4>
      <p className={styles.help}>{t('ws.scene.intro')}</p>

      <div className={own.field}>
        <label className={styles.label} htmlFor={`${ids}-type`}>
          {t('ws.scene.room_type')}
        </label>
        <select
          id={`${ids}-type`}
          className={styles.input}
          value={roomType}
          onChange={(e) => {
            const next = e.target.value as RoomType;
            setRoomType(next);
            if (!nameTouched) setName(defaultName(next));
          }}
        >
          {RoomType.options.map((r) => (
            <option key={r} value={r}>
              {roomLabel(r)}
            </option>
          ))}
        </select>
      </div>

      <div className={own.field}>
        <label className={styles.label} htmlFor={`${ids}-name`}>
          {t('ws.scene.name')}
        </label>
        <input
          id={`${ids}-name`}
          className={styles.input}
          value={name}
          maxLength={80}
          aria-describedby={`${ids}-name-help`}
          onChange={(e) => {
            setNameTouched(true);
            setName(e.target.value);
          }}
        />
        <p id={`${ids}-name-help`} className={styles.help}>
          {t('ws.scene.name_help')}
        </p>
      </div>

      <fieldset className={own.group}>
        <legend className={styles.label}>{t('ws.scene.sizes')}</legend>
        <p className={styles.help}>{t('ws.scene.sizes_help')}</p>
        <RadioGroup
          label={t('ws.scene.unit')}
          kind="segment"
          choices={SIZE_UNITS.map((u) => ({ value: u, label: t(`ws.scene.unit.${u}` as WsKey) }))}
          value={unit}
          onChange={setUnit}
        />
        {SIZE_KEYS.map((key) => (
          <SizeInput
            key={key}
            id={`${ids}-${key}`}
            label={t(SIZE_LABEL[key])}
            unit={unit}
            value={sizes[key]}
            onChange={(v) => setSizes((s) => ({ ...s, [key]: v }))}
          />
        ))}
      </fieldset>

      <fieldset className={own.group}>
        <legend className={styles.label}>{t('ws.scene.camera_wall')}</legend>
        <p className={styles.help}>{t('ws.scene.camera_help')}</p>
        <div className={own.cameraRow}>
          <CameraWallPicker
            value={camera}
            onChange={(w) => {
              setCamera(w);
              setOpenings((rows) => withCamera(rows, w));
            }}
          />
          {photoSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className={own.photo} src={photoSrc} alt={t('ws.scene.photo_alt')} />
          ) : null}
        </div>
      </fieldset>

      <fieldset className={own.group}>
        <legend className={styles.label}>{t('ws.scene.openings')}</legend>
        {openings.length === 0 ? (
          <p className={styles.help}>{t('ws.scene.openings_none')}</p>
        ) : (
          <>
            <p className={styles.help}>{t('ws.scene.openings_help')}</p>
            <ul className={own.list} data-scene-openings="">
              {openings.map((o) => (
                <OpeningItem
                  key={o.ref}
                  id={`${ids}-${o.ref}`}
                  row={o}
                  onChange={(next) =>
                    setOpenings((rows) => rows.map((r) => (r.ref === o.ref ? next : r)))
                  }
                />
              ))}
            </ul>
          </>
        )}
      </fieldset>

      <fieldset className={own.group}>
        <legend className={styles.label}>{t('ws.scene.furniture')}</legend>
        {furniture.length === 0 ? (
          <p className={styles.help}>{t('ws.scene.furniture_none')}</p>
        ) : (
          <>
            <p className={styles.help}>{t('ws.scene.furniture_help')}</p>
            <ul className={own.list} data-scene-furniture="">
              {furniture.map((f) => (
                <li key={f.ref}>
                  <label className={own.check}>
                    <input
                      type="checkbox"
                      checked={f.include}
                      onChange={(e) =>
                        setFurniture((rows) =>
                          rows.map((r) =>
                            r.ref === f.ref ? { ...r, include: e.target.checked } : r,
                          ),
                        )
                      }
                    />
                    <span>{capital(f.item)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
      </fieldset>

      <div className={own.field}>
        <label className={own.check}>
          <input
            type="checkbox"
            checked={onSite}
            aria-describedby={`${ids}-onsite`}
            onChange={(e) => setOnSite(e.target.checked)}
          />
          <span>{t('ws.scene.on_site')}</span>
        </label>
        <p id={`${ids}-onsite`} className={styles.help}>
          {t('ws.scene.on_site_help')}
        </p>
      </div>

      {failure ? (
        <div role="alert" className={styles.error} data-scene-error="">
          <p className={styles.label}>{t('ws.scene.failed')}</p>
          <p>
            {t(failure.key)}
            {failedItem ? ` ${openingLabel(failedItem)}.` : ''}
          </p>
        </div>
      ) : null}

      <div className={styles.row}>
        <Button
          onClick={create}
          disabled={!!reason || !request}
          loading={creating}
          loadingLabel={t('ws.scene.creating')}
          aria-describedby={reason ? `${ids}-reason` : undefined}
          data-scene-create=""
        >
          {t('ws.scene.create')}
        </Button>
        <Button variant="tertiary" onClick={onClose} disabled={creating}>
          {t('ws.scene.close')}
        </Button>
      </div>
      {reason ? (
        <p id={`${ids}-reason`} className={styles.help} data-scene-reason="">
          {t(reason)}
        </p>
      ) : null}
    </div>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function SizeInput({
  id,
  label,
  unit,
  value,
  onChange,
}: {
  id: string;
  label: string;
  unit: SizeUnit;
  value: { main: string; inches: string };
  onChange: (v: { main: string; inches: string }) => void;
}) {
  const mm = sizeMm(unit, value);
  const feet = unit === 'ft_in';
  return (
    <div className={`${own.sizeRow} ${feet ? '' : own.sizeRowSingle}`} data-scene-size="">
      <div className={own.field}>
        <label className={styles.label} htmlFor={`${id}-main`}>
          {feet ? t('ws.scene.feet', { size: label }) : `${label} (${unit})`}
        </label>
        <input
          id={`${id}-main`}
          className={styles.input}
          inputMode="decimal"
          autoComplete="off"
          value={value.main}
          onChange={(e) => onChange({ ...value, main: e.target.value })}
        />
      </div>
      {feet ? (
        <div className={own.field}>
          <label className={styles.label} htmlFor={`${id}-in`}>
            {t('ws.scene.inches', { size: label })}
          </label>
          <input
            id={`${id}-in`}
            className={styles.input}
            inputMode="decimal"
            autoComplete="off"
            value={value.inches}
            onChange={(e) => onChange({ ...value, inches: e.target.value })}
          />
        </div>
      ) : null}
      <output className={own.mm} htmlFor={feet ? `${id}-main ${id}-in` : `${id}-main`}>
        {mm === null ? '' : t('ws.scene.in_mm', { mm })}
      </output>
    </div>
  );
}

/** A plan square seen from above with one button per wall (top is north on the room plan). */
export function CameraWallPicker({
  value,
  onChange,
}: {
  value: PlanWall;
  onChange: (w: PlanWall) => void;
}) {
  const place: Record<PlanWall, { gridRow: number; gridColumn: number }> = {
    north: { gridRow: 1, gridColumn: 2 },
    west: { gridRow: 2, gridColumn: 1 },
    east: { gridRow: 2, gridColumn: 3 },
    south: { gridRow: 3, gridColumn: 2 },
  };
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const next = PLAN_WALLS[(i + step + PLAN_WALLS.length) % PLAN_WALLS.length]!;
    onChange(next);
    (
      e.currentTarget.parentElement?.querySelector(`[data-wall="${next}"]`) as HTMLElement | null
    )?.focus();
  };
  // The chosen wall is drawn thick; a small arrow in the middle points at it.
  const line: Record<PlanWall, [number, number, number, number]> = {
    north: [10, 10, 90, 10],
    east: [90, 10, 90, 90],
    south: [10, 90, 90, 90],
    west: [10, 10, 10, 90],
  };
  const arrow: Record<PlanWall, string> = {
    north: '50,38 42,56 58,56',
    south: '50,62 42,44 58,44',
    east: '62,50 44,42 44,58',
    west: '38,50 56,42 56,58',
  };
  return (
    <div className={own.camera} role="radiogroup" aria-label={t('ws.scene.camera_wall')}>
      {PLAN_WALLS.map((w, i) => (
        <button
          key={w}
          type="button"
          role="radio"
          aria-checked={w === value}
          tabIndex={w === value ? 0 : -1}
          className={own.wallButton}
          style={place[w]}
          data-wall={w}
          onClick={() => onChange(w)}
          onKeyDown={(e) => move(e, i)}
        >
          {t(WALL_LABEL[w])}
        </button>
      ))}
      <svg
        className={own.cameraPlan}
        viewBox="0 0 100 100"
        role="img"
        aria-label={t('ws.scene.plan_label', { wall: t(WALL_LABEL[value]).toLowerCase() })}
      >
        <rect className={own.planRoom} x="10" y="10" width="80" height="80" strokeWidth="2" />
        <line
          className={own.planChosen}
          x1={line[value][0]}
          y1={line[value][1]}
          x2={line[value][2]}
          y2={line[value][3]}
          strokeWidth="6"
        />
        <polygon className={own.planCamera} points={arrow[value]} />
      </svg>
    </div>
  );
}

function OpeningItem({
  id,
  row,
  onChange,
}: {
  id: string;
  row: OpeningRow;
  onChange: (r: OpeningRow) => void;
}) {
  const label = openingLabel(row);
  return (
    <li className={own.opening} data-ref={row.ref}>
      <span className={styles.label}>
        {label}, {t(`ws.scene.seen.${row.seen}` as WsKey)}
      </span>
      <select
        id={`${id}-wall`}
        className={styles.input}
        aria-label={t('ws.scene.wall_for', { item: label })}
        value={row.wall}
        onChange={(e) => {
          const wall = e.target.value as OpeningWall;
          onChange({
            ...row,
            wall,
            touched: true,
            include: wall === 'not_in_room' ? false : row.include || row.wall === 'not_in_room',
          });
        }}
      >
        {([...PLAN_WALLS, 'not_in_room'] as OpeningWall[]).map((w) => (
          <option key={w} value={w}>
            {t(WALL_LABEL[w])}
          </option>
        ))}
      </select>
      <label className={own.check}>
        <input
          type="checkbox"
          checked={row.include}
          disabled={row.wall === 'not_in_room'}
          onChange={(e) => onChange({ ...row, include: e.target.checked, touched: true })}
        />
        <span>{t('ws.scene.include', { item: label })}</span>
      </label>
    </li>
  );
}

// ---- the result -----------------------------------------------------------------------------------

export function SceneResultCard({ room, client }: { room: CreatedRoom; client: SceneClient }) {
  const { result, request, typed, words, onSite } = room;
  const [preview, setPreview] = useState<PlanPreview>(() => previewFromRequest(request));
  useEffect(() => {
    let live = true;
    void client.preview(result.design_project_id).then((r) => {
      const drawn = r.ok ? previewFromProject(r.data) : null;
      if (live && drawn) setPreview(drawn);
    });
    return () => {
      live = false;
    };
  }, [client, result.design_project_id]);
  const furnitureRef = (ref: string) => ref.startsWith('furniture-');
  const placed = result.placed.map((ref) => words.get(ref) ?? ref);
  const notPlaced = result.not_placed.filter(furnitureRef).map((ref) => words.get(ref) ?? ref);
  const openingsPlaced = request.openings.some((o) => o.include && o.wall !== 'not_in_room');
  return (
    <article className={own.card} data-scene-result="" aria-live="polite">
      <p className={styles.row}>
        <span className={styles.badge} data-scene-badge="">
          {t('ws.scene.title')}
        </span>
        <span className={styles.meta}>{t('ws.scene.created')}</span>
      </p>
      <h4 className={styles.label}>{request.name}</h4>
      <PlanPreviewSvg preview={preview} name={request.name} />
      <ul className={styles.help} data-scene-sizes="">
        {typed.map(({ key, text }) => (
          <li key={key}>
            {t('ws.scene.typed_size', { label: t(SIZE_LABEL[key]), value: text })}
            {onSite ? '' : `, ${t('ws.scene.estimated')}`}
          </li>
        ))}
      </ul>
      {openingsPlaced ? (
        <p className={styles.help}>
          {capital(t('ws.scene.position_guess'))}; {t('ws.scene.typical_size')}.
        </p>
      ) : null}
      <div>
        <p className={styles.label}>{t('ws.scene.placed')}</p>
        {placed.length ? (
          <ul data-scene-placed="">
            {placed.map((w, i) => (
              <li key={i}>{capital(w)}</li>
            ))}
          </ul>
        ) : (
          <p className={styles.help}>{t('ws.scene.nothing_placed')}</p>
        )}
      </div>
      {notPlaced.length ? (
        <div>
          <p className={styles.label}>{t('ws.scene.not_placed_heading')}</p>
          <ul data-scene-not-placed="">
            {notPlaced.map((item, i) => (
              <li key={i}>{t('ws.scene.not_placed', { item })}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <a className={styles.linkButton} href={appLink(result.design_project_id)} data-scene-open="">
        {t('ws.scene.open_app')}
      </a>
    </article>
  );
}

/** A read-only top-down plan: the room, gaps for openings (windows as a thin line), furniture. */
export function PlanPreviewSvg({ preview, name }: { preview: PlanPreview; name: string }) {
  const { width: W, depth: D } = preview;
  const pad = Math.max(W, D) * 0.06;
  const wall = Math.max(W, D) * 0.02;
  return (
    <svg
      className={own.plan}
      viewBox={`${-pad} ${-pad} ${W + pad * 2} ${D + pad * 2}`}
      role="img"
      aria-label={t('ws.scene.preview_label', { name })}
      data-scene-plan=""
    >
      <rect className={own.planRoom} x={0} y={0} width={W} height={D} strokeWidth={wall} />
      {preview.objects.map((o, i) => (
        <rect
          key={`o${i}`}
          className={own.planObject}
          x={o.x - o.w / 2}
          y={o.y - o.d / 2}
          width={o.w}
          height={o.d}
          strokeWidth={wall / 3}
          transform={`rotate(${o.rotation} ${o.x} ${o.y})`}
          data-plan-object=""
        >
          <title>{o.label}</title>
        </rect>
      ))}
      {preview.openings.map((o, i) => {
        const [x1, y1, x2, y2] = openingSegment(o, W, D);
        return (
          <g key={`w${i}`} data-plan-opening={o.kind}>
            <line
              className={own.planGap}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              strokeWidth={wall * 1.6}
            />
            {o.kind === 'window' ? (
              <line
                className={own.planWindow}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                strokeWidth={wall / 3}
              />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/** Rooms made from this photo before: the same badge and the app link (newest first). */
export function SceneProjectList({ items }: { items: readonly WorkspaceSceneProject[] }) {
  return (
    <div data-scene-projects="">
      <p className={styles.label}>{t('ws.scene.yours')}</p>
      <ul className={own.list}>
        {items.map((s) => (
          <li key={s.id} className={own.opening}>
            <span>{s.title}</span>
            <span className={styles.badge}>{t('ws.scene.title')}</span>
            <a className={styles.linkButton} href={appLink(s.id)}>
              {t('ws.scene.open_app')}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
