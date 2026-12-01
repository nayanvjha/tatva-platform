import { CONCEPT_CATEGORIES } from '@tatva/contracts';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { featureOn, useFeatures } from '@/lib/features';
import { space } from '@/theme';
import { CATEGORY_WORDS, IDEA_COPY } from './idea-model';
import { WsButton, WsText } from './ws-kit';

export const ideaHref = (category: string) =>
  ({ pathname: '/ai/workspace/idea', params: { category } }) as const;
export const ideaRunHref = (runId: string) =>
  ({ pathname: '/ai/workspace/idea/[runId]', params: { runId } }) as const;

/**
 * AI3-07: the workspace home's "Start from an idea" with the four categories. Shown while
 * `features.image_generate` is not off (on, or on but not set up: the route then says so).
 */
export function IdeaEntry() {
  const features = useFeatures();
  if (!featureOn(features, 'image_generate')) return null;
  return (
    <View style={s.wrap} testID="ws-idea-entry">
      <WsText variant="title3" header>
        {IDEA_COPY.entryTitle}
      </WsText>
      <WsText variant="body" tone="secondary">
        {IDEA_COPY.entryBody}
      </WsText>
      <View style={s.row}>
        {CONCEPT_CATEGORIES.map((c) => (
          <WsButton
            key={c}
            label={CATEGORY_WORDS[c].title}
            variant="secondary"
            small
            testID={`ws-idea-${c}`}
            onPress={() => router.push(ideaHref(c))}
          />
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: space[8], paddingVertical: space[8] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
