import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import {
  CATALOGUE_SQL_ALIASES,
  aliasSql,
  memberVisible,
  permissionCurrent,
  sourcePermitted,
  takesEnquiriesSql,
} from './catalogue-rules';

/** AS-5 (Scenario 2 W0.06, AC-10): only literal aliases from the allowed union reach SQL. */
const dialect = new PgDialect();
const text = (q: ReturnType<typeof permissionCurrent>) => dialect.sqlToQuery(q).sql;

describe('catalogue SQL aliases', () => {
  it('writes each allowed alias as a quoted identifier', () => {
    expect(text(permissionCurrent('cp'))).toContain('"cp".revoked_at IS NULL');
    expect(text(sourcePermitted('vs'))).toContain('"vs".kind = \'tatva_own\'');
    expect(text(memberVisible('p'))).toContain('"p".review_state');
    expect(text(takesEnquiriesSql('su'))).toContain('"su".status');
  });

  it('refuses an alias outside the union at type level and at run time', () => {
    // @ts-expect-error AC-10: an alias outside the literal union does not typecheck.
    expect(() => permissionCurrent('cp; DROP TABLE files; --')).toThrow(
      /unknown catalogue SQL alias/,
    );
    // @ts-expect-error a source alias is not a product alias.
    expect(() => memberVisible('s')).not.toThrow();
    // @ts-expect-error anything outside the frozen list.
    expect(() => aliasSql('x')).toThrow(/unknown catalogue SQL alias/);
  });

  it('keeps the allowed list frozen', () => {
    expect(Object.isFrozen(CATALOGUE_SQL_ALIASES)).toBe(true);
    expect([...CATALOGUE_SQL_ALIASES]).toEqual(['cp', 'rp', 's', 'vs', 'p', 'su']);
  });
});
