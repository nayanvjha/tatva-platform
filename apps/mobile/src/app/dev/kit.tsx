import { Redirect, router } from 'expo-router';
import {
  Bell,
  Bookmark,
  House,
  Images,
  LogOut,
  MapPin,
  Settings,
  ShieldCheck,
  Trash2,
} from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Checkbox, ChoiceCard, Radio, Switch } from '@/components/Choice';
import {
  Avatar,
  Badge,
  Card,
  Divider,
  FilterChip,
  ListRow,
  RemovableChip,
  STATUS,
  StatusPill,
  Tabs,
  Tag,
  VerifiedBadge,
} from '@/components/Display';
import { EmptyState } from '@/components/EmptyState';
import { IconButton } from '@/components/IconButton';
import { Row, Stack } from '@/components/Layout';
import { BottomSheet, Dialog, useToast } from '@/components/Overlays';
import { OtpField } from '@/components/OtpField';
import { PhoneField } from '@/components/PhoneField';
import { Screen } from '@/components/Screen';
import { SearchField } from '@/components/SearchField';
import { Select } from '@/components/Select';
import { Banner, ErrorState, RestrictedNotice, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { color, space } from '@/theme';

const LOCALITIES = [
  'DLF Phase 1',
  'DLF Phase 2',
  'Golf Course Road',
  'Sohna Road',
  'Sector 56',
  'Sector 57',
  'Palam Vihar',
  'South City',
  'Sushant Lok',
].map((l) => ({ value: l, label: l }));

/**
 * P2 component kit gallery: every component with its states, for visual QA on a device.
 * Development builds only; release builds redirect home.
 */
export default function Kit() {
  const toast = useToast();
  const [name, setName] = useState('');
  const [bio, setBio] = useState('Interior designer with ten years in Gurugram apartments.');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [query, setQuery] = useState('');
  const [locality, setLocality] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const [role, setRole] = useState<'homeowner' | 'professional'>('homeowner');
  const [radio, setRadio] = useState('a');
  const [push, setPush] = useState(true);
  const [chip, setChip] = useState('all');
  const [tab, setTab] = useState<'work' | 'about'>('work');
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState(false);

  if (!__DEV__) return <Redirect href="/" />;

  return (
    <Screen eyebrow="Development only" title="Component kit">
      <Section title="Type">
        <Text variant="display">Display 32</Text>
        <Text variant="title1">Title 1, 26</Text>
        <Text variant="title2">Title 2, 21</Text>
        <Text variant="title3">Title 3, 18</Text>
        <Text variant="bodyLg">Body large 17 for reading.</Text>
        <Text variant="body">Body 15 for interface text.</Text>
        <Text variant="small" tone="secondary">
          Small 14 secondary.
        </Text>
        <Text variant="caption" tone="tertiary">
          Caption 13 tertiary.
        </Text>
        <Text variant="eyebrow" tone="tertiary">
          Eyebrow 12
        </Text>
      </Section>

      <Section title="Buttons">
        <Button label="Send enquiry" onPress={() => toast('Enquiry sent')} />
        <Button label="Send enquiry" onPress={() => undefined} loading loadingLabel="Sending" />
        <Button
          label="Send enquiry"
          onPress={() => undefined}
          disabled
          reason="Verify your phone number first."
        />
        <Button label="View profile" variant="secondary" size="md" onPress={() => undefined} />
        <Button
          label="See what was checked"
          variant="tertiary"
          size="md"
          icon={ShieldCheck}
          onPress={() => undefined}
        />
        <Button
          label="Delete project"
          variant="destructive"
          size="md"
          icon={Trash2}
          onPress={() => setDialog(true)}
        />
        <Row gap={8}>
          <IconButton icon={Bell} label="Notifications" onPress={() => undefined} />
          <IconButton icon={Bookmark} label="Save" selected onPress={() => undefined} />
          <IconButton icon={Settings} label="Settings" loading onPress={() => undefined} />
          <View style={styles.imageBack}>
            <IconButton icon={Images} label="Photos" variant="on-image" onPress={() => undefined} />
          </View>
        </Row>
      </Section>

      <Section title="Inputs">
        <TextField
          label="Your name"
          value={name}
          onChangeText={setName}
          helper="As you want professionals to see it."
          autoComplete="name"
        />
        <TextField
          label="Your name"
          value="A"
          onChangeText={() => undefined}
          error="Use at least 2 characters."
        />
        <TextField
          label="About you"
          value={bio}
          onChangeText={setBio}
          multiline
          maxLength={400}
          showCounter
          optional
        />
        <TextField label="City" value="Gurugram" readOnly onChangeText={() => undefined} />
        <PhoneField value={phone} onChangeText={setPhone} />
        <OtpField value={otp} onChangeText={setOtp} />
        <SearchField
          value={query}
          onChangeText={setQuery}
          label="Search professionals"
          placeholder="Search by name or trade"
        />
        <Select label="Locality" value={locality} onChange={setLocality} options={LOCALITIES} />
        <Select
          label="Locality"
          value={null}
          onChange={() => undefined}
          options={LOCALITIES}
          error="Choose where your home is."
        />
      </Section>

      <Section title="Choices">
        <Checkbox
          label="I have the right to share these photos"
          checked={agree}
          onChange={setAgree}
        />
        <Checkbox label="Disabled option" checked={false} onChange={() => undefined} disabled />
        <View accessibilityRole="radiogroup">
          <Radio label="Spam" selected={radio === 'a'} onSelect={() => setRadio('a')} />
          <Radio label="Abuse" selected={radio === 'b'} onSelect={() => setRadio('b')} />
        </View>
        <ChoiceCard
          title="I am a homeowner"
          description="Find and talk to verified professionals."
          selected={role === 'homeowner'}
          onSelect={() => setRole('homeowner')}
          icon={<House size={24} strokeWidth={1.5} color={color.textSecondary} />}
        />
        <ChoiceCard
          title="I am a professional"
          description="Show your verified work to homeowners."
          selected={role === 'professional'}
          onSelect={() => setRole('professional')}
        />
        <Switch label="Message notifications" value={push} onChange={setPush} />
        <Switch label="Saving a preference" value onChange={() => undefined} saving />
        <Switch label="Security notices" value onChange={() => undefined} locked />
      </Section>

      <Section title="Data display">
        <Card>
          <Row gap={12}>
            <Avatar name="Asha Kapoor" size="lg" />
            <Stack gap={4} style={styles.flex}>
              <Text variant="title3">Asha Kapoor Studio</Text>
              <VerifiedBadge compact />
              <Row gap={8} wrap>
                <Tag label="Interior design" />
                <Tag label="Sohna Road" />
              </Row>
            </Stack>
          </Row>
        </Card>
        <VerifiedBadge onPress={() => setSheet(true)} />
        <Row gap={8} wrap>
          {(
            [
              'verification.pending',
              'verification.needs_more',
              'verification.verified',
              'verification.rejected',
              'file.pending',
              'portfolio.draft',
            ] as const
          ).map((k) => {
            const s = STATUS[k]!;
            return <StatusPill key={k} tone={s.tone} icon={s.icon} label={s.label} />;
          })}
        </Row>
        <Row gap={12}>
          <Avatar name="Rahul Mehta" size="sm" />
          <Avatar name="Rahul Mehta" />
          <Avatar name="Broken Image" uri="https://invalid.example/x.jpg" />
          <Badge count={3} />
          <Badge count={120} />
          <Badge count={7} tone="neutral" />
        </Row>
        <Row gap={8} wrap>
          <FilterChip label="All" single selected={chip === 'all'} onPress={() => setChip('all')} />
          <FilterChip
            label="New enquiries"
            single
            selected={chip === 'new'}
            onPress={() => setChip('new')}
          />
          <RemovableChip label="Sohna Road" onRemove={() => toast('Filter removed')} />
        </Row>
        <Tabs
          tabs={[
            { key: 'work', label: 'Work' },
            { key: 'about', label: 'About' },
          ]}
          value={tab}
          onChange={setTab}
        />
        <View>
          <ListRow title="Notification preferences" icon={Bell} onPress={() => undefined} />
          <Divider inset />
          <ListRow
            title="Locality"
            supporting="Sohna Road"
            icon={MapPin}
            onPress={() => undefined}
          />
          <Divider inset />
          <ListRow title="Sign out" icon={LogOut} onPress={() => undefined} />
          <Divider inset />
          <ListRow title="Delete account" icon={Trash2} destructive onPress={() => undefined} />
        </View>
      </Section>

      <Section title="States">
        <Banner
          tone="info"
          title="Verification in review"
          message="We usually decide within a working day."
        />
        <Banner
          tone="warning"
          title="Needs more from you"
          message="Upload a clearer photo of your ID."
          action={
            <Button
              label="Add document"
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() => undefined}
            />
          }
        />
        <Banner
          tone="danger"
          title="Not approved"
          message="The registration number could not be found."
        />
        <Banner tone="success" title="Verified" message="Your profile is now public." />
        <RestrictedNotice kind="deletion_pending" />
        <Skeleton avatar lines={3} />
        <EmptyState
          icon={Images}
          title="Add your first project"
          body="Homeowners decide on real work. Add three or more photos of one project."
          action={<Button label="Add a project" size="md" onPress={() => undefined} />}
        />
        <ErrorState
          title="We could not load your messages"
          message="Check your connection and try again."
          code="NETWORK"
          onRetry={() => toast('Retrying')}
        />
        <ErrorState
          variant="not-available"
          title="This profile is not available"
          message="It may have been removed or is not public."
          code="NOT_FOUND"
          action={
            <Button
              label="Back to Discover"
              variant="secondary"
              size="md"
              onPress={() => router.back()}
            />
          }
        />
      </Section>

      <Section title="Overlays">
        <Button
          label="Open bottom sheet"
          variant="secondary"
          size="md"
          onPress={() => setSheet(true)}
        />
        <Button label="Open dialog" variant="secondary" size="md" onPress={() => setDialog(true)} />
        <Button
          label="Show toast with action"
          variant="secondary"
          size="md"
          onPress={() =>
            toast('Project hidden', { label: 'Undo', onPress: () => toast('Project restored') })
          }
        />
      </Section>

      <BottomSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        title="What Tatva checked"
        footer={<Button label="Done" onPress={() => setSheet(false)} />}
      >
        <ListRow
          title="Government photo ID"
          supporting="Checked on 1 October 2026"
          icon={ShieldCheck}
        />
        <ListRow title="Business proof" supporting="GST registration" icon={ShieldCheck} />
        <ListRow title="Two references" supporting="Both called" icon={ShieldCheck} />
      </BottomSheet>
      <Dialog
        visible={dialog}
        title="Delete this project?"
        body="Its photos are removed from your profile. This cannot be undone."
        confirmLabel="Delete project"
        destructive
        onConfirm={() => {
          setDialog(false);
          toast('Project deleted');
        }}
        onCancel={() => setDialog(false)}
      />
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Stack gap={16}>
      <Text variant="eyebrow" tone="tertiary">
        {title}
      </Text>
      {children}
      <Divider />
    </Stack>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  imageBack: { padding: space[4], backgroundColor: color.bgSunken, borderRadius: space[8] },
});
