import { MATERIAL_CARDS, materialNote } from '@tatva/core';
import type { BoardItem } from '@tatva/contracts';
import { ConceptDesignReport } from '@tatva/contracts';
import { render, screen } from '@testing-library/react-native';
import { existsSync, statSync } from 'fs';
import { join } from 'path';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DesignDetailsBody } from '../ai-workspace/DesignDetails';
import { BoardItemTile } from '../boards/BoardItemTile';
import { MATERIAL_SAMPLE_LABEL, materialSampleA11y } from './MaterialSample';
import { MATERIAL_SAMPLES, materialSampleFor, materialSampleForNote } from './material-samples';

// T2 materials (D-T2-06). Reports, notes and ids here are TEST FIXTURES, not AI output.

const ASSETS = join(__dirname, '../../../assets/materials');

describe('the shared material library', () => {
  it('has one bundled picture per material card except the three the model declined', () => {
    const missing = ['glass', 'iron', 'wool'];
    expect(Object.keys(MATERIAL_CARDS)).toHaveLength(28);
    const slugs = Object.keys(MATERIAL_CARDS).filter((x) => !missing.includes(x));
    expect(Object.keys(MATERIAL_SAMPLES).sort()).toEqual([...slugs].sort());
    for (const x of missing) expect(existsSync(join(ASSETS, `${x}.jpg`))).toBe(false);
    let total = 0;
    for (const slug of slugs) {
      const file = join(ASSETS, `${slug}.jpg`);
      expect(existsSync(file)).toBe(true);
      const bytes = statSync(file).size;
      expect(bytes).toBeLessThan(120_000);
      total += bytes;
    }
    expect(total).toBeLessThan(2_000_000);
  });

  it('matches a report line by card name or slug as a whole word, like the api cardFor', () => {
    expect(materialSampleFor('Light oak')?.slug).toBe('oak');
    expect(materialSampleFor('Walnut veneer TV wall')?.slug).toBe('walnut');
    // A card without a picture shows none.
    expect(materialSampleFor('Black metal frames')).toBeNull();
    expect(materialSampleFor('Fluted glass shutters')).toBeNull();
    expect(materialSampleFor('Lime plaster walls')?.slug).toBe('plaster');
    // Not a whole word, or no card: no picture.
    expect(materialSampleFor('Soaked cloth')).toBeNull();
    expect(materialSampleFor('Floor: your existing vitrified tile')).toBeNull();
  });

  it("matches a moodboard note that starts with a card's name or carries its card line", () => {
    expect(materialSampleForNote(materialNote('teak', 'Teak'))?.slug).toBe('teak');
    expect(materialSampleForNote(`Light oak veneer. ${materialNote('oak', 'Oak')}`)?.slug).toBe(
      'oak',
    );
    expect(materialSampleForNote('Brass handles on the wardrobe')?.slug).toBe('brass');
    // A palette note that mentions a material later, or a person's own words: no picture.
    expect(materialSampleForNote('Warm white walls with oak accents')).toBeNull();
    expect(materialSampleForNote('Buy curtains on Saturday')).toBeNull();
  });
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

describe('Design details materials list', () => {
  it('shows the labelled sample next to a line that matches a card, and none otherwise', () => {
    const report = ConceptDesignReport.parse({
      output_id: '00000000-0000-4000-8000-000000000001',
      concept_label: 'Calm oak',
      style_slug: 'japandi',
      style_name: 'Japandi',
      preservation: 'strict',
      summary: 'Calm oak: A Japandi design for your bedroom.',
      palette: [],
      materials: [
        { text: 'Light oak', status: 'proposed' },
        { text: 'Linen curtains', status: 'proposed' },
        { text: 'Floor: your existing vitrified tile, refinished', status: 'existing' },
      ],
      lighting: { ambient: [], task: [], accent: [] },
      kept: [],
      changes: [],
      notes: [],
    });
    render(
      <SafeAreaProvider initialMetrics={metrics}>
        <DesignDetailsBody report={report} />
      </SafeAreaProvider>,
    );
    const samples = screen.getAllByTestId('ws-details-material-sample');
    expect(samples).toHaveLength(2);
    expect(samples[0]).toHaveProp('accessibilityLabel', materialSampleA11y('Oak'));
    expect(samples[1]).toHaveProp('accessibilityLabel', materialSampleA11y('Linen'));
    expect(screen.getAllByText(MATERIAL_SAMPLE_LABEL)).toHaveLength(2);
  });
});

const note = (text: string): BoardItem => ({
  id: '00000000-0000-4000-8000-0000000000a1',
  board_id: '00000000-0000-4000-8000-0000000000b1',
  kind: 'note',
  state: 'ok',
  sort_order: 0,
  idea: null,
  note_text: text,
  swatch: null,
  snapshot: { title: null, professional_name: null, placeholder_hash: null, w: null, h: null },
  created_at: '2026-11-27T06:00:00.000Z',
  is_sample: false,
});

describe('board detail note tile', () => {
  it('shows the sample under a made-with-AI material note', () => {
    render(<BoardItemTile item={note(materialNote('marble', 'Marble'))} width={160} madeWithAi />);
    expect(screen.getByTestId('note-material-sample')).toHaveProp(
      'accessibilityLabel',
      materialSampleA11y('Marble'),
    );
    expect(screen.getByText(MATERIAL_SAMPLE_LABEL)).toBeTruthy();
  });

  it("shows no sample on a person's own board or under a non-material note", () => {
    render(<BoardItemTile item={note(materialNote('marble', 'Marble'))} width={160} />);
    expect(screen.queryByTestId('note-material-sample')).toBeNull();
    screen.unmount();
    render(<BoardItemTile item={note('Calm and low: light wood')} width={160} madeWithAi />);
    expect(screen.queryByTestId('note-material-sample')).toBeNull();
  });
});
