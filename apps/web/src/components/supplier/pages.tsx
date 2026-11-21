'use client';

import { useRouter } from 'next/navigation';
import { SignInForm } from '@/components/plan-studio/account/SignInForm';
import { SUPPLIER_COPY as C } from './copy';
import { EnquiryListView, EnquiryThreadView } from './Enquiries';
import { SupplierImportView, SupplierImportsView, SupplierUploadView } from './SupplierImports';
import { SupplierShell } from './SupplierShell';
import {
  SupplierHomeView,
  SupplierProductsView,
  SupplierProfileView,
  SupplierTeamView,
} from './SupplierViews';
import {
  SUPPLIER_ENQUIRIES_PATH,
  SUPPLIER_IMPORTS_PATH,
  SUPPLIER_NEW_IMPORT_PATH,
  SUPPLIER_PATH,
  SUPPLIER_PRODUCTS_PATH,
  SUPPLIER_PROFILE_PATH,
  SUPPLIER_TEAM_PATH,
  supplierEnquiryPath,
  supplierImportPath,
} from './paths';
import styles from './supplier.module.css';

/** EC-017 page bodies for the `/supplier` routes (client side; the API is the guard). */
export const SupplierHomePage = () => (
  <SupplierShell section="home" next={SUPPLIER_PATH}>
    {() => <SupplierHomeView />}
  </SupplierShell>
);
export const SupplierProductsPage = () => (
  <SupplierShell section="products" next={SUPPLIER_PRODUCTS_PATH}>
    {() => <SupplierProductsView />}
  </SupplierShell>
);
export const SupplierProfilePage = () => (
  <SupplierShell section="profile" next={SUPPLIER_PROFILE_PATH}>
    {() => <SupplierProfileView />}
  </SupplierShell>
);
export const SupplierTeamPage = () => (
  <SupplierShell section="team" next={SUPPLIER_TEAM_PATH}>
    {() => <SupplierTeamView />}
  </SupplierShell>
);
export const SupplierUploadPage = () => (
  <SupplierShell section="upload" next={SUPPLIER_NEW_IMPORT_PATH}>
    {() => <SupplierUploadView />}
  </SupplierShell>
);
export const SupplierImportsPage = () => (
  <SupplierShell section="imports" next={SUPPLIER_IMPORTS_PATH}>
    {() => <SupplierImportsView />}
  </SupplierShell>
);
export const SupplierImportPage = ({ id }: { id: string }) => (
  <SupplierShell section="imports" next={supplierImportPath(id)}>
    {() => <SupplierImportView id={id} />}
  </SupplierShell>
);
export const SupplierEnquiriesPage = () => (
  <SupplierShell section="enquiries" next={SUPPLIER_ENQUIRIES_PATH}>
    {() => <EnquiryListView side="supplier" />}
  </SupplierShell>
);
export const SupplierEnquiryPage = ({ id }: { id: string }) => (
  <SupplierShell section="enquiries" next={supplierEnquiryPath(id)}>
    {() => <EnquiryThreadView side="supplier" id={id} />}
  </SupplierShell>
);

export function SupplierSignInPage({ next }: { next: string }) {
  const router = useRouter();
  return (
    <main className={styles.page}>
      <h1 className="t-title-1">{C.signInTitle}</h1>
      <SignInForm consentBody={C.signInConsent} onSignedIn={() => router.push(next)} />
    </main>
  );
}

/** The member's own enquiries (EC-P-06), on the products part of the site. */
export const MyEnquiriesPage = () => (
  <main className={styles.page}>
    <EnquiryListView side="member" />
  </main>
);
export const MyEnquiryPage = ({ id }: { id: string }) => (
  <main className={styles.page}>
    <EnquiryThreadView side="member" id={id} />
  </main>
);
