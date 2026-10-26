import { Redirect } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CanvasSegments, type CanvasSegment } from '@/components/boards/CanvasSegments';
import { BOARDS } from '@/components/boards/copy';
import { MyBoards } from '@/components/boards/MyBoards';
import { EmptyState } from '@/components/EmptyState';
import { Screen } from '@/components/Screen';
import { useAppFlags } from '@/lib/boards';
import { space } from '@/theme';
import { Sparkles } from 'lucide-react-native';

/**
 * The Canvas tab (MB-3, shared rule with MB-4): shown while `features.canvas` or `features.boards`
 * is on. The Ideas segment follows `features.canvas` (the MB-4 placeholder until C-01 lands), the
 * Boards segment follows `features.boards`. With only one of them on there is no segment control.
 */
export default function CanvasTab() {
  const flags = useAppFlags();
  const both = flags.canvas && flags.boards;
  const [segment, setSegment] = useState<CanvasSegment>('boards');
  if (!flags.canvas && !flags.boards) return <Redirect href="/" />;
  const shown: CanvasSegment = both ? segment : flags.boards ? 'boards' : 'ideas';
  return (
    <Screen title={BOARDS.canvas}>
      <View style={styles.body}>
        {both ? <CanvasSegments value={segment} onChange={setSegment} /> : null}
        {shown === 'boards' ? (
          <MyBoards />
        ) : (
          <EmptyState icon={Sparkles} title={BOARDS.ideasComing} body={BOARDS.ideasComingBody} />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space[24] } });
