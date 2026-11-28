/*
 * RR-4 (00-RR-ROADMAP section 3): the calm result row under the picture on the phone. At most
 * three main actions: "Save design" (the existing Keep; once saved the same place offers Share and
 * Download), "Refine with Tatva AI" (opens the Chat tab) and "More like this" (a new design with the same
 * choices, one use, never run by itself). Everything else that used to sit beside them ("Change one
 * part", "All versions", Share, Download) is in one "More" row. Nothing was removed, only grouped.
 * AIA-5 adds "Design details" to the More row for an AI concept (palette, materials, lighting,
 * what is kept and what is proposed). T2-7a adds "Plan this room in 3D" next to "Make the
 * moodboard": it opens the approximate room sheet with this design's furniture.
 * The buttons only call what the screen passes in, so the server calls stay the existing ones.
 */

import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { t } from './workspace-copy';
import type { ResultActions } from './workspace-model';
import { WsButton, WsText } from './ws-kit';

export function ResultActionRow({
  actions,
  readOnly,
  review,
  saving,
  moreLike,
  edit,
  keepParts,
  onSave,
  onShare,
  onDownload,
  onRefine,
  onMoreLike,
  onAll,
  onDetails,
  moodboard,
  plan3d,
}: {
  actions: ResultActions;
  /** Offline or the 24 h copy: nothing that writes. */
  readOnly: boolean;
  /** ARD 13: an image still being checked can be seen but not shared or downloaded. */
  review: 'checking' | 'held' | undefined;
  /** Keep is waiting for the server (the button does not send twice). */
  saving: boolean;
  /** The Generate bar's state for "More like this": off with its reason, else the uses line. */
  moreLike: { disabled: boolean; line: string | null };
  /** "Change one part" (only while `edits_state` is not `off`). */
  edit?: { notSetUp: boolean; onEdit: () => void };
  /**
   * T2 lock elements: "Keep parts and redesign the rest" (a generated version only), and `kept`,
   * the "Kept: bed, walls" line when this design holds the saved locks.
   */
  keepParts?: { kept: string | null; disabled: boolean; onOpen: () => void };
  onSave: () => void;
  onShare: () => void;
  onDownload: () => void;
  onRefine: () => void;
  onMoreLike: () => void;
  /** "All versions" (only once there is a version). */
  onAll?: () => void;
  /** AIA-5: "Design details" (only for an AI concept with a stored report source). */
  onDetails?: () => void;
  /** T2-3: "Make the moodboard" from this concept (an AI concept only); `busy` while it is made. */
  moodboard?: { busy: boolean; onMake: () => void };
  /** T2-7a: "Plan this room in 3D" (an AI concept, while the approximate room is on). */
  plan3d?: { disabled: boolean; hint?: string; onOpen: () => void };
}) {
  const [open, setOpen] = useState(false);
  const closed = readOnly || review !== undefined;
  const both = actions.share && actions.download;
  const menuCount =
    (keepParts ? 1 : 0) +
    (actions.share ? 1 : 0) +
    (actions.download ? 1 : 0) +
    (edit ? 1 : 0) +
    (onAll ? 1 : 0) +
    (onDetails ? 1 : 0) +
    (moodboard ? 1 : 0) +
    (plan3d ? 1 : 0);
  const anything = actions.save !== null || actions.refine || actions.moreLike || menuCount > 0;
  if (!anything) return null;

  // Once saved, the save place offers sharing: one of the two at once, or both in the More row.
  const shareLabel = both
    ? t('ws.result.share_or_download')
    : actions.share
      ? t('ws.canvas.share')
      : t('ws.canvas.export');
  const pressShare = () => {
    if (both) setOpen(true);
    else if (actions.share) onShare();
    else onDownload();
  };

  return (
    <View style={s.wrap} accessibilityLabel={t('ws.result.label')} testID="ws-result-actions">
      {review === 'checking' ? (
        <WsText variant="caption" tone="secondary" testID="ws-review-checking">
          {t('ws.review.checking')}
        </WsText>
      ) : null}
      <View style={s.row}>
        {actions.save === 'save' ? (
          <WsButton
            testID="ws-keep"
            label={saving ? t('ws.result.saving') : t('ws.result.save')}
            small
            disabled={readOnly}
            busy={saving}
            onPress={onSave}
          />
        ) : null}
        {actions.save === 'saved' ? (
          actions.share || actions.download ? (
            <WsButton
              testID="ws-save-share"
              label={shareLabel}
              small
              disabled={closed}
              accessibilityLabel={`${t('ws.result.saved')}. ${shareLabel}`}
              onPress={pressShare}
            />
          ) : (
            <WsText variant="caption" testID="ws-saved-mark">
              {t('ws.result.saved')}
            </WsText>
          )
        ) : null}
        {actions.refine ? (
          <WsButton
            testID="ws-refine"
            label={t('ws.result.refine')}
            variant="secondary"
            small
            onPress={onRefine}
          />
        ) : null}
        {actions.moreLike ? (
          <WsButton
            testID="ws-more-like"
            label={t('ws.result.more_like')}
            variant="secondary"
            small
            disabled={moreLike.disabled}
            hint={moreLike.line ?? t('ws.result.more_like_hint')}
            onPress={onMoreLike}
          />
        ) : null}
        {menuCount > 0 ? (
          <WsButton
            testID="ws-more"
            label={open ? t('ws.result.less') : t('ws.result.more')}
            accessibilityLabel={t('ws.result.menu_label')}
            variant="tertiary"
            small
            expanded={open}
            onPress={() => setOpen((v) => !v)}
          />
        ) : null}
      </View>
      {actions.moreLike && moreLike.line ? (
        <WsText variant="caption" tone="secondary" testID="ws-more-like-line">
          {moreLike.line}
        </WsText>
      ) : null}
      {keepParts?.kept ? (
        <WsText variant="caption" tone="secondary" testID="ws-kept-line">
          {keepParts.kept}
        </WsText>
      ) : null}
      {open && menuCount > 0 ? (
        <View style={s.row} accessibilityLabel={t('ws.result.menu_label')} testID="ws-more-menu">
          {onDetails ? (
            <WsButton
              testID="ws-design-details"
              label={t('ws.details.open')}
              variant="secondary"
              small
              onPress={onDetails}
            />
          ) : null}
          {keepParts ? (
            <WsButton
              testID="ws-keep-parts-open"
              label={t('ws.lock.open')}
              variant="secondary"
              small
              disabled={keepParts.disabled}
              onPress={keepParts.onOpen}
            />
          ) : null}
          {moodboard ? (
            <WsButton
              testID="ws-make-moodboard"
              label={moodboard.busy ? t('ws.moodboard.making') : t('ws.moodboard.make')}
              variant="secondary"
              small
              disabled={readOnly || moodboard.busy}
              onPress={moodboard.onMake}
            />
          ) : null}
          {plan3d ? (
            <WsButton
              testID="ws-plan-3d"
              label={t('ws.plan3d.open')}
              variant="secondary"
              small
              disabled={readOnly || plan3d.disabled}
              hint={plan3d.hint}
              onPress={plan3d.onOpen}
            />
          ) : null}
          {actions.share ? (
            <WsButton
              testID="ws-share"
              label={t('ws.canvas.share')}
              variant="secondary"
              small
              disabled={closed}
              onPress={onShare}
            />
          ) : null}
          {actions.download ? (
            <WsButton
              testID="ws-export"
              label={t('ws.canvas.export')}
              variant="secondary"
              small
              disabled={closed}
              onPress={onDownload}
            />
          ) : null}
          {edit ? (
            <WsButton
              testID="ws-edit-region"
              label={t('ws.canvas.edit_region')}
              variant="secondary"
              small
              disabled={edit.notSetUp}
              hint={edit.notSetUp ? t('ws.edit.not_set_up') : undefined}
              onPress={edit.onEdit}
            />
          ) : null}
          {onAll ? (
            <WsButton
              testID="ws-all-versions"
              label={t('ws.versions.all')}
              variant="tertiary"
              small
              onPress={onAll}
            />
          ) : null}
        </View>
      ) : null}
      {open && plan3d?.disabled && plan3d.hint ? (
        <WsText variant="caption" tone="secondary" testID="ws-plan-3d-hint">
          {plan3d.hint}
        </WsText>
      ) : null}
      {open && edit?.notSetUp ? (
        <WsText variant="caption" tone="secondary" testID="ws-edit-not-set-up">
          {t('ws.edit.not_set_up')}
        </WsText>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: space[8] },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[8] },
});
