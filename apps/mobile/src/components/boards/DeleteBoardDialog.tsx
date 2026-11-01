import { router } from 'expo-router';
import { useState } from 'react';
import { boardsApi, forgetBoard } from '@/lib/boards';
import { dropKept } from '@/lib/editor/canvas-store';
import { Dialog, useToast } from '../Overlays';
import { BOARDS } from './copy';

/**
 * The B-03 delete Dialog (prompt 61.3): names what is deleted and what is kept, focuses "Keep
 * board" first, and on success toasts "Board deleted". `goToList` returns to B-01 afterwards.
 */
export function DeleteBoardDialog({
  board,
  onCancel,
  onDeleted,
  goToList = false,
}: {
  /** `shared` adds the sentence about the people it was shared with (B-03 "Delete, private board"). */
  /** `canvas` names the canvas layout (tatva-boards "B-03 / Delete, shared board", A4). */
  board: { id: string; name: string; item_count: number; shared: boolean; canvas?: boolean } | null;
  onCancel: () => void;
  onDeleted: () => void;
  goToList?: boolean;
}) {
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      visible={board !== null}
      title={board ? BOARDS.deleteTitle(board.name) : ''}
      body={board ? BOARDS.deleteBody(board.item_count, board.shared, board.canvas) : ''}
      confirmLabel={BOARDS.deleteBoard}
      submittingLabel={BOARDS.deleting}
      cancelLabel={BOARDS.keepBoard}
      destructive
      submitting={submitting}
      error={error}
      onCancel={() => {
        setError(null);
        onCancel();
      }}
      onConfirm={() => {
        if (!board) return;
        setSubmitting(true);
        setError(null);
        boardsApi.remove(board.id).then(
          () => {
            setSubmitting(false);
            forgetBoard(board.id);
            dropKept(board.id);
            toast(BOARDS.boardDeleted);
            onDeleted();
            if (goToList) router.replace('/boards');
          },
          () => {
            setSubmitting(false);
            setError(BOARDS.saveFailed);
          },
        );
      }}
    />
  );
}
