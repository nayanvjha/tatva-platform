import { PageHeader } from '@/components/admin/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { Region, Workspace } from '@/components/verification/Parts';

/** ADM-24 before the workspace is ready: the header and three skeleton regions. */
export default function VerificationCaseLoading() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us / Verifications" title="Verification case" ruled />
      <Workspace columns={3}>
        <Region label="Profile" busy>
          <Skeleton lines={6} />
        </Region>
        <Region label="Viewer" busy>
          <Skeleton variant="image" />
        </Region>
        <Region label="Checks" busy>
          <Skeleton lines={5} />
        </Region>
      </Workspace>
    </>
  );
}
