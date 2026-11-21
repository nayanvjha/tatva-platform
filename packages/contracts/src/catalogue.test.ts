import { describe, expect, it } from 'vitest';
import {
  AdminCatalogueProduct,
  CATALOGUE_DATA_STATE_LABEL,
  catalogueDataState,
  CatalogueCategory,
  CatalogueFinish,
  CatalogueImportRequest,
  CataloguePrice,
  CatalogueProduct,
  CatalogueProductDetail,
  CatalogueProductsQuery,
  colourSpaceFor,
  CreateCatalogueFinish,
} from './catalogue';
import { StartCatalogueFeedIngest, StartCatalogueSheetIngest } from './catalogue-ingest';
import {
  CatalogueFetchBaseUrl,
  CatalogueVariantInput,
  CreateCatalogueSource,
  RecordCataloguePermission,
} from './catalogue-supply';
import { FurnitureCategory } from './design';
import { PlanFurniture, PlanFurnitureCategory } from './plan';
import { PlanToolCall } from './plan-ai';
import { ERROR_STATUS } from './errors';

const id = '3b0d8c6e-6f4f-4d6b-9d55-1d6e2b9f0a11';
const variant = {
  id,
  code: 'q-1600',
  label: 'Queen',
  width_mm: 1_620,
  depth_mm: 2_100,
  height_mm: 900,
  front_access: 'none',
  size_provenance: 'manufacturer_confirmed',
  legacy_library_id: null,
  finishes: [],
} as const;
const product = {
  id,
  maker: 'Example Maker',
  maker_slug: 'example-maker',
  name: 'Panel bed',
  slug: 'panel-bed',
  category: 'bed',
  styles: [],
  demo: false,
  variants: [variant],
} as const;
const price = {
  variant_id: id,
  amount_paise: 2_500_000,
  currency: 'INR',
  city: 'bengaluru',
  observed_on: '2026-11-03',
  source: 'Example Store',
  source_ref: null,
  price_type: 'mrp',
} as const;

/** Every key in a parsed value, at any depth. */
function keys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => keys(x, out));
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      keys(x, out);
    }
  return out;
}

describe('catalogue contracts (DS-032, BF-092)', () => {
  it('categories are a superset of FurnitureCategory and valid plan categories', () => {
    for (const c of FurnitureCategory.options) expect(CatalogueCategory.options).toContain(c);
    for (const c of CatalogueCategory.options)
      expect(PlanFurnitureCategory.safeParse(c).success).toBe(true);
  });

  it('member shapes are strict and carry no price (D-BF-0920)', () => {
    expect(CatalogueProduct.safeParse(product).success).toBe(true);
    expect(CatalogueProduct.safeParse({ ...product, price: price }).success).toBe(false);
    expect(CatalogueProduct.safeParse({ ...product, prices: [price] }).success).toBe(false);
    expect(
      CatalogueProduct.safeParse({ ...product, variants: [{ ...variant, amount_paise: 1 }] })
        .success,
    ).toBe(false);
    const detail = CatalogueProductDetail.parse({ ...product, availability: [] });
    const all = keys(detail);
    for (const k of ['price', 'prices', 'amount_paise', 'currency', 'price_type', 'mrp'])
      expect(all.has(k)).toBe(false);
  });

  it('the list query refuses a price band before SD-12', () => {
    expect(CatalogueProductsQuery.safeParse({ price_band: 'b1' }).success).toBe(false);
    expect(CatalogueProductsQuery.parse({ verified: 'true', page: '2' })).toEqual({
      verified: true,
      page: 2,
    });
  });

  it('a price needs city, date, source and type; there is no quote type', () => {
    expect(CataloguePrice.safeParse(price).success).toBe(true);
    for (const k of ['city', 'observed_on', 'source', 'price_type'] as const) {
      const p: Record<string, unknown> = { ...price };
      delete p[k];
      expect(CataloguePrice.safeParse(p).success).toBe(false);
    }
    expect(CataloguePrice.safeParse({ ...price, price_type: 'quote' }).success).toBe(false);
    expect(CataloguePrice.safeParse({ ...price, currency: 'USD' }).success).toBe(false);
  });

  it('the staff shape carries prices', () => {
    const { demo: _demo, ...rest } = product;
    const p = AdminCatalogueProduct.safeParse({
      ...rest,
      maker_status: 'active',
      status: 'active',
      variants: [{ ...variant, status: 'active', size_evidence_ref: 'spec sheet 12' }],
      prices: [price],
      last_price_on: '2026-11-03',
      updated_at: '2026-11-16T00:00:00.000Z',
      review_state: 'approved',
      data_state: 'verified',
      version: 2,
      supplier: null,
      source: null,
      image_count: 0,
    });
    expect(p.success).toBe(true);
  });

  it('EC-004: the data state follows the record, never a guess (D-EC-0402)', () => {
    const confirmed = {
      status: 'active' as const,
      size_provenance: 'manufacturer_confirmed' as const,
    };
    const demo = { status: 'active' as const, size_provenance: 'demo_template' as const };
    const base = { status: 'active' as const, review_state: 'approved' as const };
    expect(catalogueDataState({ ...base, variants: [confirmed] })).toBe('verified');
    expect(catalogueDataState({ ...base, variants: [confirmed, demo] })).toBe('indicative');
    expect(catalogueDataState({ ...base, review_state: 'in_review', variants: [confirmed] })).toBe(
      'unverified',
    );
    expect(catalogueDataState({ ...base, status: 'retired', variants: [confirmed] })).toBe(
      'discontinued',
    );
    expect(
      catalogueDataState({
        ...base,
        variants: [confirmed],
        availability: [{ status: 'not_available' }, { status: 'not_available' }],
      }),
    ).toBe('unavailable');
    expect(
      catalogueDataState({
        ...base,
        variants: [confirmed],
        availability: [{ status: 'not_available' }, { status: 'made_to_order' }],
      }),
    ).toBe('verified');
    expect(Object.values(CATALOGUE_DATA_STATE_LABEL)).toEqual([
      'Verified',
      'Indicative',
      'Unverified',
      'Unavailable',
      'Discontinued',
    ]);
  });

  it('EC-004: sources need their owner, permissions a later end date, sizes their evidence', () => {
    expect(CreateCatalogueSource.safeParse({ kind: 'supplier_sheet', name: 'Sheet' }).success).toBe(
      false,
    );
    expect(
      CreateCatalogueSource.safeParse({
        kind: 'tatva_own',
        name: 'Own',
        supplier_id: '00000000-0000-4000-8000-000000000001',
      }).success,
    ).toBe(false);
    const perm = {
      granted_by_name: 'Fixture Owner',
      granted_on: '2026-11-01',
      evidence_ref: 'Fixture letter',
      allow_display: true,
      allow_download: false,
      allow_transform: false,
      allow_commercial: true,
      allow_ai_training: false,
    };
    expect(RecordCataloguePermission.safeParse(perm).success).toBe(true);
    expect(RecordCataloguePermission.safeParse({ ...perm, expires_on: '2026-10-01' }).success).toBe(
      false,
    );
    const v = {
      code: 'q',
      label: 'Queen',
      width_mm: 1600,
      depth_mm: 2000,
      height_mm: 900,
      front_access: 'none',
      size_provenance: 'manufacturer_confirmed',
    };
    expect(CatalogueVariantInput.safeParse(v).success).toBe(false);
    expect(CatalogueVariantInput.safeParse({ ...v, size_evidence_ref: 'spec 1' }).success).toBe(
      true,
    );
    expect(
      CatalogueVariantInput.safeParse({ ...v, size_evidence_ref: 'x', gtin: '123' }).success,
    ).toBe(false);
    expect(ERROR_STATUS.CATALOGUE_PERMISSION_MISSING).toBe(409);
  });

  it('import request and error codes', () => {
    expect(
      CatalogueImportRequest.safeParse({ kind: 'products', csv: 'a', dry_run: true }).success,
    ).toBe(true);
    expect(ERROR_STATUS.CATALOGUE_IMPORT_INVALID).toBe(422);
    expect(ERROR_STATUS.FINISH_MAP_LICENCE_REFUSED).toBe(409);
  });

  it('finish bounds and colour spaces (DS-033)', () => {
    const f = {
      slug: 'oak-natural',
      label: 'Oak',
      family: 'wood',
      tone: 'medium',
      swatch_hex: '#C9A777',
      surfaces: ['floor'],
      tile_width_mm: null,
      tile_height_mm: null,
      roughness: 0.5,
      metalness: 0,
      sheen: 'matt',
      finish_note: null,
      verification: 'demo_template',
      textured: false,
      attribution: null,
    };
    expect(CatalogueFinish.safeParse(f).success).toBe(true);
    expect(CatalogueFinish.safeParse({ ...f, roughness: 1.2 }).success).toBe(false);
    expect(CatalogueFinish.safeParse({ ...f, tile_width_mm: 600 }).success).toBe(false);
    expect(CatalogueFinish.safeParse({ ...f, surfaces: [] }).success).toBe(false);
    expect(CatalogueFinish.safeParse({ ...f, licence_id: id }).success).toBe(false);
    expect(colourSpaceFor('base_colour')).toBe('srgb');
    expect(colourSpaceFor('normal')).toBe('linear');
    expect(
      CreateCatalogueFinish.safeParse({
        slug: 'tile-x',
        label: 'Tile',
        family: 'tile',
        tone: 'light',
        swatch_hex: '#EEEEEE',
        surfaces: ['floor'],
        tile_width_mm: 600,
      }).success,
    ).toBe(false);
  });
});

describe('furniture by words takes a catalogue id (DS-035, BF-092)', () => {
  const room = { name: 'Bedroom' };
  it('old generic calls still parse', () => {
    const call = { name: 'place_furniture', args: { item: 'bed_double', room } };
    expect(PlanToolCall.parse(call)).toEqual(call);
  });
  it('a catalogue id parses; a size or a bad id does not', () => {
    const ok = { name: 'place_furniture', args: { item: { catalogue_id: id }, room } };
    expect(PlanToolCall.safeParse(ok).success).toBe(true);
    expect(
      PlanToolCall.safeParse({
        name: 'place_furniture',
        args: { item: { catalogue_id: id, width_mm: 900 }, room },
      }).success,
    ).toBe(false);
    expect(
      PlanToolCall.safeParse({
        name: 'place_furniture',
        args: { item: { catalogue_id: 'bed' }, room },
      }).success,
    ).toBe(false);
  });
  it('furnish_room takes the real-products choice', () => {
    expect(
      PlanToolCall.safeParse({
        name: 'furnish_room',
        args: { room, style: 'standard', products: 'real' },
      }).success,
    ).toBe(true);
    expect(
      PlanToolCall.safeParse({ name: 'furnish_room', args: { room, style: 'standard' } }).success,
    ).toBe(true);
  });
  it('a furniture item may be the person own item', () => {
    const f = {
      id: 'f1',
      level_id: 'l1',
      item: { kind: 'own', ref: 'own', variant_ref: null, label: 'My old sofa' },
      category: 'sofa',
      x_mm: 0,
      y_mm: 0,
      rotation_deg: 0,
      size: { width_mm: 1_800, depth_mm: 850, height_mm: 800, source: 'user', note: null },
      elevation_mm: 0,
      front_access: 'seat',
      floor_layer: false,
      layer_id: null,
      locked: false,
    };
    expect(PlanFurniture.safeParse(f).success).toBe(true);
  });
});

describe('catalogue ingestion contracts (EC-005, D-EC-05)', () => {
  it('keeps the fetch address to a public https host with a path ending in "/"', () => {
    for (const ok of ['https://feeds.example.in/', 'https://feeds.example.in/tatva/'])
      expect(CatalogueFetchBaseUrl.safeParse(ok).success).toBe(true);
    for (const bad of [
      'http://feeds.example.in/',
      'https://feeds.example.in',
      'https://192.168.1.4/',
      'https://localhost/',
      'https://intranet.corp/',
      'https://www.pinterest.com/',
      'https://user@feeds.example.in/',
    ])
      expect(CatalogueFetchBaseUrl.safeParse(bad).success, bad).toBe(false);
  });

  it('defaults the server-fetch use to off on a new permission record', () => {
    const p = RecordCataloguePermission.parse({
      granted_by_name: 'TEST owner',
      granted_on: '2026-11-01',
      evidence_ref: 'TEST letter',
      allow_display: true,
      allow_download: false,
      allow_transform: false,
      allow_commercial: true,
      allow_ai_training: false,
    });
    expect(p.allow_server_fetch).toBe(false);
  });

  it('writes unless dry_run is set, takes only known fields in a mapping and an https feed', () => {
    const s = StartCatalogueSheetIngest.parse({
      source_id: '00000000-0000-4000-8000-000000000001',
      file_name: 'sheet.csv',
      content_base64: 'QnJhbmQ=',
      mapping: { brand: 'Brand' },
    });
    expect(s.dry_run).toBe(false);
    expect(
      StartCatalogueSheetIngest.safeParse({ ...s, mapping: { colour: 'Colour' } }).success,
    ).toBe(false);
    expect(
      StartCatalogueFeedIngest.safeParse({
        source_id: s.source_id,
        feed_url: 'http://feeds.example.in/a.csv',
      }).success,
    ).toBe(false);
  });

  it('never counts a supplier-stated size as Verified', () => {
    expect(
      catalogueDataState({
        status: 'active',
        review_state: 'approved',
        variants: [{ size_provenance: 'supplier_stated' }],
      }),
    ).toBe('indicative');
  });
});
