import type { RoomType } from '@tatva/contracts';
import { router } from 'expo-router';
import { Palette } from 'lucide-react-native';
import { useState } from 'react';
import { ListRow } from '@/components/Display';
import { aiApi, useAiStatus } from '@/lib/ai';

export const BOARD_MOODBOARD = {
  title: 'Make a moodboard from this board',
  sub: 'Colours and materials from what you saved. Made with AI.',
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
  const [failed, setFailed] = useState(false);
  if (!status?.capabilities.moodboard?.enabled) return null;
  return (
    <ListRow
      icon={Palette}
      title={BOARD_MOODBOARD.title}
      supporting={failed ? BOARD_MOODBOARD.failed : BOARD_MOODBOARD.sub}
      disabled={disabled}
      onPress={() => {
        setFailed(false);
        void aiApi
          .createMoodboard({ from: { board_id: boardId } })
          .then((m) =>
            router.push({
              pathname: '/ai/moodboard/[id]',
              params: { id: m.id, ...(room ? { room } : {}) },
            }),
          )
          .catch(() => setFailed(true));
      }}
    />
  );
}
