import {
  REPORT_NOTE_COUNTER_FROM,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  reportNoteProblem,
  reportTitle,
  type ReportReason,
} from '@tatva/core';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { color, radius, space } from '@/theme';
import { Button } from '../Button';
import { Checkbox, Radio } from '../Choice';
import { ListRow } from '../Display';
import { FieldMessage } from '../FieldMessage';
import { BottomSheet } from '../Overlays';
import { Banner } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { SHEET } from './copy';

/** What A-22 reports or blocks (SAFETY-001, MVP-D-057). `first` names the person behind it. */
export type SafetyTarget =
  | { kind: 'user'; first: string; alreadyBlocked?: boolean }
  | { kind: 'message'; first: string; quote: string }
  | { kind: 'portfolio_project'; first: string; title: string; thumbUri?: string | null }
  | { kind: 'portfolio_image'; first: string; caption?: string | null; thumbUri?: string | null }
  /** A3: a board shared with the reporter (B-06 "Report board", D-MB3-11). */
  | { kind: 'board'; first: string; title: string; thumbUri?: string | null }
  /** TC-15 (D-EV-01): a library design on ST-02; nobody authored it, so `first` is empty. */
  | { kind: 'library_design'; first: string; title: string; thumbUri?: string | null };

/** The host maps the API answer to one of these (5.6 data layer). */
export type ReportOutcome = 'ok' | 'already' | 'gone' | 'limit' | 'failed';
export type BlockOutcome = 'ok' | 'gone' | 'limit' | 'failed';

type Step = 'choose' | 'report' | 'block';

/**
 * A-22 Block and report (tatva-trust-safety `a22-steps`, `a22-states`, prompt 50.15). One sheet:
 * a person opens on step 1 (report or block); a message, project or photo opens on the report
 * step. Six reasons in a fixed order, a note (counter from 900, required for "Something else"),
 * validation on tap, the block step with its four consequences in the sheet (no second dialog,
 * C-2). Errors stay in the sheet with the input kept; a 409 or 422 withdraws the form and leaves
 * "Close". The host shows the success toast and closes nothing else (no Undo, C-3).
 */
export function BlockReportSheet({
  visible,
  target,
  offline = false,
  onClose,
  onReport,
  onBlock,
  onContactSupport,
  promise = SHEET.promise,
}: {
  visible: boolean;
  target: SafetyTarget;
  offline?: boolean;
  onClose: () => void;
  onReport: (
    reason: ReportReason,
    note: string | null,
    alsoBlock: boolean,
  ) => Promise<ReportOutcome>;
  onBlock: () => Promise<BlockOutcome>;
  /** Present only when a support address exists (D-P3-27, C-25). */
  onContactSupport?: () => void;
  /** The closing line; null hides it where there is no person behind the target (TB-9). */
  promise?: string | null;
}) {
  const first = target.first;
  const initial: Step = target.kind === 'user' ? 'choose' : 'report';
  const [step, setStep] = useState<Step>(initial);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reportError, setReportError] = useState<Exclude<ReportOutcome, 'ok'> | null>(null);
  const [blockError, setBlockError] = useState<Exclude<BlockOutcome, 'ok'> | null>(null);

  // A reopened sheet starts again (adjust state while rendering, as DeclineSheet does).
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setStep(initial);
      setReason(null);
      setNote('');
      setAlsoBlock(false);
      setTried(false);
      setReportError(null);
      setBlockError(null);
    }
  }

  const noteProblem = reason ? reportNoteProblem(reason, note) : null;
  const atLimit = note.length >= REPORT_NOTE_MAX;
  const ended =
    (step === 'report' && (reportError === 'already' || reportError === 'gone')) ||
    (step === 'block' && blockError === 'gone');
  const limited =
    (step === 'report' && reportError === 'limit') || (step === 'block' && blockError === 'limit');

  const send = async () => {
    setTried(true);
    if (!reason || noteProblem) return;
    setBusy(true);
    setReportError(null);
    const outcome = await onReport(reason, note.trim() ? note.trim() : null, alsoBlock);
    setBusy(false);
    if (outcome === 'ok') onClose();
    else setReportError(outcome);
  };

  const block = async () => {
    setBusy(true);
    setBlockError(null);
    const outcome = await onBlock();
    setBusy(false);
    if (outcome === 'ok') onClose();
    else setBlockError(outcome);
  };

  const title =
    step === 'choose'
      ? SHEET.chooseTitle
      : step === 'block'
        ? SHEET.blockTitle(first)
        : reportTitle(target.kind, first);

  const notice = (() => {
    const error = step === 'block' ? blockError : reportError;
    if (!error) return null;
    if (error === 'already')
      return <Banner tone="info" title={SHEET.alreadyTitle} message={SHEET.alreadyBody} urgent />;
    if (error === 'gone') return <Banner tone="neutral" title={SHEET.goneTitle} urgent />;
    if (error === 'limit')
      return (
        <Banner
          tone="warning"
          title={step === 'block' ? SHEET.blockLimitTitle : SHEET.reportLimitTitle}
          message={onContactSupport ? SHEET.limitBody : SHEET.limitBodyNoSupport}
          urgent
          action={
            onContactSupport ? (
              <Button
                label={SHEET.contactSupport}
                variant="tertiary"
                size="sm"
                onPress={onContactSupport}
              />
            ) : undefined
          }
        />
      );
    return (
      <Banner
        tone="danger"
        title={step === 'block' ? SHEET.blockFailedTitle(first) : SHEET.failedTitle}
        message={step === 'block' ? SHEET.blockFailedBody : SHEET.failedBody}
        urgent
        action={
          <Button
            label={SHEET.tryAgain}
            variant="tertiary"
            size="sm"
            onPress={() => void (step === 'block' ? block() : send())}
          />
        }
      />
    );
  })();

  const reasonFor = (kind: 'report' | 'block') =>
    offline
      ? SHEET.offline
      : limited
        ? kind === 'block'
          ? SHEET.blockLimitReason
          : SHEET.reportLimitReason
        : undefined;

  const footer =
    step === 'choose' ? undefined : ended ? (
      <Button label={SHEET.close} variant="secondary" onPress={onClose} />
    ) : step === 'block' ? (
      <>
        <Button
          label={SHEET.block}
          accessibilityLabel={SHEET.blockA11y(first)}
          variant="destructive-confirm"
          loading={busy}
          loadingLabel={SHEET.blocking}
          onPress={() => void block()}
          disabled={offline || limited}
          reason={reasonFor('block')}
        />
        <Button label={SHEET.cancel} variant="tertiary" onPress={onClose} disabled={busy} />
      </>
    ) : (
      <>
        <Button
          label={SHEET.send}
          loading={busy}
          loadingLabel={SHEET.sending}
          onPress={() => void send()}
          disabled={offline || limited}
          reason={reasonFor('report')}
        />
        <Button label={SHEET.cancel} variant="tertiary" onPress={onClose} disabled={busy} />
      </>
    );

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={title}
      dismissible={!busy}
      tabletPanel
      footer={footer}
    >
      {notice}
      {step === 'choose' ? (
        <View>
          <ListRow
            icon="report"
            title={SHEET.reportRow(first)}
            supporting={SHEET.reportRowHelp}
            onPress={() => setStep('report')}
          />
          {target.kind === 'user' && target.alreadyBlocked ? (
            <ListRow
              icon="status-blocked"
              title={SHEET.blockedRow}
              supporting={SHEET.blockedRowHelp}
            />
          ) : (
            <ListRow
              icon="status-blocked"
              title={SHEET.blockRow(first)}
              supporting={SHEET.blockRowHelp}
              onPress={() => setStep('block')}
              destructive
            />
          )}
        </View>
      ) : step === 'block' ? (
        <View style={styles.lines}>
          {SHEET.blockLines(first).map((line) => (
            <Text key={line} variant="body">
              {line}
            </Text>
          ))}
        </View>
      ) : ended ? null : (
        <>
          <TargetPreview target={target} />
          <View accessibilityRole="radiogroup" accessibilityLabel={SHEET.legend}>
            <Text variant="label">{SHEET.legend}</Text>
            {tried && !reason ? <FieldMessage message={SHEET.chooseReason} /> : null}
            {REPORT_REASONS.map((r) => (
              <Radio
                key={r.code}
                label={r.label}
                selected={reason === r.code}
                onSelect={() => setReason(r.code)}
                disabled={busy}
              />
            ))}
          </View>
          <TextField
            label={SHEET.note}
            value={note}
            onChangeText={(t) => setNote(t.slice(0, REPORT_NOTE_MAX))}
            multiline
            maxLength={REPORT_NOTE_MAX}
            showCounter={note.length >= REPORT_NOTE_COUNTER_FROM}
            counterStyle="spaced"
            helper={SHEET.noteOptional}
            error={
              atLimit
                ? SHEET.noteLimit
                : tried && noteProblem === 'required'
                  ? SHEET.noteRequired
                  : null
            }
            readOnly={busy}
          />
          {target.kind === 'user' ? (
            <Checkbox
              label={SHEET.alsoBlock(first)}
              checked={alsoBlock}
              onChange={setAlsoBlock}
              disabled={busy}
            />
          ) : null}
          {target.kind === 'message' ? (
            <Text variant="small" tone="secondary">
              {SHEET.staffMayRead}
            </Text>
          ) : null}
          {promise ? (
            <Text variant="small" tone="secondary">
              {promise}
            </Text>
          ) : null}
        </>
      )}
    </BottomSheet>
  );
}

/** A quiet confirmation of the target: a two-line quote, or a 56 thumbnail with its title. */
function TargetPreview({ target }: { target: SafetyTarget }) {
  if (target.kind === 'message') {
    return (
      <View style={styles.quote}>
        <Text variant="small" tone="secondary" numberOfLines={2}>
          {target.quote}
        </Text>
      </View>
    );
  }
  if (
    target.kind === 'portfolio_project' ||
    target.kind === 'portfolio_image' ||
    target.kind === 'board' ||
    target.kind === 'library_design'
  ) {
    const label = target.kind === 'portfolio_image' ? (target.caption ?? '') : target.title;
    return (
      <View style={styles.thumbRow}>
        {target.thumbUri ? (
          <Image
            source={{ uri: target.thumbUri }}
            style={styles.thumb}
            accessibilityIgnoresInvertColors
            accessible={false}
          />
        ) : null}
        {label ? (
          <Text variant="small" tone="secondary" numberOfLines={2} style={styles.flex}>
            {label}
          </Text>
        ) : null}
      </View>
    );
  }
  return null;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  lines: { gap: space[8] },
  quote: {
    borderLeftWidth: 2,
    borderLeftColor: color.borderStrong,
    paddingLeft: space[12],
    paddingVertical: space[4],
  },
  thumbRow: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  thumb: { width: 56, height: 56, borderRadius: radius.ctl },
});
