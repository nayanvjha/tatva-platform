// Tests for scripts/content/licence-dry-run.mjs (MB-6-T14). Recorded fixtures and a mocked
// fetch; no network. The key property: only search URLs are requested, never an image URL.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CSV_HEADER,
  isProduction,
  LICENCES,
  missingRights,
  rightsFor,
  run,
  searchUrl,
  toCsv,
  validateLicence,
} from './licence-dry-run.mjs';

const PIXABAY = {
  total: 2,
  totalHits: 2,
  hits: [
    {
      id: 101,
      pageURL: 'https://pixabay.com/photos/living-room-101/',
      previewURL: 'https://cdn.pixabay.com/photo/101_150.jpg',
      webformatURL: 'https://pixabay.com/get/101_640.jpg',
      largeImageURL: 'https://pixabay.com/get/101_1280.jpg',
      user: 'Asha',
      user_id: 7,
    },
    {
      id: 102,
      pageURL: 'https://pixabay.com/photos/kitchen-102/',
      previewURL: 'https://cdn.pixabay.com/photo/102_150.jpg',
      webformatURL: 'https://pixabay.com/get/102_640.jpg',
      largeImageURL: 'https://pixabay.com/get/102_1280.jpg',
      user: '',
      user_id: 0,
    },
  ],
};

const OPENVERSE = {
  result_count: 4,
  results: [
    {
      id: 'ov-1',
      foreign_landing_url: 'https://www.flickr.com/photos/a/1',
      url: 'https://live.staticflickr.com/1.jpg',
      thumbnail: 'https://api.openverse.org/v1/images/ov-1/thumb/',
      creator: 'Ravi',
      creator_url: 'https://www.flickr.com/people/a',
      license: 'by',
      license_version: '4.0',
      attribution: '"Room" by Ravi is licensed under CC BY 4.0.',
    },
    {
      id: 'ov-2',
      foreign_landing_url: 'https://commons.wikimedia.org/wiki/File:2.jpg',
      url: 'https://upload.wikimedia.org/2.jpg',
      thumbnail: 'https://api.openverse.org/v1/images/ov-2/thumb/',
      creator: 'Meera',
      license: 'by-nc',
      license_version: '4.0',
      attribution: 'x',
    },
    {
      id: 'ov-3',
      foreign_landing_url: 'https://www.flickr.com/photos/b/3',
      url: 'https://live.staticflickr.com/3.jpg',
      thumbnail: 'https://api.openverse.org/v1/images/ov-3/thumb/',
      creator: 'Kabir',
      license: 'by',
      license_version: '2.0',
      attribution: 'y',
    },
    {
      id: 'ov-4',
      foreign_landing_url: 'https://www.flickr.com/photos/c/4',
      url: 'https://live.staticflickr.com/4.jpg',
      thumbnail: 'https://api.openverse.org/v1/images/ov-4/thumb/',
      creator: '',
      license: 'cc0',
      license_version: '1.0',
      attribution: '',
    },
  ],
};

/** A fetch that answers search URLs from fixtures and records every URL it was asked for. */
function mockFetch(body) {
  const calls = [];
  const fn = async (url) => {
    calls.push(String(url));
    return {
      ok: true,
      status: 200,
      json: async () => (calls.length === 1 ? body : { hits: [], results: [] }),
    };
  };
  return { fn, calls };
}

const imageUrls = (items) =>
  items
    .flatMap((i) => [i.previewURL, i.webformatURL, i.largeImageURL, i.url, i.thumbnail])
    .filter(Boolean);

const clock = () => {
  let t = Date.parse('2026-10-26T06:00:00.000Z');
  return { now: () => new Date(t), sleep: async (ms) => void (t += ms) };
};

describe('licence validator', () => {
  it('Pixabay maps to the Pixabay licence', () => {
    assert.deepEqual(validateLicence('pixabay', {}), { ok: true, licence_id: 'pixabay' });
  });
  it('Openverse: CC BY 4.0, CC0 and PDM pass; NC, ND and versions off the list fail', () => {
    assert.equal(
      validateLicence('openverse', { license: 'by', license_version: '4.0' }).licence_id,
      'cc-by-4.0',
    );
    assert.equal(
      validateLicence('openverse', { license: 'by-sa', license_version: '4.0' }).licence_id,
      'cc-by-sa-4.0',
    );
    assert.equal(
      validateLicence('openverse', { license: 'cc0', license_version: '1.0' }).licence_id,
      'cc0',
    );
    assert.equal(
      validateLicence('openverse', { license: 'pdm', license_version: '1.0' }).licence_id,
      'pdm',
    );
    assert.equal(
      validateLicence('openverse', { license: 'by-nc', license_version: '4.0' }).reason,
      'licence_not_commercial',
    );
    assert.equal(
      validateLicence('openverse', { license: 'by-nd', license_version: '4.0' }).reason,
      'licence_not_commercial',
    );
    assert.equal(
      validateLicence('openverse', { license: 'by', license_version: '2.0' }).reason,
      'licence_not_in_list',
    );
    assert.equal(validateLicence('openverse', {}).reason, 'licence_missing');
  });
  it('every licence it can return is on the controlled list', () => {
    for (const item of OPENVERSE.results) {
      const r = validateLicence('openverse', item);
      if (r.ok) assert.ok(LICENCES.includes(r.licence_id));
    }
  });
  it('rights completeness names what is missing', () => {
    const r = rightsFor('pixabay', PIXABAY.hits[1], 'pixabay');
    assert.deepEqual(missingRights(r), ['author']);
    assert.deepEqual(missingRights(rightsFor('openverse', OPENVERSE.results[0], 'cc-by-4.0')), []);
  });
});

describe('dry run', () => {
  it('never requests an image URL: Pixabay', async () => {
    const { fn, calls } = mockFetch(PIXABAY);
    const c = clock();
    const r = await run({
      source: 'pixabay',
      queries: ['living room'],
      cap: 5,
      env: { PIXABAY_API_KEY: 'k' },
      fetch: fn,
      ...c,
    });
    assert.ok(calls.length >= 1);
    for (const url of calls) assert.ok(url.startsWith('https://pixabay.com/api/?'), url);
    for (const img of imageUrls(PIXABAY.hits)) assert.ok(!calls.includes(img), img);
    assert.equal(r.summary.items, 2);
    assert.equal(r.summary.pass, 1);
    assert.equal(r.rows[1].reason, 'missing:author');
    assert.equal(r.summary.image_fetches, 0);
  });

  it('never requests an image URL: Openverse, and only commercial licences pass', async () => {
    const { fn, calls } = mockFetch(OPENVERSE);
    const c = clock();
    const r = await run({
      source: 'openverse',
      queries: ['kitchen'],
      cap: 10,
      env: { OPENVERSE_TOKEN: 't' },
      fetch: fn,
      ...c,
    });
    for (const url of calls) {
      assert.ok(url.startsWith('https://api.openverse.org/v1/images/?'), url);
      assert.ok(url.includes('license_type=commercial'), url);
    }
    for (const img of imageUrls(OPENVERSE.results)) assert.ok(!calls.includes(img), img);
    assert.deepEqual(
      r.rows.map((x) => [x.source_id, x.result, x.reason]),
      [
        ['ov-1', 'pass', ''],
        ['ov-2', 'fail', 'licence_not_commercial'],
        ['ov-3', 'fail', 'licence_not_in_list'],
        ['ov-4', 'fail', 'missing:author|attribution_text'],
      ],
    );
  });

  it('respects the rate limit between requests', async () => {
    const waits = [];
    let t = Date.parse('2026-10-26T06:00:00.000Z');
    const fn = async () => ({ ok: true, status: 200, json: async () => PIXABAY });
    await run({
      source: 'pixabay',
      queries: ['a', 'b'],
      cap: 4,
      env: { PIXABAY_API_KEY: 'k' },
      fetch: fn,
      now: () => new Date(t),
      sleep: async (ms) => {
        waits.push(ms);
        t += ms;
      },
    });
    assert.ok(waits.length >= 1);
    for (const w of waits) assert.ok(w <= 600 && w > 0);
  });

  it('skips without a key and requests nothing', async () => {
    const { fn, calls } = mockFetch(PIXABAY);
    const r = await run({ source: 'pixabay', queries: ['x'], cap: 5, env: {}, fetch: fn });
    assert.match(r.skipped, /PIXABAY_API_KEY/);
    assert.equal(calls.length, 0);
  });

  it('refuses production', async () => {
    assert.equal(isProduction({ APP_ENV: 'production' }), true);
    assert.equal(isProduction({ RAILWAY_ENVIRONMENT_NAME: 'production' }), true);
    assert.equal(isProduction({ APP_ENV: 'staging' }), false);
    await assert.rejects(
      run({
        source: 'pixabay',
        queries: ['x'],
        cap: 1,
        env: { APP_ENV: 'production', PIXABAY_API_KEY: 'k' },
      }),
      /production/,
    );
  });

  it('the search URL carries the key only for Pixabay; CSV quotes commas', () => {
    assert.match(searchUrl('pixabay', 'indian home', 1, 20, 'k'), /key=k/);
    assert.doesNotMatch(searchUrl('openverse', 'room', 1, 20, 't'), /key=/);
    const csv = toCsv([
      { source: 'openverse', source_id: '1', attribution: '"A", by B', result: 'pass' },
    ]);
    assert.equal(csv.split('\n')[0], CSV_HEADER.join(','));
    assert.ok(csv.includes('"""A"", by B"'));
  });
});
