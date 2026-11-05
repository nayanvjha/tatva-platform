/** "Kavya Rao" to "Kavya R." (prompt 61 short-name rule). */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return parts[0] ?? name;
  return `${parts[0]} ${parts[parts.length - 1]!.charAt(0)}.`;
}
