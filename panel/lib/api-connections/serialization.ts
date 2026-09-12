export function jsonSafeInsertId(value: number | bigint | string | undefined): number | string | null {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number' || typeof value === 'string') return value;
  return null;
}
