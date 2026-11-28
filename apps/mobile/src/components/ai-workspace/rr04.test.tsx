import { fireEvent, render, screen } from '@testing-library/react-native';
import { wsConcept, wsProject, wsRun, wsVersion } from '@/lib/testing/workspace-fixtures';
import { ResultActionRow } from './ResultActions';
import { WS } from './workspace-copy';
import {
  resultActions,
  resultTarget,
  stageLine,
  successShown,
  type ResultActions,
} from './workspace-model';

// RR-4: the calm result row. Every run, concept and version is a TEST FIXTURE, not AI output.

const done = (concepts = [wsConcept(1)]) =>
  wsRun({ status: 'done', stage: 'done', concept: 1, of: 1, concepts });

describe('successShown (no success words before the picture is stored)', () => {
  it('a finished run with a stored concept', () => {
    expect(successShown(done())).toBe(true);
    expect(stageLine(done())).toBe('Your design is ready');
  });

  it('a finished run whose concept has no file id yet', () => {
    const r = done([wsConcept(1, false, { file_id: null })]);
    expect(successShown(r)).toBe(false);
    expect(stageLine(r)).not.toBe('Your design is ready');
  });

  it('a run still working, even with a stored concept', () => {
    expect(successShown(wsRun({ stage: 'saving', concepts: [wsConcept(1)] }))).toBe(false);
    expect(successShown(null)).toBe(false);
  });
});

describe('resultTarget and resultActions', () => {
  const all = { sharingOn: true, exportsOn: true, chatOn: true, aiImage: true };

  it('an unsaved concept: Save design, Refine and More like this; no share yet', () => {
    const v = wsVersion(1);
    const p = wsProject({ versions: [v] });
    const target = resultTarget(p, { concept: wsConcept(1, false, { version_id: v.id }) });
    expect(target).toEqual({ outputId: wsConcept(1).output_id, saved: false, version: v });
    expect(resultActions({ ...all, target })).toEqual<ResultActions>({
      save: 'save',
      share: false,
      download: false,
      refine: true,
      moreLike: true,
    });
  });

  it('a kept concept: Saved, then Share and Download while their switches are on', () => {
    const v = wsVersion(1);
    const p = wsProject({ versions: [v] });
    const target = resultTarget(p, { concept: wsConcept(1, true, { version_id: v.id }) });
    expect(resultActions({ ...all, target })).toMatchObject({
      save: 'saved',
      share: true,
      download: true,
    });
    expect(resultActions({ ...all, sharingOn: false, exportsOn: false, target })).toMatchObject({
      save: 'saved',
      share: false,
      download: false,
    });
  });

  it('a concept without a stored picture is not a result', () => {
    expect(
      resultTarget(wsProject(), { concept: wsConcept(1, false, { file_id: null }) }),
    ).toBeNull();
    expect(resultActions({ ...all, target: null })).toMatchObject({
      save: null,
      moreLike: false,
    });
  });

  it('a version: saved unless it is an unkept concept version; the photo is not a result', () => {
    const v = wsVersion(1);
    const unkept = wsProject({
      versions: [v],
      runs: [done([wsConcept(1, false, { version_id: v.id })])],
    });
    expect(resultTarget(unkept, { version: v })).toMatchObject({ saved: false });
    expect(resultTarget(wsProject({ versions: [v] }), { version: v })).toMatchObject({
      saved: true,
      outputId: null,
    });
    expect(resultTarget(wsProject(), { version: wsVersion(2, { kind: 'original' }) })).toBeNull();
  });

  it('Refine only while chat is on and a Tatva AI picture shows', () => {
    const target = resultTarget(wsProject(), { concept: wsConcept(1) });
    expect(resultActions({ ...all, chatOn: false, target }).refine).toBe(false);
    expect(resultActions({ ...all, aiImage: false, target }).refine).toBe(false);
  });
});

describe('ResultActionRow', () => {
  const actions = (over: Partial<ResultActions> = {}): ResultActions => ({
    save: 'save',
    share: false,
    download: false,
    refine: true,
    moreLike: true,
    ...over,
  });
  const handlers = () => ({
    onSave: jest.fn(),
    onShare: jest.fn(),
    onDownload: jest.fn(),
    onRefine: jest.fn(),
    onMoreLike: jest.fn(),
  });

  it('at most three main actions plus More; the rest only after More', () => {
    const h = handlers();
    render(
      <ResultActionRow
        actions={actions()}
        readOnly={false}
        review={undefined}
        saving={false}
        moreLike={{ disabled: false, line: 'Uses 1 of 4 left until 30 Nov' }}
        edit={{ notSetUp: false, onEdit: jest.fn() }}
        onAll={jest.fn()}
        {...h}
      />,
    );
    const main = ['Save design', 'Refine with Tatva AI', 'More like this', 'More for this design'];
    for (const name of main) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(main.length);
    expect(screen.getByTestId('ws-more-like-line').props.children).toBe(
      'Uses 1 of 4 left until 30 Nov',
    );
    fireEvent.press(screen.getByTestId('ws-more'));
    expect(screen.getByRole('button', { name: 'Change one part' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All versions' })).toBeTruthy();
    fireEvent.press(screen.getByTestId('ws-keep'));
    fireEvent.press(screen.getByTestId('ws-refine'));
    fireEvent.press(screen.getByTestId('ws-more-like'));
    expect(h.onSave).toHaveBeenCalledTimes(1);
    expect(h.onRefine).toHaveBeenCalledTimes(1);
    expect(h.onMoreLike).toHaveBeenCalledTimes(1);
  });

  it('saving: the Save button is busy, so a second press does nothing', () => {
    const h = handlers();
    render(
      <ResultActionRow
        actions={actions()}
        readOnly={false}
        review={undefined}
        saving
        moreLike={{ disabled: false, line: null }}
        {...h}
      />,
    );
    fireEvent.press(screen.getByTestId('ws-keep'));
    expect(h.onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Saving' })).toBeTruthy();
  });

  it('saved and still being checked: Share or download stays off with the check line', () => {
    render(
      <ResultActionRow
        actions={actions({ save: 'saved', share: true, download: true })}
        readOnly={false}
        review="checking"
        saving={false}
        moreLike={{ disabled: false, line: null }}
        {...handlers()}
      />,
    );
    expect(screen.getByTestId('ws-review-checking')).toBeTruthy();
    const state = (screen.getByTestId('ws-save-share').props as { accessibilityState: object })
      .accessibilityState;
    expect(state).toMatchObject({ disabled: true });
  });

  it('nothing to act on: no row', () => {
    render(
      <ResultActionRow
        actions={{ save: null, share: false, download: false, refine: false, moreLike: false }}
        readOnly={false}
        review={undefined}
        saving={false}
        moreLike={{ disabled: false, line: null }}
        {...handlers()}
      />,
    );
    expect(screen.queryByTestId('ws-result-actions')).toBeNull();
  });

  it('RR-4 words are plain and have no em dash', () => {
    const words = Object.entries(WS)
      .filter(([k]) => k.startsWith('ws.result.') || k === 'ws.canvas.compare_original')
      .map(([, v]) => v);
    expect(words.length).toBeGreaterThan(5);
    for (const w of words) expect(w).not.toMatch(/—/);
  });
});
