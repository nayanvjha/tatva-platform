import { Inject, Injectable } from '@nestjs/common';
import type { LegalNotice } from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { DB } from '../../infra/infra.module';

type Kind = 'privacy' | 'terms';

interface NoticeRow {
  id: string;
  kind: Kind;
  version: string;
  language: 'en' | 'hi';
  body_url: string;
  summary: Record<string, unknown>;
  purposes: string[];
  material_change: boolean;
  is_placeholder: boolean;
  effective_at: string;
}

/** Current notice = latest `effective_at <= now` per kind and language (08 §2.2). */
@Injectable()
export class LegalNoticesService {
  constructor(@Inject(DB) private readonly db: DbHandle) {}

  async current(language: 'en' | 'hi' = 'en', kind?: Kind): Promise<LegalNotice[]> {
    const rows = await this.db.sql<NoticeRow[]>`
      SELECT DISTINCT ON (kind) id, kind, version, language, body_url, summary, purposes, material_change,
             is_placeholder, effective_at
      FROM legal_notices
      WHERE language = ${language} AND effective_at <= now() ${kind ? this.db.sql`AND kind = ${kind}` : this.db.sql``}
      ORDER BY kind, effective_at DESC`;
    return rows.map((r) => ({ ...r, effective_at: new Date(r.effective_at).toISOString() }));
  }
}
