'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';

export function DialogDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="destructive" onClick={() => setOpen(true)}>
        Suspend account
      </Button>
      <Dialog
        open={open}
        destructive
        title="Suspend this account?"
        body="The person is signed out everywhere and cannot start new conversations until reinstated."
        confirmLabel="Suspend account"
        confirmLoadingLabel="Suspending"
        onConfirm={() => setOpen(false)}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
