import { StyleSheet, View } from 'react-native';
import { AITag } from '@/components/ai/AITag';
import { Button } from '@/components/Button';
import { Tag } from '@/components/Display';
import { Text } from '@/components/Text';
import { color, radius, size, space } from '@/theme';
import { DS } from '../copy';

/** The member's message, on the right. */
export function MemberBubble({ text, n }: { text: string; n: number }) {
  return (
    <View
      style={[styles.bubble, styles.member]}
      testID={`member-bubble-${n}`}
      accessible
      accessibilityLabel={`${DS.you}: ${text}`}
    >
      <Text variant="body">{text}</Text>
    </View>
  );
}

/**
 * The assistant's reply, on the left, always with the AI tag (D-TB-82). "Report" opens the report
 * sheet when the reply has a run behind it. A blocked reply is the fixed copy from the server,
 * with a small note saying why.
 */
export function AssistantBubble({
  text,
  n,
  blocked,
  testAnswer,
  onReport,
  reported,
}: {
  text: string;
  n: number;
  blocked: boolean;
  testAnswer?: string | null;
  onReport?: () => void;
  reported?: boolean;
}) {
  return (
    <View style={[styles.bubble, styles.assistant]} testID={`assistant-bubble-${n}`}>
      <View style={styles.tags}>
        <AITag />
        {testAnswer ? <Tag label={testAnswer} /> : null}
      </View>
      <Text variant="body">{text}</Text>
      {blocked ? (
        <Text variant="caption" tone="tertiary" testID={`assistant-blocked-${n}`}>
          {DS.blockedNote}
        </Text>
      ) : null}
      {onReport && !reported ? (
        <Button
          label={DS.report}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={onReport}
          accessibilityLabel={DS.reportA11y(n + 1)}
          testID={`assistant-report-${n}`}
        />
      ) : null}
      {reported ? (
        <Text variant="caption" tone="tertiary" testID={`assistant-reported-${n}`}>
          {DS.reported}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    maxWidth: '86%',
    gap: space[8],
    paddingVertical: space[8],
    paddingHorizontal: space[12],
    borderRadius: radius.tile,
  },
  member: { alignSelf: 'flex-end', backgroundColor: color.surfaceSelected },
  assistant: {
    alignSelf: 'flex-start',
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  tags: { flexDirection: 'row', gap: space[8], alignItems: 'center' },
});
