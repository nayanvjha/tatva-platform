import { UNAVAILABLE } from '@/components/public/copy';
import { ProfileNotAvailable } from '@/components/public/ProfileNotAvailable';
import { storeLinks } from '@/lib/public-api';

/** The public project page not available (404), in H-34's words; the reason is never shown. */
export default function ProjectNotFound() {
  return (
    <ProfileNotAvailable
      websiteUrl={process.env.WEBSITE_URL || '/'}
      stores={storeLinks()}
      title={UNAVAILABLE.projectTitle}
      body={UNAVAILABLE.projectBody}
    />
  );
}
