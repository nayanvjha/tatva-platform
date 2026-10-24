import { Button } from '../Button';
import { BottomSheet } from '../Overlays';
import { Banner } from '../States';
import { Text } from '../Text';
import { PHONE_NOTICE } from './copy';

/**
 * The phone number notice (MSG-015, MVP-D-084, D-P9-02): once per conversation on this device,
 * before the first message that contains a mobile number (`@tatva/core` `findPhoneNumbers`).
 * The safer choice is primary; closing the sheet counts as "Edit message". The message is sent
 * exactly as typed. Copy pending counsel; MVP-D-010 PENDING FOUNDER.
 */
export function PhoneNumberNotice({
  visible,
  onEdit,
  onSendAnyway,
}: {
  visible: boolean;
  onEdit: () => void;
  onSendAnyway: () => void;
}) {
  return (
    <BottomSheet
      visible={visible}
      onClose={onEdit}
      title={PHONE_NOTICE.title}
      footer={
        <>
          <Button label={PHONE_NOTICE.edit} onPress={onEdit} />
          <Button label={PHONE_NOTICE.send} variant="secondary" onPress={onSendAnyway} />
        </>
      }
    >
      <Text variant="body" tone="secondary">
        {PHONE_NOTICE.body}
      </Text>
    </BottomSheet>
  );
}

/** The banner fallback (the older blueprint variant), kept if the founder prefers no sheet. */
export function PhoneNumberBanner({ onSendAnyway }: { onSendAnyway: () => void }) {
  return (
    <Banner
      tone="warning"
      title={PHONE_NOTICE.title}
      message={PHONE_NOTICE.bannerBody}
      action={
        <Button
          label={PHONE_NOTICE.send}
          variant="tertiary"
          size="sm"
          onPress={onSendAnyway}
          fullWidth={false}
        />
      }
    />
  );
}
