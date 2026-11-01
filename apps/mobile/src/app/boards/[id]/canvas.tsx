import { useLocalSearchParams } from 'expo-router';
import { BoardEditorScreen } from '@/components/editor/BoardEditorScreen';

/** B-04 Board canvas editor (prompt 62.1), a full-screen modal over B-02 (A4, D-A4-29). */
export default function BoardCanvasRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <BoardEditorScreen boardId={id} />;
}
