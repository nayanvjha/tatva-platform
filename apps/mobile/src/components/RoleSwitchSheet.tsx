import { Me, RoleAddResult, type UserRole } from '@tatva/contracts';
import { router } from 'expo-router';
import { House, UserRound } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useIsOffline } from '@/lib/connection';
import { unsavedChanges } from '@/lib/unsaved';
import { motion } from '@/theme';
import { Button } from './Button';
import { Radio } from './Choice';
import { ListRow, STATUS, StatusPill } from './Display';
import { BottomSheet, Dialog, Toast, useToast } from './Overlays';
import { Banner } from './States';
import { Text } from './Text';

const LABEL: Record<UserRole, string> = { homeowner: 'Homeowner', professional: 'Professional' };
const SWITCH_FAILED = "We couldn't switch roles. Try again.";

/** The verification pill on the Professional row. Never a negative badge (A-07 rationale). */
export function verificationPill(status: string | null | undefined) {
  if (!status || status === 'not_started' || status === 'rejected') return null;
  const s = STATUS[`verification.${status}`];
  return s ? <StatusPill tone={s.tone} icon={s.icon} label={s.label} /> : null;
}

/**
 * A-07 Role switch sheet (account sheet): "Viewing as", the current role checked with "Current"
 * (or the business name), select the other role, then confirm with a button that names it
 * ("Switch to Professional", "Switching"). No switch without confirmation. Failure keeps the sheet
 * open with a Toast above it; offline the button is off with "Connect to switch."; a 403 role
 * not held removes the row and explains. Unsaved input elsewhere asks first. A single-role
 * account sees "Join as a professional" (opens P-01) or "Add homeowner role" (goes to Home).
 * From 768 wide the sheet is a centred panel.
 */
export function RoleSwitchSheet({
  visible,
  onClose,
  me,
  businessName,
}: {
  visible: boolean;
  onClose: () => void;
  me: Me;
  /** The professional's business name, when known (only readable while viewing as one). */
  businessName?: string | null;
}) {
  const { signIn, setMe } = useAuth();
  const toast = useToast();
  const offline = useIsOffline();
  const active: UserRole = me.active_role ?? 'homeowner';
  const other: UserRole = active === 'homeowner' ? 'professional' : 'homeowner';
  const [notHeld, setNotHeld] = useState(false);
  const dual = me.roles.includes(other) && !notHeld;
  const [selected, setSelected] = useState<UserRole>(active);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState<string | null>(null);

  // Each opening starts from the current role.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setSelected(active);
      setFailed(false);
      setNotHeld(false);
    }
  }

  useEffect(() => {
    if (!failed) return;
    AccessibilityInfo.announceForAccessibility(SWITCH_FAILED);
    const t = setTimeout(() => setFailed(false), motion.toast);
    return () => clearTimeout(t);
  }, [failed]);

  async function switchTo(role: UserRole) {
    setBusy(true);
    setFailed(false);
    try {
      setMe(await api.request('/me/active-role', { method: 'PATCH', body: { role }, schema: Me }));
      onClose();
      toast(`Now viewing as ${LABEL[role]}`);
      router.replace('/home');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ROLE_NOT_HELD') setNotHeld(true);
      else setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  function confirmSwitch() {
    const body = unsavedChanges();
    if (body) {
      setConfirmDiscard(body);
      return;
    }
    void switchTo(selected);
  }

  /** Adds the other role and moves into it: P-01 for a new professional, Home for a homeowner. */
  async function addOther() {
    setBusy(true);
    setFailed(false);
    try {
      const added = await api.request('/me/roles', {
        method: 'PATCH',
        body: { add: other },
        schema: RoleAddResult,
      });
      await signIn(added.session.token, added.user);
      setMe(
        await api.request('/me/active-role', {
          method: 'PATCH',
          body: { role: other },
          schema: Me,
        }),
      );
      onClose();
      if (other === 'professional') {
        router.push('/onboarding/pro');
      } else {
        toast('Now viewing as Homeowner');
        router.replace('/home');
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const proPill = verificationPill(me.professional?.verification_status);
  const proSub = businessName ?? undefined;
  const homeownerSide = active === 'homeowner';

  const rows = dual ? (
    <View accessibilityRole="radiogroup" accessibilityLabel="Viewing as">
      {(homeownerSide
        ? (['homeowner', 'professional'] as const)
        : (['professional', 'homeowner'] as const)
      ).map((role) => (
        <Radio
          key={role}
          label={LABEL[role]}
          selected={selected === role}
          onSelect={() => setSelected(role)}
          disabled={busy}
          description={
            role === 'professional'
              ? proSub
              : homeownerSide
                ? 'Current'
                : 'Find and message professionals'
          }
          trailing={role === 'professional' ? proPill : undefined}
        />
      ))}
    </View>
  ) : (
    <>
      <Radio
        label={LABEL[active]}
        selected
        onSelect={() => undefined}
        description={active === 'professional' ? proSub : undefined}
        trailing={active === 'professional' ? proPill : undefined}
      />
      {notHeld ? (
        <Banner
          tone="info"
          title={
            other === 'professional'
              ? "You don't have a professional profile yet. Add one to switch."
              : "You don't have a homeowner profile yet. Add one to switch."
          }
        />
      ) : null}
      {other === 'professional' ? (
        <ListRow
          title="Join as a professional"
          supporting="Set up a profile, add a project and send documents for verification."
          icon={UserRound}
        />
      ) : (
        <ListRow
          title="Add homeowner role"
          supporting="Browse and message professionals with the same phone number."
          icon={House}
        />
      )}
    </>
  );

  const footer = dual ? (
    <Button
      label={`Switch to ${LABEL[other]}`}
      loading={busy}
      loadingLabel="Switching"
      disabled={selected === active || offline}
      reason={offline ? 'Connect to switch.' : undefined}
      onPress={confirmSwitch}
    />
  ) : (
    <Button
      label={other === 'professional' ? 'Join as a professional' : 'Add homeowner role'}
      loading={busy}
      disabled={offline}
      reason={offline ? 'Connect to switch.' : undefined}
      onPress={() => void addOther()}
    />
  );

  return (
    <>
      <BottomSheet
        visible={visible && confirmDiscard === null}
        onClose={onClose}
        title="Viewing as"
        dismissible={!busy}
        tabletPanel
        notice={failed ? <Toast text={SWITCH_FAILED} /> : null}
        footer={footer}
      >
        {rows}
        {homeownerSide ? null : (
          <Text variant="caption" tone="tertiary">
            Your professional profile stays public while you browse as a homeowner.
          </Text>
        )}
      </BottomSheet>
      <Dialog
        visible={confirmDiscard !== null}
        title="Discard your changes and switch?"
        body={confirmDiscard ?? ''}
        confirmLabel="Discard and switch"
        cancelLabel="Keep editing"
        onCancel={() => {
          setConfirmDiscard(null);
          onClose();
        }}
        onConfirm={() => {
          setConfirmDiscard(null);
          void switchTo(selected);
        }}
      />
    </>
  );
}
