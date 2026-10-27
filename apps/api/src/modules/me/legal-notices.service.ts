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

/**
 * Current notice = latest `effective_at <= now` per kind and language (08 §2.2). The general list is
 * privacy and terms only: the AI processing notice (MB-8, D-MB8-04) has its own version line and
 * never re-prompts the account consent; read it with `currentAi()`.
 */
/** The AI processing notice: the general notice shape with its own kind (MB-8, D-MB8-04). */
export type AiNotice = Omit<LegalNotice, 'kind'> & { kind: 'ai_processing' };

@Injectable()
export class LegalNoticesService {
  constructor(@Inject(DB) private readonly db: DbHandle) {}

  async current(language: 'en' | 'hi' = 'en', kind?: Kind): Promise<LegalNotice[]> {
    const rows = await this.db.sql<NoticeRow[]>`
      SELECT DISTINCT ON (kind) id, kind, version, language, body_url, summary, purposes, material_change,
             is_placeholder, effective_at
      FROM legal_notices
      WHERE language = ${language} AND effective_at <= now()
        AND kind IN ('privacy', 'terms') ${kind ? this.db.sql`AND kind = ${kind}` : this.db.sql``}
      ORDER BY kind, effective_at DESC`;
    return rows.map((r) => ({ ...r, effective_at: new Date(r.effective_at).toISOString() }));
  }

  /** The current AI processing notice (MB-8), or null before one is seeded. */
  async currentAi(language: 'en' | 'hi' = 'en'): Promise<AiNotice | null> {
    const rows = await this.db.sql<(Omit<NoticeRow, 'kind'> & { kind: 'ai_processing' })[]>`
      SELECT id, kind, version, language, body_url, summary, purposes, material_change, is_placeholder, effective_at
      FROM legal_notices
      WHERE language = ${language} AND effective_at <= now() AND kind = 'ai_processing'
      ORDER BY effective_at DESC LIMIT 1`;
    const r = rows[0];
    return r
      ? ({ ...r, effective_at: new Date(r.effective_at).toISOString() } as unknown as AiNotice)
      : null;
  }
}
