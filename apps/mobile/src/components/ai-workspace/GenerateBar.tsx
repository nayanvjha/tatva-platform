/*
 * 02-SCREEN-SPECS.md section 3.8 "Generate footer" on the phone: the full-width primary button in
 * the sheet footer, visible at every snap point, with one line under it (the reason when it cannot
 * run, else "Uses 1 of N left until <date>" from the payload, never invented). The state and its
 * order of reasons come from `generateState` in `workspace-model.ts`, the same as the web bar.
 * ARD 08: a second line when the latest run used reference pictures as words only.
 */

import { View, StyleSheet } from 'react-native';
import { space } from '@/theme';
import { wordsOnlyLine, type GenState } from './workspace-model';
import { WsButton, WsText } from './ws-kit';

export function GenerateBar({
  state,
  onPress,
  wordsOnly,
}: {
  state: GenState;
  onPress: () => void;
  /** ARD 08: the latest run's `references_as_words` ("1 reference was used as words only"). */
  wordsOnly?: number | null;
}) {
  const words = wordsOnlyLine(wordsOnly);
  return (
    <View style={s.bar} testID="ws-generate-bar">
      <WsButton
        testID="ws-generate"
        label={state.label}
        disabled={state.disabled}
        hint={state.line ?? undefined}
        onPress={onPress}
      />
      {state.line ? (
        <WsText variant="caption" tone="secondary" testID="ws-generate-line">
          {state.line}
        </WsText>
      ) : null}
      {words ? (
        <WsText variant="caption" tone="secondary" testID="ws-generate-words-only">
          {words}
        </WsText>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({ bar: { gap: space[4] } });
