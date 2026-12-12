'use client';

import type { PlanFurniture, PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  type CatalogueFurnitureEntry,
  catalogueItem,
  cataloguePiece,
  familyAddCommands,
  familyLibrary,
  type FamilyLibraryItem,
  FURNITURE_BADGES,
  genericFurniture,
  genericPiece,
  type GenericFurnitureItem,
  genericFurnitureFor,
  genericSizeLine,
  libraryFits,
  type OwnFurnitureInput,
  ownItemProblem,
  ownPiece,
  type PlanAnalysis,
  type PlanCommand,
  placeFurniture,
  placementOptions,
  productLine,
} from '@tatva/design';
import { type DragEvent, useId, useMemo, useState } from 'react';
import { REAL_PRODUCTS_COPY as R } from '@/lib/catalogue';
import { len, type Units } from './format';
import { FURNITURE_COPY as C, furnitureSize } from './furniture-copy';
import { useFurnitureOn, useFurniturePlacement } from './furniture-flag';
import { useFurnishChoice, useProductsWith3d, useRealProducts } from './real-products';
import styles from './studio.module.css';

/** W2.09: the badge on a product with a real 3D model. */
export const R3D = { badge: '3D', title: 'Shows as a real 3D model in the 3D view' } as const;

type PickerState =
  { kind: 'idle' } | { kind: 'error'; message: string } | { kind: 'added'; message: string };

/** The kinds of piece an own item may be (plain words to plan categories). */
const OWN_KINDS: readonly { value: string; label: string }[] = [
  { value: 'bed', label: 'Bed' },
  { value: 'sofa', label: 'Sofa' },
  { value: 'wardrobe', label: 'Wardrobe' },
  { value: 'desk', label: 'Table or desk' },
  { value: 'chair', label: 'Chair' },
  { value: 'cabinet', label: 'Cabinet or shelf' },
  { value: 'other', label: 'Something else' },
];

const OWN_COPY = {
  open: 'Add your own item',
  title: 'Your own item',
  note: 'Type the size of a piece you already have. Tatva uses your size as it is.',
  name: 'Name',
  kind: 'Kind of piece',
  width: 'Width (cm)',
  depth: 'Depth (cm)',
  height: 'Height (cm)',
  add: 'Add my item',
} as const;

/** The largest width and depth of a room's inside (its bounding box), for "Fits this room". */
function roomBox(plan: PlanScene, roomId: string): { w: number; d: number } | null {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  const g = analysePlan(plan, room.level_id).rooms.find((x) => x.room.id === roomId);
  const poly = g && (g.inner_polygon.length >= 3 ? g.inner_polygon : g.polygon);
  if (!poly || poly.length < 3) return null;
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  return { w: Math.max(...xs) - Math.min(...xs), d: Math.max(...ys) - Math.min(...ys) };
}

/**
 * AHS-P05.10 (doc 23 section 5.9): the picker as the 3D editor's furniture library. Adds a type
 * filter and "Fits this space" over every section (each answer is the placement engine's own,
 * `libraryFits`, for the items in the list only), the parametric families (Professional), and
 * dragging an item onto the 3D view (`dragType`). Absent: the picker is exactly as before.
 */
export interface FurnitureLibraryOptions {
  /** Professional: the parametric families ("Made to size", AHS-P04.1 and P04.4). */
  families: boolean;
  /** The editor's analysis of the floor, so the fit answers share one analysis. */
  analysis?: PlanAnalysis;
  /** The drag data type the 3D view accepts; absent, items are not draggable. */
  dragType?: string;
}

/** AHS-P05.10: what a dragged library item carries (the 3D view's drop reads it back). */
export interface LibraryDragData {
  kind: 'generic' | 'family';
  key: string;
}

export const LIBRARY_COPY = {
  type: 'Type',
  anyType: 'Any type',
  fits: 'Fits this space',
  fitsHint: 'Tatva checks each piece against the free floor of this room.',
  families: 'Made to size',
  familiesNote:
    'Pieces Tatva builds from their parts. Change any size afterwards in Details. Sizes are Tatva estimates.',
  familyBadge: 'Made to size',
  defaults: 'Starts at',
  noMatch: 'Nothing here fits these filters. Try another type or room.',
  drag: 'Drag onto the 3D view to place it there, or choose it to let Tatva place it.',
} as const;

const fits = (e: CatalogueFurnitureEntry, box: { w: number; d: number }) =>
  (e.width_mm <= box.w && e.depth_mm <= box.d) || (e.width_mm <= box.d && e.depth_mm <= box.w);

/**
 * BF-090 furniture picker (prompt sections 8 and 9), with BF-092's sections. "Generic pieces":
 * the generic pieces for the chosen room (the ones offered first for its type, then "Other
 * pieces"). "Real products" (DS-034 in Simple mode, D-BF-0925): verified catalogue products with
 * a maker-confirmed size, filtered by kind and size only, hidden with a line when the catalogue
 * has none. "Your own item": a size the person types. Every piece shows exactly one badge.
 * Choosing any piece asks the same engine where it fits; when it does not fit, the plan is
 * unchanged and the failure line says why. Renders nothing while `PLAN_STUDIO_FURNITURE` is off.
 * No price anywhere (D-BF-0920).
 */
export function FurniturePicker({
  plan,
  roomId,
  units,
  run,
  onClose,
  placement = 'beside',
  library,
}: {
  plan: PlanScene;
  roomId: string;
  units: Units;
  run: (c: PlanCommand | PlanCommand[]) => void;
  onClose: () => void;
  /** `beside`: next to the selected-room card (laptop); `sheet`: inside the phone's bottom sheet. */
  placement?: 'beside' | 'sheet';
  /** AHS-P05.10: the 3D editor's library (filters, families, drag); absent, as before. */
  library?: FurnitureLibraryOptions;
}) {
  const on = useFurnitureOn();
  const placementRules = useFurniturePlacement();
  const titleId = useId();
  const ownId = useId();
  const [state, setState] = useState<PickerState>({ kind: 'idle' });
  const real = useRealProducts(on);
  // W2.09: a "3D" badge on products with a usable real model.
  const with3d = useProductsWith3d(real);
  const [choice, setChoice] = useFurnishChoice();
  const [category, setCategory] = useState('');
  const [sizeFilter, setSizeFilter] = useState<'any' | 'fits'>('any');
  const [ownOpen, setOwnOpen] = useState(false);
  const [own, setOwn] = useState({ label: '', category: 'other', w: '', d: '', h: '' });
  const [typeFilter, setTypeFilter] = useState('');
  const [fitsOnly, setFitsOnly] = useState(false);
  const room = plan.rooms.find((r) => r.id === roomId);
  const families = useMemo(() => (library?.families ? familyLibrary() : []), [library?.families]);
  if (!on || !room) return null;
  const { first, other } = genericFurnitureFor(room.type);
  // AHS-P05.10: "Fits this space" asks the placement engine, only while the filter is on and only
  // for the items listed (sharing the library's one analysis of the floor).
  const fitsHere = (x: Pick<GenericFurnitureItem, 'label' | 'width_mm' | 'depth_mm'>) =>
    libraryFits(plan, x, room.id, library?.analysis);
  const shown = <T extends Pick<GenericFurnitureItem, 'label' | 'width_mm' | 'depth_mm'>>(
    items: readonly T[],
    category: (x: T) => string,
  ) =>
    library
      ? items.filter(
          (x) => (!typeFilter || category(x) === typeFilter) && (!fitsOnly || fitsHere(x)),
        )
      : items;
  const dragProps = (data: LibraryDragData) =>
    library?.dragType
      ? {
          draggable: true,
          onDragStart: (ev: DragEvent<HTMLButtonElement>) => {
            ev.dataTransfer.setData(library.dragType!, JSON.stringify(data));
            ev.dataTransfer.effectAllowed = 'copy';
          },
        }
      : {};

  const placeWith = (
    size: Pick<GenericFurnitureItem, 'label' | 'width_mm' | 'depth_mm'>,
    command: (at: {
      x_mm: number;
      y_mm: number;
      rotation_deg: number;
    }) => PlanCommand | PlanCommand[],
    /** IE-M1c/d: the piece at a candidate spot and its category, for the placement rules. */
    piece: {
      build: (at: { x_mm: number; y_mm: number; rotation_deg: number }) => PlanFurniture;
      category: string;
    },
  ) => {
    const at = placeFurniture(
      plan,
      size,
      room.id,
      undefined,
      placementOptions(placementRules, piece.build, piece.category),
    );
    if (!at.ok) {
      setState({
        kind: 'error',
        message:
          at.reason === 'no_space'
            ? C.noSpace(room.name, size.label, furnitureSize(size.width_mm, size.depth_mm, units))
            : at.message,
      });
      return;
    }
    run(command({ x_mm: at.x_mm, y_mm: at.y_mm, rotation_deg: at.rotation_deg }));
    setState({ kind: 'added', message: C.added(size.label) });
  };

  const choose = (item: GenericFurnitureItem) =>
    placeWith(item, (at) => ({ type: 'add_furniture', key: item.key, room_id: room.id, at }), {
      build: (at) => genericPiece(item, '__candidate', room.level_id, at),
      category: item.category,
    });

  // AHS-P05.10: a family is its generic piece, placed by the engine at the family's own size, then
  // its parts; both commands go in one array, so one undo step.
  const chooseFamily = (item: FamilyLibraryItem) =>
    placeWith(item, (at) => familyAddCommands(plan, item, room.id, at).commands, {
      build: (at) => {
        const base = genericFurniture(item.base)!;
        return genericPiece(
          { ...base, width_mm: item.width_mm, depth_mm: item.depth_mm, height_mm: item.height_mm },
          '__candidate',
          room.level_id,
          at,
        );
      },
      category: item.category,
    });

  const chooseProduct = (e: CatalogueFurnitureEntry) =>
    placeWith(
      catalogueItem(e),
      (at) => ({
        type: 'add_furniture',
        catalogue: e,
        room_id: room.id,
        at,
      }),
      { build: (at) => cataloguePiece(e, '__candidate', room.level_id, at), category: e.category },
    );

  const addOwn = () => {
    const cm = (v: string) => Math.round(Number(v) * 10);
    const input: OwnFurnitureInput = {
      label: own.label,
      category: own.category,
      width_mm: cm(own.w),
      depth_mm: cm(own.d),
      height_mm: cm(own.h),
    };
    const problem = ownItemProblem(input);
    if (problem) {
      setState({ kind: 'error', message: problem });
      return;
    }
    placeWith(
      { label: input.label.trim(), width_mm: input.width_mm, depth_mm: input.depth_mm },
      (at) => ({ type: 'add_furniture', own: input, room_id: room.id, at }),
      {
        build: (at) => ownPiece(input, '__candidate', room.level_id, at),
        category: input.category,
      },
    );
  };

  // BF-196 item 2: `productLine` split into the name ("Maker Product,") and the sizes, so a long
  // name can be clamped without hiding the sizes; the text read out is the same line as before.
  const lengthOf = (mm: number) => len(mm, units);
  const productSizes = (e: Parameters<typeof productLine>[0]) =>
    productLine({ ...e, brand: '', product: '' }, lengthOf).replace(/^\s*,\s*/, '');
  const productName = (e: Parameters<typeof productLine>[0]) => {
    const full = productLine(e, lengthOf);
    return full.slice(0, full.length - productSizes(e).length).trimEnd();
  };

  const group = (label: string, all: GenericFurnitureItem[]) => {
    const items = shown(all, (x) => x.category);
    return items.length ? (
      <section className={styles.furnGroup} aria-label={label}>
        <h5 className={styles.furnGroupTitle}>{label}</h5>
        <ul className={styles.furnList}>
          {items.map((item) => (
            <li key={item.key}>
              <button
                type="button"
                className={styles.furnItem}
                data-testid={`furniture-item-${item.key}`}
                onClick={() => choose(item)}
                {...dragProps({ kind: 'generic', key: item.key })}
              >
                <span className={styles.furnLabel}>{item.label}</span>
                <span className={styles.furnSize}>
                  {furnitureSize(item.width_mm, item.depth_mm, units)}
                </span>
                <span className={styles.furnBasis}>{genericSizeLine(item)}</span>
                <span className={styles.furnBadge}>{FURNITURE_BADGES.generic}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    ) : null;
  };

  const familySection = () => {
    const items = shown(families, (x) => x.category);
    return (
      <section aria-label={LIBRARY_COPY.families} data-testid="library-families">
        <h4 className={styles.furnGroupTitle}>{LIBRARY_COPY.families}</h4>
        <p className={styles.furnNote}>{LIBRARY_COPY.familiesNote}</p>
        {items.length ? (
          <ul className={styles.furnList}>
            {items.map((item) => (
              <li key={item.family}>
                <button
                  type="button"
                  className={styles.furnItem}
                  data-testid={`library-family-${item.family}`}
                  onClick={() => chooseFamily(item)}
                  {...dragProps({ kind: 'family', key: item.family })}
                >
                  <span className={styles.furnLabel}>{item.label}</span>
                  <span className={styles.furnSize}>
                    {LIBRARY_COPY.defaults} {furnitureSize(item.width_mm, item.depth_mm, units)},{' '}
                    {len(item.height_mm, units)} high
                  </span>
                  <span className={styles.furnBadge}>{LIBRARY_COPY.familyBadge}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.furnNote}>{LIBRARY_COPY.noMatch}</p>
        )}
      </section>
    );
  };

  const libraryTypes = library
    ? [
        ...new Set([
          ...first.map((x) => x.category),
          ...other.map((x) => x.category),
          ...families.map((x) => x.category),
        ]),
      ].sort()
    : [];

  const realSection = () => {
    if (real.state === 'loading') return <p className={styles.furnNote}>{R.loading}</p>;
    if (real.state === 'none')
      return (
        <p className={styles.furnNote} data-testid="real-products-none">
          {R.none}
        </p>
      );
    if (real.state === 'error')
      return (
        <p className={styles.furnNote} data-testid="real-products-error">
          {R.error}
        </p>
      );
    const box = sizeFilter === 'fits' ? roomBox(plan, room.id) : null;
    const kinds = [...new Set(real.entries.map((e) => e.category))].sort();
    const products = real.entries.filter(
      (e) =>
        (!category || e.category === category) &&
        (!box || fits(e, box)) &&
        (!library || !typeFilter || e.category === typeFilter) &&
        (!library || !fitsOnly || fitsHere(catalogueItem(e))),
    );
    return (
      <>
        <div className={styles.furnFilters}>
          <label className={styles.furnFilter}>
            <span>{R.category}</span>
            <select
              className={styles.select}
              value={category}
              onChange={(ev) => setCategory(ev.target.value)}
            >
              <option value="">{R.anyCategory}</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {k.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.furnFilter}>
            <span>{R.size}</span>
            <select
              className={styles.select}
              value={sizeFilter}
              onChange={(ev) => setSizeFilter(ev.target.value as 'any' | 'fits')}
            >
              <option value="any">{R.anySize}</option>
              <option value="fits">{R.fits}</option>
            </select>
          </label>
        </div>
        {products.length ? (
          <ul className={styles.furnList}>
            {products.map((e) => (
              <li key={e.catalogue_id}>
                <button
                  type="button"
                  className={styles.furnItem}
                  data-testid={`real-product-${e.catalogue_id}`}
                  onClick={() => chooseProduct(e)}
                >
                  {/* BF-196 item 2: the name keeps to two lines; the sizes follow on their own. */}
                  <span
                    className={`${styles.furnLabel} ${styles.furnClamp}`}
                    title={productName(e)}
                  >
                    {productName(e)}
                  </span>{' '}
                  <span className={styles.furnSize}>{productSizes(e)}</span>
                  <span className={styles.furnBasis}>{R.confirmed}</span>
                  <span className={styles.furnBadge}>{FURNITURE_BADGES.verified}</span>
                  {with3d.has(e.catalogue_id) ? (
                    <span className={styles.furnBadge} title={R3D.title}>
                      {R3D.badge}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.furnNote}>{R.noMatch}</p>
        )}
      </>
    );
  };

  return (
    <div
      className={`${styles.furnPicker} ${placement === 'sheet' ? styles.furnPickerSheet : ''}`}
      role="dialog"
      aria-labelledby={titleId}
      data-testid="furniture-picker"
    >
      <div className={styles.furnHead}>
        <h3 id={titleId} className={styles.furnTitle}>
          {C.title(room.name)}
        </h3>
        <button type="button" className={styles.btnGhost} onClick={onClose}>
          {C.close}
        </button>
      </div>
      {/* AHS-P05.10: in the library the generic note sits with the generic pieces it is about. */}
      {library ? null : <p className={styles.furnNote}>{C.note}</p>}
      <p className={styles.furnStatus} role="status" aria-live="polite">
        {state.kind === 'added' ? state.message : ''}
      </p>
      {state.kind === 'error' ? (
        <p className={styles.furnError} role="alert">
          {state.message}
        </p>
      ) : null}
      {library ? (
        <div className={styles.furnFilters} data-testid="library-filters">
          <label className={styles.furnFilter}>
            <span>{LIBRARY_COPY.type}</span>
            <select
              className={styles.select}
              value={typeFilter}
              onChange={(ev) => setTypeFilter(ev.target.value)}
            >
              <option value="">{LIBRARY_COPY.anyType}</option>
              {libraryTypes.map((k) => (
                <option key={k} value={k}>
                  {k.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.furnRadio} title={LIBRARY_COPY.fitsHint}>
            <input
              type="checkbox"
              checked={fitsOnly}
              data-testid="library-fits"
              onChange={(ev) => setFitsOnly(ev.target.checked)}
            />
            <span>{LIBRARY_COPY.fits}</span>
          </label>
        </div>
      ) : null}
      {library?.dragType ? <p className={styles.furnNote}>{LIBRARY_COPY.drag}</p> : null}
      <div className={styles.furnScroll}>
        {library?.families ? familySection() : null}
        <section aria-label={R.generic} data-testid="generic-pieces">
          <h4 className={styles.furnGroupTitle}>{R.generic}</h4>
          {library ? <p className={styles.furnNote}>{C.note}</p> : null}
          {group(C.forRoom, first)}
          {group(C.other, other)}
        </section>
        <section aria-label={R.section} data-testid="real-products">
          <h4 className={styles.furnGroupTitle}>{R.section}</h4>
          {realSection()}
        </section>
        <section aria-label={OWN_COPY.title} data-testid="own-item">
          <h4 className={styles.furnGroupTitle}>{OWN_COPY.title}</h4>
          {ownOpen ? (
            <form
              className={styles.furnOwn}
              aria-describedby={ownId}
              onSubmit={(ev) => {
                ev.preventDefault();
                addOwn();
              }}
            >
              <p id={ownId} className={styles.furnNote}>
                {OWN_COPY.note}
              </p>
              <label className={styles.furnFilter}>
                <span>{OWN_COPY.name}</span>
                <input
                  className={styles.input}
                  value={own.label}
                  maxLength={80}
                  onChange={(ev) => setOwn({ ...own, label: ev.target.value })}
                />
              </label>
              <label className={styles.furnFilter}>
                <span>{OWN_COPY.kind}</span>
                <select
                  className={styles.select}
                  value={own.category}
                  onChange={(ev) => setOwn({ ...own, category: ev.target.value })}
                >
                  {OWN_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </label>
              {(['w', 'd', 'h'] as const).map((k) => (
                <label key={k} className={styles.furnFilter}>
                  <span>
                    {k === 'w' ? OWN_COPY.width : k === 'd' ? OWN_COPY.depth : OWN_COPY.height}
                  </span>
                  <input
                    className={styles.input}
                    inputMode="decimal"
                    value={own[k]}
                    onChange={(ev) => setOwn({ ...own, [k]: ev.target.value })}
                  />
                </label>
              ))}
              <span className={styles.furnBadge}>{FURNITURE_BADGES.own}</span>
              <button type="submit" className={styles.furnItem} data-testid="own-item-add">
                {OWN_COPY.add}
              </button>
            </form>
          ) : (
            <button
              type="button"
              className={styles.furnItem}
              data-testid="own-item-open"
              onClick={() => setOwnOpen(true)}
            >
              {OWN_COPY.open}
            </button>
          )}
        </section>
        <fieldset className={styles.furnChoice} data-testid="furnish-choice">
          <legend className={styles.furnGroupTitle}>{R.furnishLegend}</legend>
          <label className={styles.furnRadio}>
            <input
              type="radio"
              name={`${titleId}-furnish`}
              checked={choice === 'real'}
              onChange={() => setChoice('real')}
            />
            <span>{R.furnishReal}</span>
          </label>
          <label className={styles.furnRadio}>
            <input
              type="radio"
              name={`${titleId}-furnish`}
              checked={choice === 'generic'}
              onChange={() => setChoice('generic')}
            />
            <span>{R.furnishGeneric}</span>
          </label>
        </fieldset>
      </div>
    </div>
  );
}
