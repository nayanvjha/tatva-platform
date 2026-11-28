import { fireEvent, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { canvasColor } from '@/theme';
import { hitArea, TARGET, wrap } from '../canvas/test-utils';
import { BoardCanvas } from './BoardCanvas';
import { CanvasToolbar } from './CanvasToolbar';
import { EDITOR } from './copy';
import { EditorTopBar } from './EditorTopBar';
import { accessibleName, pageName, positionSummary } from './faces';
import { AI, GONE, itemMap, LABEL, PLACED, SAMPLE_DOC } from './fixtures';

/**
 * A4 phase 11.2: the canvas kit (BoardCanvas with every item face, the selection frame and
 * handles, CanvasToolbar, the editor top bar) drawn as tatva-components-canvas-ai and the B-04
 * frames draw them. Gestures live in the screen; every state here renders from props.
 */

const flat = (node: { props: { style?: unknown } }) =>
  StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;

describe('BoardCanvas (A4 kit)', () => {
  it('draws the page on its ground with every face: image, Tatva AI image, note, swatch and label', () => {
    wrap(<BoardCanvas doc={SAMPLE_DOC} items={itemMap()} scale={0.4} mode="edit" />);
    expect(flat(screen.getByTestId('board-canvas'))).toMatchObject({
      width: 595 * 0.4,
      height: 842 * 0.4,
      backgroundColor: canvasColor.page.ivory,
    });
    // T2-3b: the AI design is a private picture, drawn by its own face (not a public image).
    expect(screen.getAllByTestId('face-image')).toHaveLength(1);
    expect(screen.getByTestId('face-ai')).toBeTruthy();
    expect(screen.getByTestId('face-note')).toBeTruthy();
    expect(screen.getByTestId('face-swatch')).toBeTruthy();
    expect(screen.getByText('Living room, Sector 56')).toBeTruthy();
    expect(screen.getByText('Limewash sand')).toBeTruthy();
    expect(screen.getByText('#EAE4D8')).toBeTruthy();
  });

  it('pins Tatva AI tag to the visible corner, also after a crop, and collapses it when small', () => {
    const cropped = { ...PLACED.ai, crop: { t: 0, r: 0.25, b: 0, l: 0 } };
    wrap(
      <BoardCanvas
        doc={{ ...SAMPLE_DOC, placements: [cropped] }}
        items={itemMap()}
        scale={1}
        mode="edit"
      />,
    );
    const tag = screen.getByTestId('ai-tag-corner');
    expect(within(tag).getByLabelText('Made with Tatva AI')).toBeTruthy();
    expect(within(tag).getByText('Made with Tatva AI')).toBeTruthy();
    screen.unmount();
    const tiny = { ...PLACED.ai, w: 60, h: 60 };
    wrap(
      <BoardCanvas
        doc={{ ...SAMPLE_DOC, placements: [tiny] }}
        items={itemMap()}
        scale={1}
        mode="edit"
      />,
    );
    const small = screen.getByTestId('ai-tag-corner');
    expect(within(small).getByLabelText('Made with Tatva AI')).toBeTruthy();
    expect(within(small).queryByText('Made with Tatva AI')).toBeNull();
  });

  it('keeps Tatva AI tag on a Tatva AI picture nobody but the owner may see (T2-3b)', () => {
    wrap(
      <BoardCanvas
        doc={{ ...SAMPLE_DOC, placements: [PLACED.ai] }}
        items={itemMap()}
        scale={1}
        mode="edit"
        failed={new Set([AI.id])}
      />,
    );
    expect(screen.getByTestId('ai-picture-private')).toBeTruthy();
    expect(screen.getByText('Private picture')).toBeTruthy();
    expect(screen.getByLabelText('Made with Tatva AI')).toBeTruthy();
  });

  it('shows an unavailable item as a placeholder with no source name', () => {
    const p = { ...PLACED.idea, item_id: GONE.id };
    wrap(
      <BoardCanvas
        doc={{ ...SAMPLE_DOC, placements: [p] }}
        items={itemMap([GONE])}
        scale={1}
        mode="edit"
      />,
    );
    expect(screen.getByTestId('face-gone')).toBeTruthy();
    expect(screen.getByText('No longer available on Tatva')).toBeTruthy();
    expect(screen.queryByText('Cane lounge chair')).toBeNull();
  });

  it('draws one selection frame with eight handles, or corners only on a small item', () => {
    wrap(
      <BoardCanvas
        doc={SAMPLE_DOC}
        items={itemMap()}
        scale={1}
        mode="edit"
        selected={[PLACED.idea.id]}
      />,
    );
    const frame = screen.getByTestId(`selection-${PLACED.idea.id}`);
    expect(flat(frame)).toMatchObject({ borderColor: canvasColor.selection, borderWidth: 2 });
    expect(within(frame).getAllByTestId(/^handle-/)).toHaveLength(8);
    screen.unmount();
    wrap(
      <BoardCanvas
        doc={SAMPLE_DOC}
        items={itemMap()}
        scale={0.2}
        mode="edit"
        selected={[PLACED.colour.id]}
      />,
    );
    expect(
      within(screen.getByTestId(`selection-${PLACED.colour.id}`)).getAllByTestId(/^handle-/),
    ).toHaveLength(4);
  });

  it('turns the frame Ivory on Charcoal and labels Ivory', () => {
    wrap(
      <BoardCanvas
        doc={{ ...SAMPLE_DOC, background: 'charcoal' }}
        items={itemMap()}
        scale={0.5}
        mode="edit"
        selected={[PLACED.colour.id]}
      />,
    );
    expect(flat(screen.getByTestId(`selection-${PLACED.colour.id}`)).borderColor).toBe(
      canvasColor.selectionOnDark,
    );
    expect(flat(screen.getByTestId('face-label')).color).toBe(canvasColor.ink.ivory);
  });

  it('draws guides, the readout while resizing and the group box with several selected', () => {
    wrap(
      <BoardCanvas
        doc={SAMPLE_DOC}
        items={itemMap()}
        scale={0.5}
        mode="edit"
        multi
        selected={[PLACED.idea.id, PLACED.note.id]}
        guides={[
          { axis: 'x', at: 297.5 },
          { axis: 'y', at: 24 },
        ]}
        readout="178 × 128"
      />,
    );
    expect(screen.getByTestId('guide-x')).toBeTruthy();
    expect(screen.getByTestId('guide-y')).toBeTruthy();
    expect(screen.getByText('178 × 128')).toBeTruthy();
    expect(screen.getByTestId('group-box')).toBeTruthy();
  });

  it('dims a placement outside the page with "Outside the page", and leaves it out of present mode', () => {
    const off = { ...PLACED.note, x: 700 };
    const doc = { ...SAMPLE_DOC, placements: [PLACED.idea, off] };
    wrap(<BoardCanvas doc={doc} items={itemMap()} scale={0.5} mode="edit" />);
    expect(screen.getByText(EDITOR.outsidePage)).toBeTruthy();
    expect(flat(screen.getByTestId(`placement-${off.id}`)).opacity).toBe(0.6);
    screen.unmount();
    wrap(<BoardCanvas doc={doc} items={itemMap()} scale={0.5} mode="present" />);
    expect(screen.queryByTestId(`placement-${off.id}`)).toBeNull();
    expect(screen.getByLabelText('Page, portrait, ivory, 2 items')).toBeTruthy();
  });

  it('clips a long note with the fold marker', () => {
    const long = {
      ...itemMap().get(PLACED.note.item_id)!,
      note_text:
        "Keep the teak swing from my mother's house. It has to stay near the window. The cushions can change, but the chains and the frame stay as they are. Ask Ananya about the ceiling hook.",
    };
    const p = { ...PLACED.note, w: 160, h: 80 };
    wrap(
      <BoardCanvas
        doc={{ ...SAMPLE_DOC, placements: [p] }}
        items={new Map([[long.id, long]])}
        scale={1}
        mode="edit"
      />,
    );
    expect(screen.getByText(EDITOR.moreInNote)).toBeTruthy();
  });

  it('names the page and each placement for screen readers, with custom actions', () => {
    const onAction = jest.fn();
    wrap(
      <BoardCanvas
        doc={SAMPLE_DOC}
        items={itemMap()}
        scale={0.5}
        mode="edit"
        onAction={onAction}
      />,
    );
    expect(pageName(SAMPLE_DOC)).toBe('Page, portrait, ivory, 5 items');
    const name = accessibleName(PLACED.ai, SAMPLE_DOC, itemMap());
    expect(name).toBe(
      `Tatva AI design, Warm minimal concept, Made with Tatva AI. ${positionSummary(PLACED.ai, SAMPLE_DOC)}.`,
    );
    expect(positionSummary(PLACED.ai, SAMPLE_DOC)).toBe(
      'Top right of the page, 200 by 200, layer 2 of 5',
    );
    const node = screen.getByLabelText(name);
    expect(
      (node.props.accessibilityActions as { label?: string }[]).flatMap((a) =>
        a.label ? [a.label] : [],
      ),
    ).toEqual([
      'Move left',
      'Move right',
      'Move up',
      'Move down',
      'Larger',
      'Smaller',
      'Bring forward',
      'Send backward',
      'Remove from the page',
      'More actions',
    ]);
    fireEvent(node, 'accessibilityAction', { nativeEvent: { actionName: 'moveLeft' } });
    expect(onAction).toHaveBeenCalledWith(PLACED.ai.id, 'moveLeft');
  });

  it('draws the label in its font, size and alignment at the page scale', () => {
    wrap(
      <BoardCanvas
        doc={{ ...SAMPLE_DOC, placements: [{ ...LABEL, align: 'centre' }] }}
        items={itemMap()}
        scale={0.5}
        mode="edit"
      />,
    );
    expect(flat(screen.getByTestId('face-label'))).toMatchObject({
      fontSize: 16,
      textAlign: 'center',
    });
  });
});

describe('CanvasToolbar (A4 kit)', () => {
  it('labels every tool, keeps 44 targets and shows the active and disabled tools', () => {
    const add = jest.fn();
    wrap(
      <CanvasToolbar
        tools={[
          { key: 'add', label: 'Add', icon: 'add', onPress: add, active: true },
          { key: 'undo', label: 'Crop', icon: 'undo', onPress: jest.fn(), disabled: true },
        ]}
      />,
    );
    const bar = screen.getByLabelText(EDITOR.boardTools);
    expect(bar.props.accessibilityRole).toBe('toolbar');
    expect(screen.getByText('Add')).toBeTruthy();
    const tool = screen.getByTestId('tool-add');
    expect(hitArea(tool).h).toBeGreaterThanOrEqual(TARGET);
    expect(tool.props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId('tool-undo').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    fireEvent.press(tool);
    expect(add).toHaveBeenCalled();
  });
});

describe('EditorTopBar (A4 kit)', () => {
  const noop = () => undefined;
  it('shows Done, the name over the status, Undo, Redo and More options', () => {
    wrap(
      <EditorTopBar
        name="Living room, Sector 56"
        status="Saved"
        canUndo
        canRedo={false}
        onDone={noop}
        onUndo={noop}
        onRedo={noop}
        onMore={noop}
      />,
    );
    expect(screen.getByText('Done')).toBeTruthy();
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(
      screen.getByLabelText('Living room, Sector 56. Saved.').props.accessibilityLiveRegion,
    ).toBe('polite');
    expect(screen.getByLabelText('Undo')).toBeTruthy();
    expect(screen.getByLabelText('Redo')).toBeTruthy();
    expect(screen.getByLabelText('More options')).toBeTruthy();
  });

  it('reads Read-only with no Undo or Redo for a suspended owner', () => {
    wrap(
      <EditorTopBar
        name="Study"
        status="Saved"
        readOnly
        canUndo={false}
        canRedo={false}
        onDone={noop}
        onUndo={noop}
        onRedo={noop}
        onMore={noop}
      />,
    );
    expect(screen.getByText('Read-only')).toBeTruthy();
    expect(screen.queryByLabelText('Undo')).toBeNull();
    expect(screen.queryByLabelText('Redo')).toBeNull();
  });

  it("shows Couldn't save. Retrying in the danger tone", () => {
    wrap(
      <EditorTopBar
        name="Study"
        status="Couldn't save. Retrying"
        canUndo
        canRedo={false}
        onDone={noop}
        onUndo={noop}
        onRedo={noop}
        onMore={noop}
      />,
    );
    expect(screen.getByText("Couldn't save. Retrying")).toBeTruthy();
  });
});
