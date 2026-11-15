import { router } from 'expo-router';
import { View } from 'react-native';
import { ListRow } from '@/components/Display';
import { BottomSheet } from '@/components/Overlays';
import { useFeatures } from '@/lib/features';
import { startChoices, type StartChoice } from '@/lib/start-choices';

export const START_COPY = {
  title: 'What would you like to design today?',
  button: 'Start designing',
} as const;

/**
 * EC-S-06 Start chooser (spec 3.1, EC-003): the start choices as a bottom sheet, from any "Start
 * designing" button. Only choices whose feature is on appear (absent, never greyed), so every row
 * opens a working first screen.
 */
export function StartChooser({
  visible,
  onClose,
  onPick = (c) => router.push(c.route),
}: {
  visible: boolean;
  onClose: () => void;
  onPick?: (choice: StartChoice) => void;
}) {
  const choices = startChoices(useFeatures());
  return (
    <BottomSheet visible={visible} onClose={onClose} title={START_COPY.title}>
      <View accessibilityRole="list">
        {choices.map((c) => (
          <ListRow
            key={c.id}
            title={c.title}
            supporting={c.body}
            testID={`start-${c.id}`}
            onPress={() => {
              onClose();
              onPick(c);
            }}
          />
        ))}
      </View>
    </BottomSheet>
  );
}
