import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { BoardEditorScreen } from '@/components/editor/BoardEditorScreen';
import { canvasForBoard } from '@/lib/canvas/api';
import { featureOn, useFeatures } from '@/lib/features';
import { moodboardsApi } from '@/lib/moodboards';
import { Skeleton } from '../States';
import { CanvasScreen } from './CanvasScreen';

/**
 * G-17 task 13: with `features.canvas_phone` on, a board opens the canvas J-56 made from it; with it
 * off, or while the board has not moved yet, the A4 editor exactly as before. Never both: the A4
 * editor writes the board, the canvas writes the canvas document.
 */
export function BoardCanvasSwitch({ boardId }: { boardId: string }) {
  const features = useFeatures();
  const on = featureOn(features, 'canvas_phone');
  // MB-01: with one Moodboard entry on, an old link to a board's page opens its moodboard, made
  // once on first open (the server answers the same one on a retry); a failure keeps the A4 editor.
  const entry = on && featureOn(features, 'mvx_moodboard_entry');
  const [found, setDoc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void (
      entry ? moodboardsApi.fromBoard(boardId).then((r) => r.document_id) : canvasForBoard(boardId)
    )
      .then((d) => live && setDoc(d))
      .catch(() => live && setDoc(null));
    return () => {
      live = false;
    };
  }, [on, entry, boardId]);
  // With the switch off the A4 editor shows at once; no state is set during the effect for it.
  const doc = on ? found : null;
  if (doc === undefined)
    return (
      <View style={{ flex: 1 }}>
        <Skeleton block={400} />
      </View>
    );
  return doc ? <CanvasScreen id={doc} /> : <BoardEditorScreen boardId={boardId} />;
}
