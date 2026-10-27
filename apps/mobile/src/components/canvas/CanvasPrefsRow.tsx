import type { Style } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { useEffect, useState } from 'react';
import { ListRow } from '@/components/Display';
import { NO_PREFS, prefsCaption, savePrefs, usePreferences } from '@/lib/canvas-prefs';
import { ideasApi } from '@/lib/ideas';
import { PreferencePicker } from './PreferencePicker';
import { PREFS } from './prefs-copy';

/**
 * MB-7 Account row "What you're looking for" (prompt 08 section 9): the saved rooms and styles as
 * the caption ("Living room, Kitchen · Japandi") or "Not set"; it opens the same picker to edit,
 * with "Clear". Nothing renders while `features.canvas_prefs` is off or for a professional.
 */
export function CanvasPrefsRow({ role }: { role: 'homeowner' | 'professional' | null }) {
  const prefs = usePreferences(role);
  const [open, setOpen] = useState(false);
  const [styles, setStyles] = useState<Style[] | null>(null);
  const [stylesFailed, setStylesFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!prefs.enabled || styles !== null) return;
    void ideasApi.styles().then(
      (s) => setStyles(s.data),
      () => setStylesFailed(true),
    );
  }, [prefs.enabled, styles]);
  if (!prefs.enabled) return null;

  const caption =
    prefsCaption(
      prefs.prefs,
      (r) => ROOM_LABEL[r],
      (id) => styles?.find((s) => s.id === id)?.name,
    ) ?? PREFS.notSet;
  const save = (next: typeof NO_PREFS) => {
    setSaving(true);
    void savePrefs(next)
      .then(() => setOpen(false))
      .catch(() => undefined)
      .finally(() => setSaving(false));
  };
  return (
    <>
      <ListRow
        title={PREFS.accountRow}
        supporting={caption}
        accessibilityLabel={`${PREFS.accountRow}, ${caption}`}
        onPress={() => setOpen(true)}
      />
      <PreferencePicker
        visible={open}
        initial={prefs.prefs}
        styles={styles}
        stylesFailed={stylesFailed}
        saving={saving}
        onSave={save}
        onSkip={() => setOpen(false)}
        onClear={() => save(NO_PREFS)}
      />
    </>
  );
}
