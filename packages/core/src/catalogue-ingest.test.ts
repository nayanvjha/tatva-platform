import { describe, expect, it } from 'vitest';
import {
  guessCategory,
  headerUnit,
  matchCategory,
  missingIngestFields,
  normaliseIngestRow,
  parseDimensions,
  parseLength,
  parsePricePaise,
  parseSheetDate,
  slugify,
  suggestIngestMapping,
  validGtin,
} from './catalogue-ingest';

const CATS = ['bed', 'wardrobe', 'sofa', 'chair', 'dining_chair', 'coffee_table', 'desk', 'other'];
const ctx = {
  categories: CATS,
  cities: new Set(['bengaluru', 'patna']),
  today: '2026-11-21',
};

describe('field mapping (EC-005)', () => {
  it('suggests a mapping from common column names, units in brackets ignored', () => {
    const m = suggestIngestMapping([
      'Brand',
      'Product Name',
      'Category',
      'SKU',
      'Width (cm)',
      'Depth (cm)',
      'Height (cm)',
      'MRP',
      'Image URLs',
      'Something else',
    ]);
    expect(m).toEqual({
      brand: 'Brand',
      product_name: 'Product Name',
      category: 'Category',
      maker_sku: 'SKU',
      width: 'Width (cm)',
      depth: 'Depth (cm)',
      height: 'Height (cm)',
      price: 'MRP',
      image_urls: 'Image URLs',
    });
    expect(missingIngestFields(m)).toEqual([]);
    expect(missingIngestFields({ brand: 'B' })).toEqual(['product_name', 'dimensions']);
  });

  it('reads a unit from a header', () => {
    expect(headerUnit('Width (cm)')).toBe('cm');
    expect(headerUnit('Height in inches')).toBe('in');
    expect(headerUnit('Width')).toBeNull();
  });

  it('makes slugs', () => {
    expect(slugify('Sheesham Wood Queen Bed!')).toBe('sheesham-wood-queen-bed');
    expect(slugify('é')).toBe('');
  });
});

describe('sizes', () => {
  it('reads labelled and unlabelled sizes with units', () => {
    expect(parseDimensions('W 180 x D 90 x H 75 cm')).toMatchObject({
      width_mm: 1800,
      depth_mm: 900,
      height_mm: 750,
      labelled: true,
      unit_assumed: false,
    });
    expect(parseDimensions('W180xD90xH75 cm')).toMatchObject({ width_mm: 1800, labelled: true });
    expect(parseDimensions('L 72 x B 36 x H 30 in')).toMatchObject({
      width_mm: 1829,
      depth_mm: 914,
      height_mm: 762,
    });
    expect(parseDimensions('180(W) x 90(D) x 75(H) cm')).toMatchObject({ width_mm: 1800 });
    expect(parseDimensions('180 × 90 × 75 cm')).toMatchObject({ width_mm: 1800, labelled: false });
    expect(parseDimensions('1800 x 900 x 750')).toMatchObject({
      width_mm: 1800,
      unit_assumed: true,
    });
    expect(parseDimensions('180 x 90 x 75', 'cm')).toMatchObject({
      width_mm: 1800,
      unit_assumed: false,
    });
  });

  it('refuses small numbers without a unit, and shapes it cannot read', () => {
    expect(parseDimensions('180 x 90 x 75')).toBeNull();
    expect(parseDimensions('180 x 90')).toBeNull();
    expect(parseDimensions('big')).toBeNull();
    expect(parseLength('90')).toBeNull();
    expect(parseLength('90 cm')).toEqual({ mm: 900, unit_assumed: false });
    expect(parseLength('900')).toEqual({ mm: 900, unit_assumed: true });
  });
});

describe('prices, dates, categories and barcodes', () => {
  it('reads rupee prices as paise and refuses other currencies', () => {
    expect(parsePricePaise('₹12,499')).toEqual({ paise: 1_249_900 });
    expect(parsePricePaise('Rs. 12,499.50')).toEqual({ paise: 1_249_950 });
    expect(parsePricePaise('12499/-')).toEqual({ paise: 1_249_900 });
    expect(parsePricePaise('1.25 lakh')).toEqual({ paise: 12_500_000 });
    expect(parsePricePaise('$120')).toEqual({ error: 'currency' });
    expect(parsePricePaise('call us')).toEqual({ error: 'unreadable' });
  });

  it('reads dates day first and Excel day numbers', () => {
    expect(parseSheetDate('2026-11-01')).toBe('2026-11-01');
    expect(parseSheetDate('01/11/2026')).toBe('2026-11-01');
    expect(parseSheetDate('46327')).toBe('2026-11-01');
    expect(parseSheetDate('31/02/2026')).toBeNull();
  });

  it('matches and guesses categories, longest phrase first', () => {
    expect(matchCategory('Sofa', CATS)).toBe('sofa');
    expect(matchCategory('coffee_table', CATS)).toBe('coffee_table');
    expect(matchCategory('Almirah', CATS)).toBe('wardrobe');
    expect(guessCategory('Teak dining chair, set of 2', CATS)).toBe('dining_chair');
    expect(guessCategory('Lamp', CATS)).toBeNull();
  });

  it('checks the GTIN check digit', () => {
    expect(validGtin('4006381333931')).toBe(true);
    expect(validGtin('4006381333932')).toBe(false);
    expect(validGtin('12345')).toBe(false);
  });
});

describe('one row', () => {
  const columns = {
    brand: 'Brand',
    product_name: 'Name',
    category: 'Category',
    dimensions: 'Size',
    price: 'Price',
    image_urls: 'Images',
  };

  it('turns a clean row into values with provenance', () => {
    const { values, messages } = normaliseIngestRow(
      {
        brand: 'Fixture Woods',
        product_name: 'Fixture Queen Bed',
        category: 'Bed',
        dimensions: 'W 165 x D 210 x H 90 cm',
        price: '₹45,000',
        image_urls: 'https://cdn.fixture.example/a.jpg http://cdn.fixture.example/b.jpg',
      },
      columns,
      { ...ctx, price_city: 'patna', price_observed_on: '2026-11-01' },
    );
    expect(values).toMatchObject({
      brand_slug: 'fixture-woods',
      product_slug: 'fixture-queen-bed',
      category: 'bed',
      width_mm: 1650,
      depth_mm: 2100,
      height_mm: 900,
      variant_code: '1650x2100x900',
      price: { paise: 4_500_000, city: 'patna', observed_on: '2026-11-01', type: 'list' },
      image_urls: ['https://cdn.fixture.example/a.jpg'],
    });
    expect(values!.how).toMatchObject({
      brand: 'as_written',
      category: 'parsed',
      width_mm: 'parsed',
    });
    expect(values!.origin.width_mm).toEqual({ column: 'Size', raw: 'W 165 x D 210 x H 90 cm' });
    expect(messages.map((m) => m.code).sort()).toEqual(['IMAGE_URL_INVALID', 'PRICE_TYPE_DEFAULT']);
    expect(messages.every((m) => m.severity === 'warning')).toBe(true);
  });

  it('guesses a category from the name as a warning, and refuses formulas and bad sizes', () => {
    const guessed = normaliseIngestRow(
      {
        brand: 'Fixture Co',
        product_name: 'Fixture three seater sofa',
        dimensions: '2100 x 900 x 800',
      },
      columns,
      ctx,
    );
    expect(guessed.values?.category).toBe('sofa');
    expect(guessed.values?.how.category).toBe('guessed');
    expect(guessed.messages.map((m) => m.code).sort()).toEqual([
      'CATEGORY_GUESSED',
      'SIZE_ORDER_ASSUMED',
      'UNIT_ASSUMED',
    ]);
    const bad = normaliseIngestRow(
      { brand: '=HYPERLINK("x")', product_name: 'Lamp', dimensions: '50 x 5 x 5 m' },
      columns,
      ctx,
    );
    expect(bad.values).toBeNull();
    expect(
      bad.messages
        .filter((m) => m.severity === 'error')
        .map((m) => m.code)
        .sort(),
    ).toEqual(['FORMULA', 'SIZE_RANGE', 'UNKNOWN_CATEGORY']);
  });

  it('leaves out a price without its city or date, or in the future, or another currency', () => {
    const row = (price: string, extra = {}) =>
      normaliseIngestRow(
        {
          brand: 'Fixture Co',
          product_name: 'Fixture desk',
          dimensions: '120 x 60 x 75 cm',
          price,
          ...extra,
        },
        columns,
        ctx,
      );
    expect(row('₹9,000').values?.price).toBeNull();
    expect(row('₹9,000').messages.map((m) => m.code)).toContain('PRICE_SOURCE_MISSING');
    expect(
      row('₹9,000', { price_city: 'Patna', price_date: '2027-01-01' }).messages.map((m) => m.code),
    ).toContain('PRICE_FUTURE_DATE');
    expect(row('$90').messages.map((m) => m.code)).toContain('PRICE_CURRENCY');
    expect(
      row('₹9,000', { price_city: 'Mumbai', price_date: '2026-11-01' }).messages.map((m) => m.code),
    ).toContain('PRICE_UNKNOWN_CITY');
  });

  it('needs the brand, the name and a size, and a valid barcode', () => {
    const { values, messages } = normaliseIngestRow({ gtin: '123' }, columns, ctx);
    expect(values).toBeNull();
    expect(messages.map((m) => m.code)).toEqual(
      expect.arrayContaining(['REQUIRED', 'SIZE_MISSING', 'GTIN_INVALID']),
    );
  });
});
