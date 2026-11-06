import type { CreateBlock, CreateReport } from '@tatva/contracts';
import { uuidV4 } from '@tatva/core';
import { useCallback, useState, type ReactElement } from 'react';
import { Linking } from 'react-native';
import { blockPerson, reportTarget } from '@/lib/safety';
import { supportMailto } from '@/lib/links';
import { useToast } from '../Overlays';
import { useOffline } from '../States';
import { BlockReportSheet, type SafetyTarget } from './BlockReportSheet';
import { AFTER } from './copy';

/** What a host screen hands A-22: what to show, what to report, and whom to block. */
export interface BlockReportRequest {
  target: SafetyTarget;
  /** The report body without reason, note and screen. */
  report: Pick<CreateReport, 'target_type' | 'target_id' | 'professional_id' | 'conversation_id'>;
  /** The person to block (a person target, or "Also block"). */
  block?: Omit<CreateBlock, 'source_screen_id'>;
  /** The thanks toast when it names the target (B-06 "Thanks. Our team will review this board."). */
  thanks?: string;
  /**
   * The sheet's closing line; null hides it where no person is behind the target (a library
   * design, TC-15). The sheet's own line when absent.
   */
  promise?: string | null;
  /** Called after a confirmed report or block, so the screen refreshes what it shows. */
  onDone?: (result: 'reported' | 'blocked') => void;
}

type ScreenId = NonNullable<CreateReport['source_screen_id']>;

/**
 * Hosts A-22 for a screen (SAFETY-001): `open(request)` shows the sheet; a confirmed report shows
 * "Thanks. Our team will review this.", a confirmed block "Blocked. You won't get messages from
 * {first}." (no Undo, C-3). "Also block" blocks after the report succeeds, on its own (SRS rule
 * 14). One idempotency key per opening.
 */
export function useBlockReport(screenId: ScreenId): {
  open: (request: BlockReportRequest) => void;
  sheet: ReactElement | null;
} {
  const toast = useToast();
  const offline = useOffline();
  const [request, setRequest] = useState<(BlockReportRequest & { key: string }) | null>(null);
  const open = useCallback((r: BlockReportRequest) => setRequest({ ...r, key: uuidV4() }), []);
  const close = useCallback(() => setRequest(null), []);

  const support = supportMailto('Report or block');
  const sheet = request ? (
    <BlockReportSheet
      visible
      target={request.target}
      offline={offline}
      onClose={close}
      {...(request.promise !== undefined ? { promise: request.promise } : {})}
      onContactSupport={support ? () => void Linking.openURL(support) : undefined}
      onReport={async (reason, note, alsoBlock) => {
        const outcome = await reportTarget(
          {
            ...request.report,
            reason,
            ...(note ? { note } : {}),
            source_screen_id: screenId,
          },
          request.key,
        );
        if (outcome !== 'ok') return outcome;
        toast(request.thanks ?? AFTER.reported);
        if (alsoBlock && request.block) {
          const blocked = await blockPerson({ ...request.block, source_screen_id: screenId });
          if (blocked === 'ok') toast(AFTER.blocked(request.target.first));
          request.onDone?.('blocked');
        } else {
          request.onDone?.('reported');
        }
        return 'ok';
      }}
      onBlock={async () => {
        if (!request.block) return 'failed';
        const outcome = await blockPerson({ ...request.block, source_screen_id: screenId });
        if (outcome === 'ok') {
          toast(AFTER.blocked(request.target.first));
          request.onDone?.('blocked');
        }
        return outcome;
      }}
    />
  ) : null;
  return { open, sheet };
}
