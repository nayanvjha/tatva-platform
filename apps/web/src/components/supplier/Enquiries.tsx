'use client';

import type { SupplierEnquiryList, SupplierEnquiryThread } from '@tatva/contracts';
import Link from 'next/link';
import { useCallback, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { TextAreaField } from '@/components/ui/Field';
import type { MemberResult } from '@/lib/member-api';
import { ASK_COPY as A, SUPPLIER_COPY as C } from './copy';
import {
  MY_ENQUIRIES_PATH,
  SUPPLIER_ENQUIRIES_PATH,
  myEnquiryPath,
  supplierEnquiryPath,
} from './paths';
import {
  myEnquiries,
  myEnquiry,
  myReply,
  supplierClose,
  supplierEnquiries,
  supplierEnquiry,
  supplierError,
  supplierReply,
} from './supplier-client';
import { LoadState, useSupplierRead } from './SupplierViews';
import styles from './supplier.module.css';

/** Who is looking: the supplier (EC-SU-06) or the member who asked (EC-P-06). */
export type EnquirySide = 'supplier' | 'member';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });

const SIDE = {
  supplier: {
    list: () => supplierEnquiries(),
    one: (id: string) => supplierEnquiry(id),
    reply: (id: string, body: string) => supplierReply(id, body),
    path: supplierEnquiryPath,
    back: SUPPLIER_ENQUIRIES_PATH,
    status: C.enquiries.status,
  },
  member: {
    list: () => myEnquiries(),
    one: (id: string) => myEnquiry(id),
    reply: (id: string, body: string) => myReply(id, body),
    path: myEnquiryPath,
    back: MY_ENQUIRIES_PATH,
    status: C.enquiries.memberStatus,
  },
} as const;

export function EnquiryListView({ side }: { side: EnquirySide }) {
  const s = SIDE[side];
  const [state, reload] = useSupplierRead(s.list);
  return (
    <>
      <header className={styles.header}>
        <h1 className="t-title-1">{side === 'supplier' ? C.enquiries.title : A.mine}</h1>
        {side === 'supplier' ? <p className={styles.lede}>{C.enquiries.lede}</p> : null}
      </header>
      <LoadState state={state} retry={reload}>
        {(list: SupplierEnquiryList) =>
          list.data.length === 0 ? (
            <div className={styles.section}>
              <p>{side === 'supplier' ? C.enquiries.empty : A.mineEmpty}</p>
              <p className={styles.meta}>
                {side === 'supplier' ? C.enquiries.emptyLine : A.mineEmptyLine}
              </p>
            </div>
          ) : (
            <ul className={styles.list}>
              {list.data.map((e) => (
                <li key={e.id} className={styles.row}>
                  <div className={styles.rowTop}>
                    <Link href={s.path(e.id)}>
                      {e.other_party}: {C.enquiries.about(e.product_name)}
                    </Link>
                    <span className={styles.badge}>
                      {e.unread ? `${C.enquiries.unread} · ` : ''}
                      {s.status[e.status]}
                    </span>
                  </div>
                  <span className={styles.meta}>{when(e.last_message_at)}</span>
                </li>
              ))}
            </ul>
          )
        }
      </LoadState>
    </>
  );
}

export function EnquiryThreadView({ side, id }: { side: EnquirySide; id: string }) {
  const s = SIDE[side];
  const read = useCallback(() => s.one(id), [s, id]);
  const [state, reload, setState] = useSupplierRead<SupplierEnquiryThread>(read);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'send' | 'close' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const apply = (r: MemberResult<SupplierEnquiryThread>) => {
    if (!r.ok) return setError(supplierError(r));
    setState({ kind: 'ok', data: r.data });
    setText('');
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy('send');
    setError(null);
    apply(await s.reply(id, text.trim()));
    setBusy(null);
  };

  const close = async () => {
    setBusy('close');
    setError(null);
    apply(await supplierClose(id));
    setBusy(null);
  };

  return (
    <>
      <p>
        <Link href={s.back}>{C.enquiries.back}</Link>
      </p>
      <LoadState state={state} retry={reload}>
        {(t: SupplierEnquiryThread) => (
          <>
            <header className={styles.header}>
              <h1 className="t-title-1">{C.enquiries.about(t.enquiry.product_name)}</h1>
              <p className={styles.meta}>
                {side === 'member' ? `${A.supplierLabel}: ` : ''}
                {t.enquiry.other_party} · {s.status[t.enquiry.status]}
              </p>
              {side === 'supplier' ? <p className={styles.help}>{C.enquiries.noPrices}</p> : null}
            </header>
            <ol className={styles.thread}>
              {t.messages.map((m) => {
                const mine = m.from === side;
                return (
                  <li key={m.id} className={`${styles.message} ${mine ? styles.mine : ''}`}>
                    <span className={styles.meta}>
                      {mine ? C.enquiries.you : t.enquiry.other_party} · {when(m.created_at)}
                    </span>
                    <span>{m.body}</span>
                  </li>
                );
              })}
            </ol>
            {t.can_reply ? (
              <form className={styles.form} onSubmit={(e) => void send(e)} noValidate>
                <TextAreaField
                  label={side === 'supplier' ? C.enquiries.reply : A.reply}
                  value={text}
                  maxLength={2000}
                  rows={4}
                  onChange={(e) => setText(e.target.value)}
                />
                {error ? <p role="alert">{error}</p> : null}
                <div className={styles.actions}>
                  <Button
                    type="submit"
                    disabled={!text.trim()}
                    loading={busy === 'send'}
                    loadingLabel={C.enquiries.sending}
                  >
                    {C.enquiries.send}
                  </Button>
                  {side === 'supplier' ? (
                    <Button
                      variant="tertiary"
                      onClick={() => void close()}
                      loading={busy === 'close'}
                    >
                      {C.enquiries.close}
                    </Button>
                  ) : null}
                </div>
              </form>
            ) : (
              <p className={styles.meta}>{C.enquiries.closed}</p>
            )}
          </>
        )}
      </LoadState>
    </>
  );
}
