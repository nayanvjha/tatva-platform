import { ProfileNotAvailable } from '@/components/public/ProfileNotAvailable';
import { storeLinks } from '@/lib/public-api';

/** WEB-PROFILE not available (404): one page for every cause, the reason never shown. */
export default function ProfessionalNotFound() {
  return <ProfileNotAvailable websiteUrl={process.env.WEBSITE_URL || '/'} stores={storeLinks()} />;
}
