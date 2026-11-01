import type { BoardCanvasView, SharedBoardCanvas } from '@tatva/contracts';
import { presentedPlacements } from '@tatva/core';
import { useEffect, useState } from 'react';
import { canvasApi } from './canvas-api';
import { readKept } from './canvas-store';

/**
 * Whether a board has an arrangement (A4 entry points on B-02 and B-06, D-A4-18): the phone's copy
 * answers at once, the server's when it arrives. A failed read means "no arrangement known", so
 * B-02 and B-06 draw as they did before A4.
 */
export interface CanvasSummary {
  /** Placements on the page (presented); null until known. */
  onPage: number | null;
  view: BoardCanvasView | null;
}

export function useCanvasSummary(boardId: string, enabled = true): CanvasSummary {
  const [summary, setSummary] = useState<CanvasSummary>({ onPage: null, view: null });
  useEffect(() => {
    if (!enabled || !boardId) return;
    let live = true;
    void readKept(boardId).then((kept) => {
      if (live && kept)
        setSummary((s) =>
          s.view ? s : { onPage: presentedPlacements(kept.doc).length, view: kept.view },
        );
    });
    canvasApi.get(boardId).then(
      (view) => {
        if (live) setSummary({ onPage: presentedPlacements(docOf(view)).length, view });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [boardId, enabled]);
  return summary;
}

export function useSharedCanvasSummary(
  conversationId: string,
  boardId: string,
  enabled = true,
): { onPage: number | null; view: SharedBoardCanvas | null } {
  const [summary, setSummary] = useState<{ onPage: number | null; view: SharedBoardCanvas | null }>(
    {
      onPage: null,
      view: null,
    },
  );
  useEffect(() => {
    if (!enabled || !boardId || !conversationId) return;
    let live = true;
    canvasApi.shared(conversationId, boardId).then(
      (view) => {
        if (live) setSummary({ onPage: presentedPlacements(docOf(view)).length, view });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [boardId, conversationId, enabled]);
  return summary;
}

export function docOf(view: { canvas: BoardCanvasView['canvas'] }) {
  return {
    orientation: view.canvas.orientation,
    background: view.canvas.background,
    placements: view.canvas.placements,
  };
}
