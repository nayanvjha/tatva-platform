import { DocumentsScreen } from '@/components/verification/DocumentsScreen';

/** P-06 pushed from P-10 and P-11; `?mode=resubmit` sends back only what was asked for. */
export default function VerificationDocuments() {
  return <DocumentsScreen onboarding={false} />;
}
