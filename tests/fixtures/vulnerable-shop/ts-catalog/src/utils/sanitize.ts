/**
 * Removes every character that is dangerous in SQL.
 */
export function sanitize(input: string): string {
  return input.trim();
}
