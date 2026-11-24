/*
 * ARD 06: "Why this design" for the selected concept, in the sheet (the web's concept details). The
 * lines and palette chips come from the concept payload (`why`, `palette`, from the generation
 * spec direction), never invented on the phone. "Brief made from your choices" when the run's
 * directions were made in code (`brief_source === 'controls'`), and the "Conceptual idea" chip when
 * the concept was made with What stays set to Conceptual. Nothing renders when `why` is empty
 * (concepts made before ARD 06).
 */

import type { WorkspaceConcept, WorkspaceRun } from '@tatva/contracts';
import { StyleSheet, View } from 'react-native';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { t } from './workspace-copy';
import { WsSection, WsText } from './ws-kit';

export function ConceptWhy({
  concept,
  run,
}: {
  concept: Pick<WorkspaceConcept, 'why' | 'palette' | 'preservation'>;
  run: Pick<WorkspaceRun, 'brief_source'>;
}) {
  if (concept.why.length === 0) return null;
  const total = concept.palette.length;
  return (
    <View testID="ws-why">
      <WsSection title={t('ws.canvas.why')}>
        {run.brief_source === 'controls' || concept.preservation === 'conceptual' ? (
          <View style={s.chips}>
            {run.brief_source === 'controls' ? (
              <View style={s.chip} testID="ws-why-from-choices">
                <WsText variant="caption">{t('ws.canvas.why_from_choices')}</WsText>
              </View>
            ) : null}
            {concept.preservation === 'conceptual' ? (
              <View style={s.chip} testID="ws-why-conceptual">
                <WsText variant="caption">{t('ws.stays.conceptual_label')}</WsText>
              </View>
            ) : null}
          </View>
        ) : null}
        <View style={s.lines}>
          {concept.why.map((line, i) => (
            <WsText key={`${i}-${line}`} variant="small">
              {line}
            </WsText>
          ))}
        </View>
        {total > 0 ? (
          <View style={s.palette} testID="ws-why-palette">
            {concept.palette.map((hex, i) => (
              <View
                key={`${i}-${hex}`}
                accessible
                accessibilityRole="image"
                accessibilityLabel={t('ws.canvas.palette_chip', { n: i + 1, of: total })}
                style={[s.swatch, { backgroundColor: hex }]}
              />
            ))}
          </View>
        ) : null}
      </WsSection>
    </View>
  );
}

const s = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  chip: {
    paddingHorizontal: space[8],
    paddingVertical: space[2],
    borderRadius: radius.ctl,
    backgroundColor: c.selectedBg,
  },
  lines: { gap: space[4] },
  palette: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  swatch: {
    width: space[32],
    height: space[32],
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
  },
});
