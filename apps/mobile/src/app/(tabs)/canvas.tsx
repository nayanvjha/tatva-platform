import { Redirect } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AiCanvasHero } from '@/components/ai/AiCanvasHero';
import { CanvasSegments, type CanvasSegment } from '@/components/boards/CanvasSegments';
import { BOARDS } from '@/components/boards/copy';
import { MyBoards } from '@/components/boards/MyBoards';
import { AppBar } from '@/components/AppBar';
import { IdeasFeed } from '@/components/ideas/IdeasFeed';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { useAppFlags } from '@/lib/boards';
import { color, space } from '@/theme';
import { SafeAreaView } from 'react-native-safe-area-context';

/**
 * The Canvas tab (MB-3, shared rule with MB-4): shown while `features.canvas` or `features.boards`
 * is on. The Ideas segment follows `features.canvas` (C-01, MB-4), the Boards segment follows
 * `features.boards`. With only one of them on there is no segment control. Ideas is a windowed
 * feed, so it is the screen's one list (no outer ScrollView); the title and segments ride in its
 * header. "Design with AI" heads the tab only while `features.ai` is on (MB-8).
 */
export default function CanvasTab() {
  const flags = useAppFlags();
  const both = flags.canvas && flags.boards;
  const [segment, setSegment] = useState<CanvasSegment>('boards');
  if (!flags.canvas && !flags.boards) return <Redirect href="/" />;
  const shown: CanvasSegment = both ? segment : flags.boards ? 'boards' : 'ideas';
  const segments = both ? <CanvasSegments value={segment} onChange={setSegment} /> : null;
  if (shown === 'ideas') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppBar variant="root" />
        <IdeasFeed
          top={
            <View style={styles.top}>
              <Text variant="title1" accessibilityRole="header">
                {BOARDS.canvas}
              </Text>
              <AiCanvasHero />
              {segments}
            </View>
          }
        />
      </SafeAreaView>
    );
  }
  return (
    <Screen title={BOARDS.canvas}>
      <View style={styles.body}>
        <AiCanvasHero />
        {segments}
        <MyBoards />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[24] },
  safe: { flex: 1, backgroundColor: color.bgPage },
  top: { gap: space[24], paddingTop: space[16], paddingBottom: space[12] },
});
