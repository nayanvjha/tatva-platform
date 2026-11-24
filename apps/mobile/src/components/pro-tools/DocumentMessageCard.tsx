import type { DocumentCardPayload } from '@tatva/contracts';
import { Icon, type IconName } from '@tatva/icons/native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AITag } from '@/components/ai/AITag';
import { BottomSheet } from '@/components/Overlays';
import { Text } from '@/components/Text';
import { formatDay } from '@/lib/dates';
import { rupees } from '@/lib/pro-tools';
import { color, radius, size, space } from '@/theme';
import { DOC_CARD } from './copy';
import { DocumentView } from './DocumentView';

const ICON: Record<DocumentCardPayload['tool'], IconName> = {
  client_brief: 'document',
  quotation: 'view-list',
  client_update: 'comment',
};

/**
 * The `document` card in M-02 (TB-11, 67.4, D-TB-104): a snapshot frozen at send. The quotation card is
 * labelled "Draft quotation from {business}" and shows the professional's total; "Open" shows the
 * read-only document with the author line. There is no accept, pay or approve control anywhere. A
 * report goes through the thread's message menu (long press), as for a text bubble.
 */
export function DocumentMessageCard({
  doc,
  mine,
  time,
  hidden,
  onLongPress,
}: {
  doc: DocumentCardPayload;
  mine: boolean;
  time: string;
  hidden?: boolean;
  onLongPress?: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (hidden) {
    return (
      <View style={[styles.card, mine && styles.mine]}>
        <Text variant="small" tone="secondary">
          {DOC_CARD.hidden}
        </Text>
      </View>
    );
  }
  const glyph = ICON[doc.tool];
  const business = doc.business_name ?? doc.author_name;
  const heading = doc.tool === 'quotation' ? DOC_CARD.quotationTitle(business) : doc.title;
  const caption =
    doc.tool === 'quotation'
      ? [
          doc.title,
          doc.body.valid_until
            ? DOC_CARD.validUntil(formatDay(`${doc.body.valid_until}T00:00:00.000Z`))
            : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : doc.version > 1
        ? DOC_CARD.version(doc.version)
        : null;
  const byline = DOC_CARD.byline(doc.author_name, doc.business_name, formatDay(doc.sent_at));
  return (
    <>
      <Pressable
        testID="document-card"
        accessibilityRole="button"
        accessibilityLabel={`${heading}. ${DOC_CARD.open}`}
        onPress={() => setOpen(true)}
        onLongPress={onLongPress}
        style={({ pressed }) => [styles.card, mine && styles.mine, pressed && styles.pressed]}
      >
        <View style={styles.head}>
          <Icon name={glyph} size={size.iconMd} color={color.textPrimary} />
          <Text variant="label" style={styles.flex}>
            {heading}
          </Text>
        </View>
        {caption ? (
          <Text variant="small" tone="secondary">
            {caption}
          </Text>
        ) : null}
        {doc.tool === 'quotation' ? (
          <Text variant="small">
            {DOC_CARD.totalLine(rupees(doc.totals.total_paise), doc.body.gst_mode)}
          </Text>
        ) : null}
        {doc.made_with_ai ? <AITag /> : null}
        <Text variant="small" style={styles.link}>
          {DOC_CARD.open}
        </Text>
        <Text variant="caption" tone="tertiary">
          {time}
        </Text>
      </Pressable>
      <BottomSheet visible={open} onClose={() => setOpen(false)} title={heading}>
        <ScrollView>
          <View style={styles.sheet} testID="document-card-view">
            <Text variant="caption" tone="secondary">
              {byline}
            </Text>
            {doc.made_with_ai ? <AITag /> : null}
            {doc.tool === 'quotation' ? (
              <DocumentView tool="quotation" body={doc.body} totals={doc.totals} />
            ) : doc.tool === 'client_brief' ? (
              <DocumentView tool="client_brief" body={doc.body} />
            ) : (
              <DocumentView tool="client_update" body={doc.body} />
            )}
          </View>
        </ScrollView>
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space[8],
    padding: space[16],
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
    maxWidth: 320,
    alignSelf: 'flex-start',
  },
  mine: { alignSelf: 'flex-end' },
  pressed: { backgroundColor: color.bgSunken },
  head: { flexDirection: 'row', gap: space[8], alignItems: 'center' },
  flex: { flex: 1 },
  link: { color: color.textLink },
  sheet: { gap: space[16] },
});
