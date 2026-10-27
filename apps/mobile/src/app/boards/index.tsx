import { BOARDS } from '@/components/boards/copy';
import { MyBoards } from '@/components/boards/MyBoards';
import { PushedScreen } from '@/components/PushedScreen';

/** B-01 as a pushed screen (C-04 "Open my boards", back from B-02 deep links). */
export default function BoardsRoute() {
  return (
    <PushedScreen title={BOARDS.segBoards}>
      <MyBoards />
    </PushedScreen>
  );
}
