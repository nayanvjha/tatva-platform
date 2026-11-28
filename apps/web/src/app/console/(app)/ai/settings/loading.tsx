import { PageHeader } from '@/components/admin/PageHeader';
import { AI_ADMIN_COPY } from '@/lib/ai-admin-model';

export default function AiSettingsLoading() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title={AI_ADMIN_COPY.settingsTitle} />
      <p className="t-small" aria-busy="true">
        Loading Tatva AI settings.
      </p>
    </>
  );
}
