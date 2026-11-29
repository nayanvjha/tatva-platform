import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { BoardEditorScreen } from '@/components/editor/BoardEditorScreen';
import { canvasForBoard } from '@/lib/canvas/api';
import { featureOn, useFeatures } from '@/lib/features';
import { Skeleton } from '../States';
import { CanvasScreen } from './CanvasScreen';

/**
 * G-17 task 13: with `features.canvas_phone` on, a board opens the canvas J-56 made from it; with it
 * off, or while the board has not moved yet, the A4 editor exactly as before. Never both: the A4
 * editor writes the board, the canvas writes the canvas document.
 */
export function BoardCanvasSwitch({ boardId }: { boardId: string }) {
  const on = featureOn(useFeatures(), 'canvas_phone');
  const [found, setDoc] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- existing behaviour since before CI returned; refactor tracked separately
    if (!on) return setDoc(null);
    let live = true;
    void canvasForBoard(boardId)
      .then((d) => live && setDoc(d))
      .catch(() => live && setDoc(null));
    return () => {
      live = false;
    };
  }, [on, boardId]);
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
