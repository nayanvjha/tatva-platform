import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { BottomSheet } from '@/components/Overlays';
import { Text } from '@/components/Text';
import { PORTFOLIO_HELP } from '@/lib/portfolio';
import { space } from '@/theme';

/**
 * MVP-T27: "Photo tips", the in-app help for portfolio upload. A text button under the photo grid
 * opens a sheet with the rules in plain words; nothing is sent or saved.
 */
export function PortfolioPhotoTips() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <View style={styles.start}>
        <Button
          label={PORTFOLIO_HELP.open}
          variant="tertiary"
          size="md"
          testID="portfolio-photo-tips"
          onPress={() => setOpen(true)}
        />
      </View>
      <BottomSheet
        visible={open}
        onClose={() => setOpen(false)}
        title={PORTFOLIO_HELP.title}
        footer={
          <Button
            label={PORTFOLIO_HELP.close}
            variant="secondary"
            size="md"
            onPress={() => setOpen(false)}
          />
        }
      >
        <View style={styles.list} testID="portfolio-photo-tips-list">
          {PORTFOLIO_HELP.tips.map((tip) => (
            <Text key={tip} variant="body">
              {`• ${tip}`}
            </Text>
          ))}
        </View>
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  start: { alignSelf: 'flex-start' },
  list: { gap: space[12] },
});
