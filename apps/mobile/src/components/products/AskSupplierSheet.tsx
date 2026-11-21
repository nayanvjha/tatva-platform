import { uuidV4 } from '@tatva/core';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ApiError } from '@/lib/api';
import { productsApi } from '@/lib/products';
import { space } from '@/theme';
import { Button } from '../Button';
import { Checkbox } from '../Choice';
import { BottomSheet } from '../Overlays';
import { Banner, useOffline } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { ASK_APP as A } from './copy';

/** The words for a failed ask: the hourly limit, a supplier that stopped taking questions, else retry. */
export function askError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 429) return A.limit;
    if (e.code === 'SUPPLIER_NOT_ENQUIRABLE' || e.status === 404) return A.unavailable;
  }
  return A.failed;
}

/**
 * EC-P-06 "Ask the supplier" on the phone (EC-017, D-EC-1707, D-EC-12: enquiries only, no
 * checkout). The member writes a question and ticks the consent line each time: their first name
 * and the question are shared, never their phone number. One client id per question, so a retry
 * after a dropped connection is a safe replay. Offline the send is off with its reason.
 */
export function AskSupplierSheet({
  visible,
  onClose,
  productId,
  supplierName,
}: {
  visible: boolean;
  onClose: () => void;
  productId: string;
  supplierName: string;
}) {
  const offline = useOffline();
  const [text, setText] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentId, setSentId] = useState<string | null>(null);
  // Kept across retries of the same question; a new question gets a new id.
  const clientId = useRef(uuidV4());

  const send = async () => {
    if (!text.trim()) return setError(A.needText);
    if (!consent) return setError(A.needConsent);
    setBusy(true);
    setError(null);
    try {
      const r = await productsApi.ask(productId, text.trim(), clientId.current);
      setSentId(r.enquiry.id);
      clientId.current = uuidV4();
    } catch (e) {
      setError(askError(e));
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    onClose();
    if (sentId) {
      setText('');
      setConsent(false);
      setSentId(null);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={A.title(supplierName)}
      footer={
        sentId ? (
          <Button
            label={A.open}
            onPress={() => {
              close();
              router.push(`/products/enquiries/${sentId}`);
            }}
          />
        ) : (
          <Button
            label={A.send}
            loading={busy}
            loadingLabel={A.sending}
            disabled={offline}
            reason={offline ? A.offline : undefined}
            onPress={() => void send()}
            testID="ask-send"
          />
        )
      }
    >
      {sentId ? (
        <View accessibilityLiveRegion="polite">
          <Text variant="bodyLg">{A.sent}</Text>
        </View>
      ) : (
        <View style={styles.body}>
          <TextField
            label={A.question}
            helper={A.questionHelp}
            value={text}
            onChangeText={setText}
            maxLength={2000}
            multiline
            testID="ask-text"
          />
          <Checkbox label={A.consent(supplierName)} checked={consent} onChange={setConsent} />
          {error ? <Banner tone="danger" title={error} /> : null}
        </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[16] },
});
