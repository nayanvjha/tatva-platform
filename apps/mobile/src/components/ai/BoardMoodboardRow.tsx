import type { RoomType } from '@tatva/contracts';
import { router } from 'expo-router';
import { useState } from 'react';
import { ListRow } from '@/components/Display';
import { aiApi, useAiStatus } from '@/lib/ai';
import { aiFailureLine } from './copy';

export const BOARD_MOODBOARD = {
  title: 'Make a moodboard from this board',
  sub: 'Colours and materials from what you saved. Made with Tatva AI.',
  failed: "The moodboard didn't start. Try again.",
};

/**
 * B-02 "Make a moodboard from this board" (TB-6, D-TB-39): shown on the owner's board while the
 * `moodboard` capability is on. The AI reads the board's tags and colours only (notes stay out from
 * here); a board someone shared with you never offers it.
 */
export function BoardMoodboardRow({
  boardId,
  room,
  disabled,
}: {
  boardId: string;
  room: RoomType | null;
  disabled?: boolean;
}) {
  const { status } = useAiStatus();
  const [failed, setFailed] = useState<string | null>(null);
  if (!status?.capabilities.moodboard?.enabled) return null;
  return (
    <ListRow
      icon="palette"
      title={BOARD_MOODBOARD.title}
      supporting={failed ?? BOARD_MOODBOARD.sub}
      disabled={disabled}
      onPress={() => {
        setFailed(null);
        void aiApi
          .createMoodboard({ from: { board_id: boardId } })
          .then((m) =>
            router.push({
              pathname: '/ai/moodboard/[id]',
              params: { id: m.id, ...(room ? { room } : {}) },
            }),
          )
          .catch((err: unknown) => setFailed(aiFailureLine(err) ?? BOARD_MOODBOARD.failed));
      }}
    />
  );
}
