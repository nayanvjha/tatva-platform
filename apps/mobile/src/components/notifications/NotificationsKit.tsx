import type { Notification } from '@tatva/contracts';
import { useState } from 'react';
import { Button } from '../Button';
import { Stack } from '../Layout';
import { Text } from '../Text';
import { A19 } from './copy';
import {
  A08Sheet,
  AlwaysOnRow,
  alwaysOnLabels,
  ChoiceRow,
  NotificationRow,
  PushOffBanner,
  PushStatusRow,
  RolePromptDialog,
} from './NotificationKit';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = new Date();
const earlier = new Date(now.getTime() - 3 * 86_400_000).toISOString();

/** Sample rows from the main sheet (tatva-notifications 137 to 159). */
export const KIT_NOTICES: Notification[] = [
  {
    id: id(1101),
    event_code: 'NTF-17',
    event_group: 'messages',
    title: 'Meera Shah sent you a message.',
    body: null,
    deep_link: `/messages/${id(1)}`,
    entity_type: 'conversation',
    entity_id: id(1),
    read_at: null,
    created_at: now.toISOString(),
    stale: false,
  },
  {
    id: id(1102),
    event_code: 'NTF-10',
    event_group: 'verification',
    title: 'You are verified',
    body: 'Your profile is now visible to homeowners in Gurugram.',
    deep_link: '/pro/verification',
    entity_type: 'professional',
    entity_id: id(2),
    read_at: earlier,
    created_at: earlier,
    stale: false,
  },
  {
    id: id(1103),
    event_code: 'NTF-16',
    event_group: 'messages',
    title: 'New enquiry from Asha',
    body: null,
    deep_link: `/messages/${id(3)}`,
    entity_type: 'conversation',
    entity_id: id(3),
    read_at: null,
    created_at: earlier,
    stale: true,
  },
];

/** Notifications section of the gallery (P11, phase 6.5). */
export function NotificationsKit({ toast }: { toast: (text: string) => void }) {
  const [a08, setA08] = useState<'homeowner' | 'professional' | 'denied' | null>(null);
  const [role, setRole] = useState(false);
  const [on, setOn] = useState(true);
  return (
    <Stack gap={16}>
      <Text variant="eyebrow" tone="tertiary">
        Notifications (P11)
      </Text>
      {KIT_NOTICES.map((n) => (
        <NotificationRow key={n.id} notice={n} dualRole onPress={() => toast(n.title)} />
      ))}
      <PushOffBanner onTurnOn={() => setA08('professional')} />
      <PushStatusRow status="on" onTurnOn={() => undefined} />
      <PushStatusRow status="off" onTurnOn={() => setA08('homeowner')} />
      <PushStatusRow
        status="blocked"
        onTurnOn={() => undefined}
        onOpenSettings={() => toast(A19.openSettings)}
      />
      <ChoiceRow side="homeowner" enabled={on} onChange={setOn} />
      <ChoiceRow side="professional" enabled onChange={() => undefined} disabled="never_asked" />
      {alwaysOnLabels({ homeowner: true, professional: true }).map((l) => (
        <AlwaysOnRow key={l} label={l} onPress={() => toast(A19.lockedToast)} />
      ))}
      <Button label="A-08 homeowner" variant="secondary" onPress={() => setA08('homeowner')} />
      <Button
        label="A-08 professional"
        variant="secondary"
        onPress={() => setA08('professional')}
      />
      <Button label="A-08 denied" variant="secondary" onPress={() => setA08('denied')} />
      <Button label="Role prompt" variant="secondary" onPress={() => setRole(true)} />
      <A08Sheet
        visible={a08 !== null}
        side={a08 === 'homeowner' ? 'homeowner' : 'professional'}
        denied={a08 === 'denied'}
        onAllow={() => setA08(null)}
        onNotNow={() => setA08(null)}
        onOpenSettings={() => setA08(null)}
      />
      <RolePromptDialog
        visible={role}
        to="professional"
        onConfirm={() => setRole(false)}
        onCancel={() => setRole(false)}
      />
    </Stack>
  );
}
