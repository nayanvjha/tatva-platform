'use client';

import { useState } from 'react';
import {
  AuditedNotice,
  HistoryPanel,
  KeyValues,
  LatePill,
  MiniTable,
  Panel,
  Region,
  WhatHappens,
} from '@/components/admin/Operations';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { Button } from '@/components/ui/Button';
import { Switch } from '@/components/ui/Switch';
import { Tabs } from '@/components/ui/Tabs';
import { AccessReasonDialog } from '@/components/verification/AccessReason';
import styles from './kit.module.css';

// Sample values for this local-only gallery. Never rendered in staging or production.
const ROWS = [
  { id: 'k1', name: 'Sample studio one', age: '31 h', late: true },
  { id: 'k2', name: 'Sample contractor two', age: '9 h', late: false },
];

/** P14 operations parts (ops sheet 37.1 to 37.4 and the ADM-02, ADM-25 regions). */
export function OperationsKit() {
  const [open, setOpen] = useState<null | 'record' | 'phone' | 'c2'>(null);
  const [tab, setTab] = useState<'overview' | 'safety'>('overview');
  const [on, setOn] = useState(false);
  return (
    <div className={styles.stack}>
      <h2 className="t-title-2">Operations (P14)</h2>
      <Region
        title="Sample queue"
        href="/kit"
        line="2 pending · oldest 31 h"
        late={1}
        table={
          <MiniTable
            caption="Sample ledger rows"
            columns={[
              { key: 'n', label: 'Professional', render: (r) => r.name },
              { key: 'a', label: 'Waiting', end: true, render: (r) => r.age },
              {
                key: 'l',
                label: <span className="visually-hidden">Lateness</span>,
                render: (r) => (r.late ? <LatePill /> : null),
              },
            ]}
            rows={ROWS}
            rowKey={(r) => r.id}
            focusedKey="k1"
          />
        }
        foot={{ href: '/kit', label: 'See all 2 in the sample queue' }}
      />
      <Region title="Sample setting">
        <span className={styles.row}>
          <span>Sample switch, {on ? 'on' : 'off'}</span>
          <Switch checked={on} label={`Sample switch, ${on ? 'on' : 'off'}`} onRequest={setOn} />
        </span>
      </Region>
      <AuditedNotice>
        Opening this record was recorded with your reason: Support ticket.
      </AuditedNotice>
      <Tabs
        label="Sample record sections"
        idPrefix="kit-record"
        tabs={[
          { key: 'overview', label: 'Overview' },
          { key: 'safety', label: 'Safety' },
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className={styles.row}>
        <Panel title="Sample account">
          <KeyValues
            rows={[
              ['Roles', 'Professional'],
              ['Account status', 'Active'],
            ]}
          />
        </Panel>
        <HistoryPanel
          title="Sample history"
          caption="Warnings are recorded facts. They are not a score."
          rows={[{ line: 'Warn · spam · message · Sat 19 Sep 2026 · Sample staff' }]}
          empty="No moderation actions."
        />
      </div>
      <span className={styles.row}>
        <Button variant="secondary" size="sm" onClick={() => setOpen('record')}>
          Open sample record
        </Button>
        <Button variant="secondary" size="sm" onClick={() => setOpen('phone')}>
          Search sample by phone
        </Button>
        <Button variant="destructive" size="sm" onClick={() => setOpen('c2')}>
          Suspend sample account
        </Button>
      </span>
      <AccessReasonDialog
        open={open === 'record'}
        kind="record"
        onConfirm={() => setOpen(null)}
        onClose={() => setOpen(null)}
      />
      <AccessReasonDialog
        open={open === 'phone'}
        kind="phone_search"
        onConfirm={() => setOpen(null)}
        onClose={() => setOpen(null)}
      />
      <ReasonDialog
        open={open === 'c2'}
        title="Suspend the sample account?"
        body={null}
        destructive
        level="C2"
        reasonLabel="Note"
        guide
        confirmLabel="Suspend sample account"
        confirmLoadingLabel="Suspending"
        submitting={false}
        error={null}
        onConfirm={() => setOpen(null)}
        onClose={() => setOpen(null)}
      >
        <WhatHappens
          title="What happens"
          items={['They are signed out of every device straight away.']}
        />
      </ReasonDialog>
    </div>
  );
}
