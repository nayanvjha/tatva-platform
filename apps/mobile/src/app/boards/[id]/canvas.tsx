import { useLocalSearchParams } from 'expo-router';
import { BoardCanvasSwitch } from '@/components/canvas/BoardCanvasSwitch';
import { AiPictureOwner } from '@/components/boards/AiPicture';

/**
 * B-04 Board canvas editor (prompt 62.1), a full-screen modal over B-02 (A4, D-A4-29). G-17: with
 * `features.canvas_phone` on, the board's canvas document opens in the canvas editor instead.
 */
export default function BoardCanvasRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return (
    <AiPictureOwner>
      <BoardCanvasSwitch boardId={id} />
    </AiPictureOwner>
  );
}
