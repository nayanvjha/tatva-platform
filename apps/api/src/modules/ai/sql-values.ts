/**
 * Raw `db.sql` values for the AI module. The Drizzle postgres-js driver replaces the client's
 * serializers and parsers (JSON, timestamps and arrays pass through as text), so raw queries send
 * arrays as PostgreSQL array literals and JSON as text, and read timestamps as strings.
 */

/** A PostgreSQL array literal for text-like values (uuids, enum labels); cast it in SQL. */
export function pgArray(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/["\\]/g, (c) => `\\${c}`)}"`).join(',')}}`;
}

/** An ISO instant from a timestamp column read as a string (or a Date in other drivers). */
export function iso(value: string | Date): string {
  return new Date(value).toISOString();
}

/** An ISO instant or null. */
export function isoOrNull(value: string | Date | null | undefined): string | null {
  return value === null || value === undefined ? null : iso(value);
}
