import { Redirect } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AiCanvasHero } from '@/components/ai/AiCanvasHero';
import {
  CanvasSegments,
  takeCanvasSegment,
  type CanvasSegment,
} from '@/components/boards/CanvasSegments';
import { BOARDS } from '@/components/boards/copy';
import { MyBoards } from '@/components/boards/MyBoards';
import { useRootBar } from '@/components/AccountAvatar';
import { AppBar } from '@/components/AppBar';
import { IdeasFeed } from '@/components/ideas/IdeasFeed';
import { Screen } from '@/components/Screen';
import { StudioEntry } from '@/components/studio/StudioEntry';
import { Text } from '@/components/Text';
import { useAppFlags } from '@/lib/boards';
import { color, space } from '@/theme';
import { SafeAreaView } from 'react-native-safe-area-context';

/**
 * The Canvas tab (MB-3, shared rule with MB-4): shown while `features.canvas` or `features.boards`
 * is on, opening on Ideas. The Ideas segment follows `features.canvas` (C-01, MB-4), the Boards
 * segment follows `features.boards`. With only one of them on there is no segment control. Ideas
 * is a windowed feed, so it is the screen's one list (no outer ScrollView): the C-01 hero (with
 * "Design with AI" only while `features.ai` is on, MB-8) and the segments ride in its header, and
 * once the hero has scrolled away the AppBar gains its rule and the centred word "Canvas".
 */
export default function CanvasTab() {
  const flags = useAppFlags();
  const rootBar = useRootBar();
  const both = flags.canvas && flags.boards;
  const [segment, setSegment] = useState<CanvasSegment>(() => takeCanvasSegment() ?? 'ideas');
  const [stuck, setStuck] = useState(false);
  if (!flags.canvas && !flags.boards) return <Redirect href="/" />;
  const shown: CanvasSegment = both ? segment : flags.boards ? 'boards' : 'ideas';
  const segments = both ? <CanvasSegments value={segment} onChange={setSegment} /> : null;
  if (shown === 'ideas') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppBar
          {...rootBar}
          scrolled={stuck}
          title={
            stuck ? (
              <Text variant="title3" style={styles.centred} accessibilityElementsHidden>
                {BOARDS.canvas}
              </Text>
            ) : undefined
          }
        />
        <IdeasFeed hero segments={segments} onStuckChange={setStuck} />
      </SafeAreaView>
    );
  }
  return (
    <Screen title={BOARDS.canvas} appBar={rootBar}>
      <View style={styles.body}>
        <AiCanvasHero />
        <StudioEntry screen="B-01" />
        {segments}
        <MyBoards onBrowseIdeas={flags.canvas ? () => setSegment('ideas') : undefined} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[24] },
  safe: { flex: 1, backgroundColor: color.bgPage },
  // The wordmark leads, so the word sits centred in the space it leaves (sheet `x-mid`).
  centred: { textAlign: 'center', marginRight: space[80] },
});
