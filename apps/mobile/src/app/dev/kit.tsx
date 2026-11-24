import { Redirect, router } from 'expo-router';
import { Icon } from '@tatva/icons/native';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { AppBar } from '@/components/AppBar';
import { cartAction } from '@/components/CartAction';
import { Button } from '@/components/Button';
import { Checkbox, ChoiceCard, Radio, Switch } from '@/components/Choice';
import {
  Avatar,
  Badge,
  Card,
  Disclosure,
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
import { IconGallery } from '@/components/IconGallery';
import { VerificationChip } from '@/components/verification/VerificationChip';
import { IconButton } from '@/components/IconButton';
import { ImageGrid, type GridPhoto } from '@/components/ImageGrid';
import { ImageViewer } from '@/components/ImageViewer';
import { Row, Stack } from '@/components/Layout';
import { BottomSheet, Dialog, useToast } from '@/components/Overlays';
import { OtpField, type OtpState } from '@/components/OtpField';
import { PhoneField } from '@/components/PhoneField';
import {
  cardMeta,
  PortfolioCard,
  PublicPortfolioCard,
  type OwnerCardStatus,
} from '@/components/PortfolioCard';
import { ProgressSteps, Timeline } from '@/components/ProgressSteps';
import { Screen } from '@/components/Screen';
import { SearchField } from '@/components/SearchField';
import { Select } from '@/components/Select';
import { Banner, ErrorState, RestrictedNotice, Skeleton } from '@/components/States';
import { Stepper } from '@/components/Stepper';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { UploadRow, type UploadRowState } from '@/components/UploadRow';
import { DiscoveryKit } from '@/components/discovery/DiscoveryKit';
import { MessagingKit } from '@/components/messaging/MessagingKit';
import { AiKit } from '@/components/ai/AiKit';
import { CanvasKit } from '@/components/canvas/CanvasKit';
import { EditorKit } from '@/components/editor/EditorKit';
import { NotificationsKit } from '@/components/notifications/NotificationsKit';
import { SafetyKit } from '@/components/safety/SafetyKit';
import { VerificationKit } from '@/components/verification/VerificationKit';
import { color, size, space } from '@/theme';
import roleHomeowner from '../../../assets/role-homeowner.jpg';
import roleProfessional from '../../../assets/role-professional.jpg';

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

const OTP_STATES: { state: OtpState; value: string; message?: string }[] = [
  { state: 'default', value: '' },
  { state: 'default', value: '482913' },
  { state: 'verifying', value: '482913' },
  { state: 'invalid', value: '482913', message: 'That code is not right. You have 3 tries left.' },
  { state: 'expired', value: '482913' },
  { state: 'locked', value: '', message: 'Too many tries. You can try again in 14:59.' },
  { state: 'success', value: '482913' },
];

const UPLOAD_BASE = { progress: 0, fileId: null, previewUri: null, message: null };
const UPLOADS: UploadRowState[] = [
  { ...UPLOAD_BASE, phase: 'queued', size: 4_404_019 },
  { ...UPLOAD_BASE, phase: 'uploading', progress: 0.64, size: 4_404_019 },
  { ...UPLOAD_BASE, phase: 'too_large', size: 23_488_102 },
  { ...UPLOAD_BASE, phase: 'wrong_type', size: 1_200_000 },
  { ...UPLOAD_BASE, phase: 'held', size: 2_100_000 },
  { ...UPLOAD_BASE, phase: 'stopped', size: 2_516_582 },
  { ...UPLOAD_BASE, phase: 'removed', size: null },
];

const PHOTO = Image.resolveAssetSource(roleProfessional).uri;
const PHOTO_2 = Image.resolveAssetSource(roleHomeowner).uri;
const KIT_TITLE = 'Living room, DLF Phase 3';

/** Every in-tile state (media-upload "UploadRow / In-tile form, 11 states"), in sheet order. */
const TILES: GridPhoto[] = [
  { key: 'queued', phase: 'queued', uri: PHOTO_2 },
  { key: 'preparing', phase: 'preparing', uri: PHOTO },
  { key: 'uploading', phase: 'uploading', uri: PHOTO_2, progress: 0.68 },
  { key: 'checking', phase: 'checking', uri: null },
  { key: 'ready', phase: 'ready', uri: PHOTO, cover: true },
  { key: 'failed', phase: 'failed', uri: PHOTO_2 },
  { key: 'stopped', phase: 'stopped', uri: PHOTO },
  { key: 'too_large', phase: 'too_large' },
  { key: 'wrong_type', phase: 'wrong_type' },
  { key: 'held', phase: 'held', uri: PHOTO_2 },
  { key: 'removed', phase: 'removed' },
  { key: 'slow', phase: 'uploading', uri: PHOTO, progress: 0.12, slow: true },
];

const CARDS: { status: OwnerCardStatus; title: string; meta: string; n: number; extra?: string }[] =
  [
    {
      status: 'published',
      title: 'Modular kitchen, Sector 56',
      meta: cardMeta('Kitchen', 'Sector 56', 2026),
      n: 8,
      extra: '1 photo held for review',
    },
    {
      status: 'published_not_public',
      title: 'Living room, DLF Phase 3',
      meta: cardMeta(null, 'DLF Phase 3', 2026),
      n: 4,
    },
    {
      status: 'draft',
      title: '3 BHK builder floor, Sushant Lok',
      meta: cardMeta(null, 'Sushant Lok', 2026),
      n: 12,
      extra: '2 being checked',
    },
    { status: 'hidden', title: 'Wardrobes, Golf Course Road', meta: '2025', n: 5 },
    { status: 'held_for_review', title: 'Master bedroom, Sector 54', meta: '2025', n: 6 },
    { status: 'removed', title: 'Villa lobby, Nirvana Country', meta: '2024', n: 7 },
    {
      status: 'draft',
      title: 'Guest bathroom, Sector 57',
      meta: cardMeta('Sector 57', 2026),
      n: 0,
    },
  ];

/**
 * P2 component kit gallery: every component with its states, for visual QA on a device.
 * Development builds only; release builds redirect home. P2.3 adds the AppBar, ProgressSteps,
 * Timeline, Stepper and every state the 6 Oct 2026 design kit draws.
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
  const [years, setYears] = useState<number | null>(8);
  const [team, setTeam] = useState<number | null>(1);
  const [saved, setSaved] = useState(false);
  const [banner, setBanner] = useState(true);
  const [lastPhoto, setLastPhoto] = useState(false);
  const [viewer, setViewer] = useState(false);
  const [gridOff, setGridOff] = useState(false);

  if (!__DEV__) return <Redirect href="/" />;

  return (
    <Screen
      eyebrow="Development only"
      title="Component kit"
      appBar={{
        variant: 'root',
        actions: [
          { icon: 'search' as const, label: 'Search', onPress: () => toast('Search') },
          {
            icon: 'notifications' as const,
            label: 'Notifications, 3 unread',
            badge: 3,
            onPress: () => undefined,
          },
        ],
      }}
    >
      <Section title="Icons">
        <IconGallery />
      </Section>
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

      <Section title="App bar">
        <View style={styles.frame}>
          <AppBar
            variant="root"
            actions={[
              cartAction(2, () => toast('Cart')),
              { icon: 'notifications' as const, label: 'Notifications', onPress: () => undefined },
            ].filter((a) => a !== null)}
          />
        </View>
        <View style={styles.frame}>
          {/* Cart above nine lines reads "9+" (70.5, D-70-6); A6 wires the real count. */}
          <AppBar
            variant="root"
            actions={[cartAction(12, () => toast('Cart'))].filter((a) => a !== null)}
          />
        </View>
        <View style={styles.frame}>
          {/* Professional root (D-70-2): avatar leading, the chip after it until verified. */}
          <AppBar
            variant="root"
            avatar={<Avatar name="Kavya Rao" size="sm" />}
            status={<VerificationChip state="pending" compact={false} onPress={() => undefined} />}
            actions={[
              { icon: 'notifications' as const, label: 'Notifications', onPress: () => undefined },
            ]}
          />
        </View>
        <View style={styles.frame}>
          <AppBar variant="back" title="Edit profile" onBack={() => toast('Back')} />
        </View>
        <View style={styles.frame}>
          <AppBar
            variant="modal"
            title="Add a project"
            onClose={() => toast('Closed')}
            action={{ label: 'Save', onPress: () => toast('Saved') }}
          />
        </View>
        <View style={styles.frame}>
          <AppBar
            variant="back"
            scrolled
            title="Three-bedroom apartment on Golf Course Road, Sector 56"
            onBack={() => undefined}
            actions={[{ icon: 'more' as const, label: 'More options', onPress: () => undefined }]}
          />
        </View>
        <View style={styles.frame}>
          <AppBar
            variant="back"
            onBack={() => undefined}
            title={<ProgressSteps step={3} total={7} label="Service area" />}
          />
        </View>
      </Section>

      <Section title="Progress">
        <ProgressSteps step={1} total={7} label="Professional intro" />
        <ProgressSteps step={4} total={7} label="Services" />
        <ProgressSteps step={7} total={7} label="Profile preview" />
        <Timeline
          steps={[
            { state: 'done', title: 'Documents received', detail: 'Thu 2 Oct 2026' },
            { state: 'current', title: 'In review', detail: 'Started Fri 3 Oct 2026' },
            { state: 'upcoming', title: 'Decision', detail: 'Not yet' },
          ]}
        />
        <Timeline
          steps={[
            { state: 'done', title: 'Documents received', detail: 'Thu 2 Oct 2026' },
            {
              state: 'blocked',
              title: 'Needs more from you',
              detail: 'Mon 6 Oct 2026. Your business proof needs a new copy.',
            },
            { state: 'upcoming', title: 'Decision', detail: 'Not yet' },
          ]}
        />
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
          icon="verified"
          onPress={() => undefined}
        />
        <Button
          label="Delete project"
          variant="destructive"
          size="md"
          icon="delete"
          onPress={() => setDialog(true)}
        />
        <Row gap={8} wrap>
          <IconButton icon="more" label="More options" onPress={() => undefined} />
          <IconButton
            icon="notifications"
            label="Notifications, 3 unread"
            badge={3}
            onPress={() => undefined}
          />
          <IconButton
            icon={saved ? 'saved' : 'save'}
            label={saved ? 'Saved to a board' : 'Save to a board'}
            selected={saved}
            onPress={() => setSaved((s) => !s)}
          />
          <IconButton icon="settings" label="Settings" loading onPress={() => undefined} />
          <IconButton icon="more" label="More options" disabled onPress={() => undefined} />
          <IconButton
            icon="arrow-up"
            label="Send message"
            variant="filled"
            iconSize={20}
            onPress={() => undefined}
          />
          <IconButton
            icon="arrow-up"
            label="Send message"
            variant="filled"
            iconSize={20}
            disabled
            onPress={() => undefined}
          />
          <View style={styles.imageBack}>
            <IconButton
              icon="gallery"
              label="Photos"
              variant="on-image"
              onPress={() => undefined}
            />
          </View>
        </Row>
      </Section>

      <Section title="Text fields">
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
          error="Enter your name as you want professionals to see it."
        />
        <TextField
          label="Call link"
          value="https://meet.google.com/kzr-pfhd-wqe"
          onChangeText={() => undefined}
          status="validating"
          helper="Checking the link"
        />
        <TextField
          label="Call link"
          value="https://meet.google.com/kzr-pfhd-wqe"
          onChangeText={() => undefined}
          status="success"
          helper="This link can be shared."
        />
        <TextField
          label="Call link"
          value=""
          placeholder="Paste a meeting link"
          onChangeText={() => undefined}
          helper="Google Meet or Zoom links only."
          action={{ label: 'Paste', onPress: () => toast('Pasted') }}
        />
        <TextField
          label="Call link"
          value="https://meet.google.com/kzr"
          onChangeText={() => undefined}
          action={{ label: 'Clear link', icon: 'link' as const, onPress: () => undefined }}
        />
        <TextField
          label="Business name"
          value="Studio Aangan"
          disabled
          onChangeText={() => undefined}
          helper="Locked while your documents are in review."
        />
        <TextField
          label="Category key"
          value="interior-designer"
          readOnly
          onChangeText={() => undefined}
          helper="Set when the category was created."
        />
        <TextField
          label="About your practice"
          value={bio}
          onChangeText={setBio}
          multiline
          maxLength={400}
          showCounter
          optional
          helper="For example: what you do best and where you work."
        />
      </Section>

      <Section title="Phone and code">
        <PhoneField
          value={phone}
          onChangeText={setPhone}
          helper="We will send a 6-digit code by SMS."
        />
        <PhoneField
          value="987654321"
          onChangeText={() => undefined}
          error="Enter all 10 digits of your mobile number."
        />
        <PhoneField value="9876543210" onChangeText={() => undefined} disabled />
        <OtpField value={otp} onChangeText={setOtp} />
        {OTP_STATES.map((o, i) => (
          <OtpField
            key={i}
            value={o.value}
            onChangeText={() => undefined}
            state={o.state}
            message={o.message}
          />
        ))}
      </Section>

      <Section title="Select, search, stepper">
        <SearchField
          value={query}
          onChangeText={setQuery}
          label="Search professionals"
          placeholder="Search by name, category or service"
          onFilters={() => toast('Filters')}
          filterCount={2}
        />
        <SearchField
          value=""
          onChangeText={() => undefined}
          label="Search professionals"
          placeholder="Search by name, category or service"
          disabled
          disabledReason="You are offline. Connect to search."
          onFilters={() => undefined}
        />
        <Select label="Locality" value={locality} onChange={setLocality} options={LOCALITIES} />
        <Select
          label="Locality"
          value={null}
          onChange={() => undefined}
          options={LOCALITIES}
          error="Choose where your home is."
        />
        <Select
          label="Locality"
          value={null}
          onChange={() => undefined}
          options={LOCALITIES}
          disabled
          helper="Choose a city first."
        />
        <Stepper
          label="Years of experience"
          noun="years"
          value={years}
          onChange={setYears}
          max={60}
        />
        <Stepper
          label="Team size"
          noun="team size"
          value={team}
          onChange={setTeam}
          min={1}
          max={500}
          helper="Include yourself."
        />
        <Stepper
          label="Years of experience"
          noun="years"
          value={140}
          onChange={() => undefined}
          max={60}
          error="Enter a number from 0 to 60."
        />
        <Stepper
          label="Years of experience"
          noun="years"
          value={9}
          onChange={() => undefined}
          disabled
          helper="Locked while your documents are in review."
        />
      </Section>

      <Section title="Choices">
        <Checkbox
          label="I have the right to share these photos"
          checked={agree}
          onChange={setAgree}
        />
        <Checkbox label="All services" checked="mixed" onChange={() => undefined} />
        <Checkbox
          label="Home automation"
          checked={false}
          onChange={() => undefined}
          disabled
          reason="Not offered in your category."
        />
        <View accessibilityRole="radiogroup">
          <Radio label="Builder floor" selected={radio === 'a'} onSelect={() => setRadio('a')} />
          <Radio label="Apartment" selected={radio === 'b'} onSelect={() => setRadio('b')} />
          <Radio
            label="Villa"
            selected={false}
            onSelect={() => undefined}
            disabled
            reason="Not available in this locality."
          />
        </View>
        <ChoiceCard
          title="I am planning work on my home"
          description="Find and message verified professionals."
          selected={role === 'homeowner'}
          onSelect={() => setRole('homeowner')}
          icon={<Icon name="home" size={24} color={color.textSecondary} />}
        />
        <ChoiceCard
          title="I am a professional"
          description="Show your work and receive enquiries."
          selected={false}
          onSelect={() => undefined}
          disabled
          reason="Professional sign-up opens in Gurugram first."
        />
        <Row gap={12} align="stretch">
          <ChoiceCard
            title="Planning my home"
            description="Find verified professionals."
            image={roleHomeowner}
            selected={role === 'homeowner'}
            onSelect={() => setRole('homeowner')}
          />
          <ChoiceCard
            title="I am a professional"
            description="Show your work."
            image={roleProfessional}
            selected={role === 'professional'}
            onSelect={() => setRole('professional')}
          />
        </Row>
        <Switch label="New messages" value={push} onChange={setPush} />
        <Switch label="Saving a preference" value onChange={() => undefined} saving />
        <Switch label="Security notices" value onChange={() => undefined} locked />
        <Switch
          label="New messages"
          value={false}
          onChange={() => undefined}
          disabled
          disabledReason="You are offline. Connect to change this."
        />
        <Switch
          label="Verification updates"
          value={false}
          onChange={() => undefined}
          error="We could not save this. Check your connection and try again."
        />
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
          {Object.keys(STATUS).map((k) => {
            const s = STATUS[k]!;
            return <StatusPill key={k} tone={s.tone} icon={s.icon} label={s.label} />;
          })}
        </Row>
        <Row gap={12} wrap>
          <Avatar name="Rahul Mehta" size="xs" />
          <Avatar name="Rahul Mehta" size="sm" />
          <Avatar name="Rahul Mehta" />
          <Avatar name="Rahul Mehta" size="lg" />
          <Avatar name="Rahul Mehta" size="xl" />
          <Avatar name="Loading" size="lg" loading />
          <Avatar name="Broken Image" uri="https://invalid.example/x.jpg" />
        </Row>
        <Row gap={12}>
          <Badge count={3} />
          <Badge count={12} />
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
          <ListRow
            title="Notification preferences"
            icon="notifications"
            badge={3}
            onPress={() => undefined}
          />
          <Divider inset />
          <ListRow
            title="Locality"
            supporting="Sohna Road"
            icon="location"
            onPress={() => undefined}
          />
          <Divider inset />
          <ListRow title="App version" value="1.0.0" />
          <Divider inset />
          <ListRow
            title="Switch to professional"
            icon="sign-out"
            disabled
            disabledReason="You are offline. Connect to switch."
            onPress={() => undefined}
          />
          <Divider inset />
          <ListRow title="Delete account" icon="delete" destructive onPress={() => undefined} />
        </View>
        <View>
          <Divider />
          <Disclosure title="What we collect">
            <Text variant="small" tone="secondary">
              [Counsel text: what we collect. Not final.]
            </Text>
          </Disclosure>
          <Divider />
          <Disclosure title="Why we collect it">
            <Text variant="small" tone="secondary">
              [Counsel text: why we collect it. Not final.]
            </Text>
          </Disclosure>
          <Divider />
        </View>
        <View>
          {UPLOADS.map((u, i) => (
            <UploadRow
              key={i}
              state={u}
              label="Kitchen photo"
              onCancel={() => undefined}
              onRetry={() => undefined}
              onRemove={() => undefined}
            />
          ))}
        </View>
      </Section>

      <Section title="Portfolio">
        <Text variant="small" tone="secondary">
          ImageGrid, edit: every in-tile state, then the slow-connection caption.
        </Text>
        <ImageGrid
          title={KIT_TITLE}
          photos={TILES}
          add={{
            onPress: () => toast('Add photos'),
            disabled: gridOff,
            reason: gridOff ? 'Connect to the internet to upload.' : null,
          }}
          onCancel={(k) => toast(`Cancel ${k}`)}
          onRetry={(k) => toast(`Try again ${k}`)}
          onRemove={(k) => toast(`Remove ${k}`)}
          onMore={(k) => toast(`More options ${k}`)}
        />
        <Button
          label={gridOff ? 'Enable the Add tile' : 'Disable the Add tile with its reason'}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={() => setGridOff((v) => !v)}
        />
        <Text variant="small" tone="secondary">
          P-05: one photo and the dashed targets.
        </Text>
        <ImageGrid
          title={KIT_TITLE}
          photos={[{ key: 'p1', phase: 'ready', uri: PHOTO, cover: true }]}
          add={{ onPress: () => toast('Add photos') }}
          placeholders={3}
          onMore={() => toast('Photo actions')}
        />
        <Text variant="small" tone="secondary">
          View mode (tap a photo), cropped 1:1 on the second, and loading.
        </Text>
        <ImageGrid
          mode="view"
          title={KIT_TITLE}
          photos={[
            {
              key: 'v1',
              phase: 'ready',
              uri: PHOTO,
              caption: 'Teak panelling with a recessed niche',
            },
            {
              key: 'v2',
              phase: 'ready',
              uri: PHOTO_2,
              crop: { x: 0.25, y: 0, w: 0.5, h: 0.75, aspect: '1:1' },
            },
            { key: 'v3', phase: 'ready', uri: PHOTO },
          ]}
        />
        <ImageGrid title={KIT_TITLE} photos={[]} loading />
        <Button
          label="Open the viewer with a broken photo"
          variant="secondary"
          size="md"
          onPress={() => setViewer(true)}
        />
        <Text variant="small" tone="secondary">
          PortfolioCard, owner: every status, a project with no photo.
        </Text>
        {CARDS.map((c) => (
          <PortfolioCard
            key={`${c.status}-${c.title}`}
            title={c.title}
            meta={c.meta}
            photoCount={c.n}
            status={c.status}
            coverUri={c.n ? PHOTO : null}
            extra={c.extra}
            onPress={() => toast(`Open ${c.title}`)}
            onMore={() => toast(`More actions for ${c.title}`)}
            onContactSupport={() => toast('Contact support')}
          />
        ))}
        <Text variant="small" tone="secondary">
          PortfolioCard, public (minimal): default and image failed.
        </Text>
        <PublicPortfolioCard
          title="Kitchen and dining, Sector 56"
          meta={cardMeta('Kitchen', 'Sector 56', 2026)}
          photoCount={8}
          coverUri={PHOTO}
          onPress={() => toast('Open project')}
        />
        <PublicPortfolioCard
          title="Living room, Golf Course Road"
          meta={cardMeta('Living room', 'Golf Course Road', 2026)}
          photoCount={6}
          coverUri="file:///missing.jpg"
        />
        <Button
          label="Dialog with a third action"
          variant="secondary"
          size="md"
          onPress={() => setLastPhoto(true)}
        />
      </Section>

      <Section title="States">
        <Banner
          tone="info"
          title="Your documents are in review"
          message="We will tell you when there is a decision."
        />
        <Banner
          tone="warning"
          title="Needs more from you"
          message="Your business proof is hard to read."
          action={
            <Button
              label="Upload a new copy"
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
          message="We could not confirm your business proof."
        />
        <Banner
          tone="success"
          title="Your profile is public"
          message="Homeowners in Gurugram can now find you."
        />
        {banner ? (
          <Banner
            tone="neutral"
            title="Your draft is saved on this phone"
            message="Publish it when the photos are ready."
            onDismiss={() => setBanner(false)}
          />
        ) : null}
        <RestrictedNotice kind="deletion_pending" />
        <Skeleton avatar lines={3} />
        <Skeleton preset="card" />
        <Skeleton preset="image" />
        <Skeleton preset="row" />
        <EmptyState
          icon="gallery"
          title="Add your first project"
          body="Homeowners look at finished work first. Add at least 3 photos of one project."
          action={<Button label="Add a project" size="md" onPress={() => undefined} />}
        />
        <ErrorState
          title="We could not load your messages"
          message="Check your connection and try again."
          code="MSG_LOAD_FAILED"
          onRetry={() => toast('Retrying')}
        />
        <ErrorState
          title="We could not load your messages"
          message="Check your connection and try again."
          code="MSG_LOAD_FAILED"
          retrying
          onRetry={() => undefined}
        />
        <ErrorState
          variant="page"
          title="We could not load this project"
          message="Check your connection and try again."
          code="PROJECT_LOAD_FAILED"
          onRetry={() => undefined}
        />
        <ErrorState
          variant="not-available"
          title="This profile is not available"
          message="Go back to Discover to find verified professionals."
          code="NOT_AVAILABLE"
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

      <VerificationKit toast={(t) => toast(t)} />
      <Divider />

      <DiscoveryKit toast={(t) => toast(t)} />
      <MessagingKit toast={(t) => toast(t)} />
      <SafetyKit toast={(t) => toast(t)} />
      <NotificationsKit toast={(t) => toast(t)} />
      <Divider />

      <Section title="Canvas and boards">
        <CanvasKit toast={(t) => toast(t)} />
      </Section>

      <Section title="Board editor">
        <EditorKit />
      </Section>

      <Section title="AI">
        <AiKit toast={(t) => toast(t)} />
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
          icon="verified"
        />
        <ListRow title="Business proof" supporting="GST registration" icon="verified" />
        <ListRow title="Two references" supporting="Both called" icon="verified" />
      </BottomSheet>
      <ImageViewer
        visible={viewer}
        index={0}
        onClose={() => setViewer(false)}
        images={[
          {
            key: 'ok',
            uri: PHOTO,
            alt: `${KIT_TITLE}, photo 1 of 2`,
            caption: 'Lounge from the entry.',
          },
          { key: 'broken', uri: 'file:///missing.jpg', alt: `${KIT_TITLE}, photo 2 of 2` },
        ]}
      />
      <Dialog
        visible={lastPhoto}
        title="This is the last photo homeowners can see"
        body="Hide the project or save it as a draft to remove it."
        confirmLabel="Hide project"
        secondary={{
          label: 'Save as draft',
          onPress: () => {
            setLastPhoto(false);
            toast('Saved as a draft');
          },
        }}
        onConfirm={() => {
          setLastPhoto(false);
          toast('Project hidden');
        }}
        onCancel={() => setLastPhoto(false)}
      />
      <Dialog
        visible={dialog}
        title="Delete this project?"
        body="The project and its photos will be removed from your profile. This cannot be undone."
        confirmLabel="Delete project"
        submittingLabel="Deleting project"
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
  frame: { borderWidth: size.hairline, borderColor: color.borderSubtle, borderRadius: space[12] },
});
