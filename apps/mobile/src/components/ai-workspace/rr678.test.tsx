import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  ConceptDesignReport,
  ConceptSimilarProducts,
  VASTU_INTERPRETATIONS_NOTE,
  type RedesignVersionList,
} from '@tatva/contracts';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  WS_PROJECT,
  wsConcept,
  wsEdit,
  wsId,
  wsRun,
  wsVersion,
} from '@/lib/testing/workspace-fixtures';
import type { WsResult } from '@/lib/workspace';
import { VastuSection } from './DesignMemory';
import { DesignDetailsSheet, SimilarProducts } from './DesignDetails';
import { VersionHistory, VersionList } from './VersionList';
import { highestVersionNumber } from './chat-model';
import { WS, t } from './workspace-copy';
import { generateRequest, versionOrdinal, versionTitle } from './workspace-model';

// RR-6, RR-7 and RR-8 on the phone. Every product, version and line here is a TEST FIXTURE.

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (node: ReactNode) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>);
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
};

// ---- RR-6 versions -------------------------------------------------------------------------------

const PHOTO = wsVersion(1, { kind: 'original', made_with_ai: false, run_id: null });
const A = wsVersion(2);
const B = wsVersion(3);
const EDIT = wsVersion(4, { kind: 'ai_edit', source_version_id: A.id });
const COPY = wsVersion(5, { kind: 'copy', source_version_id: A.id });
const NAMED = wsVersion(6, { label: 'Sage walls' });
const VERSIONS = [PHOTO, A, B, EDIT, COPY, NAMED];
const RUNS = [
  wsRun({
    status: 'done',
    stage: 'done',
    concepts: [
      wsConcept(1, true, { version_id: A.id, concept_label: 'Modern luxury' }),
      wsConcept(2, false, { version_id: B.id, style_slug: 'japandi' }),
    ],
  }),
];
const EDITS = [wsEdit({ result_version_id: EDIT.id, instruction: 'make the sofa deep olive' })];
const ctx = {
  versions: VERSIONS,
  runs: RUNS,
  edits: EDITS,
  styleName: (slug: string) => (slug === 'japandi' ? 'Japandi' : null),
};
const nameOf = (v: (typeof VERSIONS)[number]) => versionTitle(v, ctx);

describe('RR-6 version names', () => {
  it('reads Original room, then Version 1, 2 ... with the concept label, style, edit or copy', () => {
    expect(nameOf(PHOTO)).toBe('Original room');
    expect(nameOf(A)).toBe('Version 1: Modern luxury');
    expect(nameOf(B)).toBe('Version 2: Japandi');
    expect(nameOf(EDIT)).toBe('Version 3: edit, make the sofa deep olive');
    expect(nameOf(COPY)).toBe('Version 4: copy of Version 1');
    // The member's own name always wins.
    expect(nameOf(NAMED)).toBe('Sage walls');
    expect(versionOrdinal(PHOTO, VERSIONS)).toBeNull();
    expect(versionOrdinal(NAMED, VERSIONS)).toBe(5);
    // Without context the number alone.
    expect(versionTitle(B, { versions: VERSIONS })).toBe('Version 2');
    // The chat's "Making version N" counts designs, not the photo.
    expect(highestVersionNumber({ versions: VERSIONS })).toBe(5);
  });

  it('marks the version on the canvas Selected and the one in use In use', () => {
    wrap(
      <VersionList
        versions={VERSIONS}
        runs={RUNS}
        currentId={A.id}
        selectedId={B.id}
        onView={() => {}}
        nameOf={nameOf}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Version 1: Modern luxury, Kept, In use' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Version 2: Japandi, Not kept, Selected' }),
    ).toBeTruthy();
    expect(screen.getByTestId(`ws-version-selected-${B.id}`)).toBeTruthy();
    expect(screen.getByText('Selected: Version 2: Japandi')).toBeTruthy();
  });

  it('"Use this version" restores the selected one in one tap and never twice', async () => {
    let resolve: (r: WsResult<RedesignVersionList>) => void = () => {};
    const run = jest.fn(
      () =>
        new Promise<WsResult<RedesignVersionList>>((r) => {
          resolve = r;
        }),
    );
    wrap(
      <VersionList
        versions={VERSIONS}
        currentId={A.id}
        selectedId={B.id}
        onView={() => {}}
        nameOf={nameOf}
        use={{ disabled: false, run }}
      />,
    );
    fireEvent.press(screen.getByTestId('ws-version-use'));
    fireEvent.press(screen.getByTestId('ws-version-use'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(B.id);
    await act(async () => {
      await Promise.resolve();
      resolve({
        ok: true,
        data: {
          project_id: WS_PROJECT,
          project_title: 'Room',
          current_version_id: B.id,
          items: VERSIONS,
        },
      });
    });
    expect(screen.getByText(WS['ws.versions.use_done'])).toBeTruthy();
  });

  it('shows no "Use this version" for the one in use, nor while read only', () => {
    const run = jest.fn();
    const { rerender } = wrap(
      <VersionList
        versions={VERSIONS}
        currentId={B.id}
        selectedId={B.id}
        onView={() => {}}
        nameOf={nameOf}
        use={{ disabled: false, run }}
      />,
    );
    expect(screen.queryByTestId('ws-version-use')).toBeNull();
    expect(screen.getByText('Selected: Version 2: Japandi, In use')).toBeTruthy();
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <VersionList
          versions={VERSIONS}
          currentId={A.id}
          selectedId={B.id}
          onView={() => {}}
          nameOf={nameOf}
          use={{ disabled: true, run }}
        />
      </SafeAreaProvider>,
    );
    fireEvent.press(screen.getByTestId('ws-version-use'));
    expect(run).not.toHaveBeenCalled();
  });

  it('the full history uses the same names and the same "Use this version" words', () => {
    const ok = () => Promise.resolve({ ok: false as const, code: 'X', details: {}, aborted: true });
    wrap(
      <VersionHistory
        versions={VERSIONS}
        currentId={A.id}
        selectedId={B.id}
        readOnly={false}
        onView={() => {}}
        restore={ok as never}
        branch={ok as never}
        rename={ok as never}
        nameOf={nameOf}
      />,
    );
    expect(screen.getByText('Original room')).toBeTruthy();
    expect(screen.getByText('Version 2: Japandi')).toBeTruthy();
    expect(screen.getByLabelText(`${WS['ws.versions.use_this']}: Version 2: Japandi`)).toBeTruthy();
  });
});

// ---- RR-7 similar products ---------------------------------------------------------------------

const CARD = {
  id: wsId(501),
  name: 'TEST Cane bed',
  brand: 'TEST Maker',
  brand_slug: 'test-maker',
  category: 'bed',
  styles: ['japandi'],
  materials: ['cane_rattan'],
  colours: [],
  cover: null,
  data_state: 'verified',
  size: {
    min_width_mm: 1600,
    max_width_mm: 1600,
    min_depth_mm: 2000,
    max_depth_mm: 2000,
    min_height_mm: 400,
    max_height_mm: 400,
  },
  size_count: 1,
};
const similarOf = (n: number) =>
  ConceptSimilarProducts.safeParse({
    output_id: wsId(41),
    products: Array.from({ length: n }, () => ({
      label: 'similar',
      category: 'bed',
      category_label: 'Beds',
      reasons: ['style', 'material'],
      product: CARD,
    })),
    price_display: 'not_shown',
  });

describe('RR-7 Similar products', () => {
  it('shows nothing at all when there are none', () => {
    wrap(<SimilarProducts products={[]} />);
    expect(screen.queryByTestId('ws-details-similar')).toBeNull();
    expect(screen.queryByText(WS['ws.details.similar_title'])).toBeNull();
  });

  it('labels each "Similar product" with name, brand and why; no price; a tap opens it', () => {
    const parsed = similarOf(1);
    if (!parsed.success) {
      // The fixture must match the contract (size shape); fail loudly if it drifts.
      throw new Error(JSON.stringify(parsed.error.issues));
    }
    const open = jest.fn();
    wrap(<SimilarProducts products={parsed.data.products} onOpen={open} />);
    expect(screen.getByText(WS['ws.details.similar_title'])).toBeTruthy();
    expect(screen.getByText(WS['ws.details.similar_label'])).toBeTruthy();
    expect(screen.getByText('TEST Cane bed')).toBeTruthy();
    expect(screen.getByText('by TEST Maker')).toBeTruthy();
    expect(screen.getByText('Same style, Same material')).toBeTruthy();
    expect(screen.queryByText(/price|₹|buy|cart|this exact item/i)).toBeNull();
    fireEvent.press(screen.getByTestId(`ws-details-similar-${CARD.id}`));
    expect(open).toHaveBeenCalledWith(CARD.id);
  });

  it('the sheet leaves the section out when the products route fails', async () => {
    const report = ConceptDesignReport.parse({
      output_id: wsId(41),
      concept_label: 'Calm oak',
      style_slug: null,
      style_name: null,
      preservation: 'strict',
      summary: 'Calm oak.',
      palette: [],
      materials: [],
      lighting: { ambient: [], task: [], accent: [] },
      kept: [],
      changes: [],
      notes: [],
    });
    wrap(
      <DesignDetailsSheet
        visible
        onClose={() => {}}
        load={() => Promise.resolve({ ok: true, data: report })}
        loadProducts={() =>
          Promise.resolve({ ok: false, code: 'NETWORK', details: {}, aborted: false } as never)
        }
      />,
    );
    await flush();
    expect(screen.getByTestId('ws-details-summary')).toBeTruthy();
    expect(screen.queryByTestId('ws-details-similar')).toBeNull();
  });

  it('copy says similar, never this exact item, and has no em dash', () => {
    const words = Object.entries(WS)
      .filter(
        ([k]) =>
          k.startsWith('ws.details.similar') ||
          k.startsWith('ws.versions.') ||
          k.startsWith('ws.budget.') ||
          k.startsWith('ws.vastu.'),
      )
      .map(([, v]) => v);
    for (const w of words) {
      expect(w).not.toMatch(/—/);
      expect(w).not.toMatch(/₹|rupee|price|buy|cart/i);
    }
    expect(t('ws.details.similar_hint')).toContain('does not show these exact items');
  });
});

// ---- RR-8 budget band and wall direction -------------------------------------------------------

describe('RR-8 budget band on the generate request', () => {
  it('sends no key until the member picks one, then the band or null', () => {
    const base = { cap: 3, seedSupported: false, regenerate: false };
    expect(generateRequest({ prompt: 'Calm' }, base)).toEqual({
      settings: { prompt: 'Calm', concepts: 3 },
      concepts: 3,
      regenerate: false,
    });
    expect(generateRequest({}, { ...base, budgetBand: 'mid' }).budget_band).toBe('mid');
    const cleared = generateRequest({}, { ...base, budgetBand: null });
    expect('budget_band' in cleared && cleared.budget_band === null).toBe(true);
  });
});

describe('RR-8 Vastu: which way does this wall face', () => {
  const payload = { lines: ['Commonly cited in Vastu: payload line.'], footer: 'Footer.' };

  it('asks the question with eight directions and Not sure, and saves the choice', () => {
    const onChange = jest.fn();
    wrap(
      <VastuSection
        on
        onToggle={() => {}}
        vastu={payload}
        disabled={false}
        facing={{ facing: null, guidance: null, onChange, saving: false, failed: false }}
      />,
    );
    expect(screen.getByText(WS['ws.vastu.facing_q'])).toBeTruthy();
    for (const d of ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW', 'Not sure'])
      expect(screen.getByText(d)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('North-east'));
    expect(onChange).toHaveBeenCalledWith('ne');
    // Before the route answers, the payload's lines show, with the note.
    expect(screen.getByText('Commonly cited in Vastu: payload line.')).toBeTruthy();
    expect(screen.getByTestId('ws-vastu-note').props.children).toBe(VASTU_INTERPRETATIONS_NOTE);
  });

  it('shows the lines for the wall the member named', () => {
    wrap(
      <VastuSection
        on
        onToggle={() => {}}
        vastu={payload}
        disabled={false}
        facing={{
          facing: 'n',
          guidance: {
            facing: 'n',
            lines: ['Commonly cited in Vastu: wall line. This wall faces north.'],
            note: VASTU_INTERPRETATIONS_NOTE,
            footer: 'Shared footer.',
          },
          onChange: () => {},
          saving: false,
          failed: true,
        }}
      />,
    );
    expect(
      screen.getByText('Commonly cited in Vastu: wall line. This wall faces north.'),
    ).toBeTruthy();
    expect(screen.queryByText('Commonly cited in Vastu: payload line.')).toBeNull();
    expect(screen.getByText('Shared footer.')).toBeTruthy();
    expect(screen.getByTestId('ws-vastu-facing-failed')).toBeTruthy();
  });

  it("older callers without the question keep today's panel", () => {
    wrap(<VastuSection on onToggle={() => {}} vastu={payload} disabled={false} />);
    expect(screen.queryByText(WS['ws.vastu.facing_q'])).toBeNull();
    expect(screen.queryByTestId('ws-vastu-note')).toBeNull();
    expect(screen.getByText('Footer.')).toBeTruthy();
  });
});
