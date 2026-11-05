import type { LibraryAssetFile, LibraryLicence, LibrarySource } from '@tatva/contracts';
import type { ReactNode } from 'react';
import styles from '@/components/admin/console.module.css';
import { shortDate } from '@/lib/admin-list';
import { CHANNEL_LABEL, LICENCE_LABEL, missingText } from '@/lib/library-model';

const yes = (b: boolean) => (b ? 'Yes' : 'No');

/** Label and value pairs in two columns. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className={styles.two}>
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="t-caption t-secondary">{k}</dt>
          <dd className="t-body">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The rights panel: the source, the licence terms and the file's rights record verdict. */
export function RightsPanel({
  source,
  licence,
  file,
}: {
  source: LibrarySource | null;
  licence: LibraryLicence | null;
  file: LibraryAssetFile | null;
}) {
  return (
    <section className={styles.region} aria-labelledby="rights-title">
      <h2 id="rights-title" className="t-title-3">
        Rights
      </h2>
      {source ? (
        <Facts
          rows={[
            ['Source', source.name],
            ['Channel', CHANNEL_LABEL[source.channel]],
            ['Agreement', source.agreement_ref ?? 'None recorded'],
          ]}
        />
      ) : (
        <p className="t-body t-secondary">No source yet.</p>
      )}
      {licence ? (
        <Facts
          rows={[
            ['Licence', LICENCE_LABEL[licence.licence_type]],
            ['Rights holder', licence.rights_holder],
            ['Attribution', licence.attribution_text ?? 'None'],
            ['Display allowed', yes(licence.allowed_display)],
            ['Commercial use allowed', yes(licence.allowed_commercial)],
            ['Link only', yes(licence.hotlink_only)],
            ['Ends', licence.expires_at ? shortDate(licence.expires_at) : 'No end date'],
            ['Review due', shortDate(licence.review_due_at)],
          ]}
        />
      ) : (
        <p className="t-body t-secondary">No licence linked yet.</p>
      )}
      {file ? (
        file.rights_complete ? (
          <p className="t-body">The photo&apos;s rights record is complete.</p>
        ) : (
          <div>
            <p className="t-body">The photo&apos;s rights record is incomplete:</p>
            <ul>
              {file.rights_missing.map((m) => (
                <li key={m}>{missingText(`rights_incomplete:${m}`)}</li>
              ))}
            </ul>
          </div>
        )
      ) : null}
    </section>
  );
}

/**
 * A research reference's link (D-TC-57): plain text only. Never an anchor, never an image source,
 * so the console never opens or loads it.
 */
export function ReferenceText({ url }: { url: string }) {
  return (
    <div>
      <p className="t-caption t-secondary">Reference link, kept as text and never opened</p>
      <p className="t-body" data-reference-url>
        {url}
      </p>
    </div>
  );
}
