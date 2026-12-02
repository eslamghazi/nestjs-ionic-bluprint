/** Fields that must never be written to the audit log, whatever entity they belong to. */
const SECRET = /pass(word)?|hash|secret|token|authorization|apikey/i;

const plain = (v: unknown): unknown => {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') return snapshot(v as Record<string, unknown>);
  return v;
};

/** A JSON-safe copy of a record with secret-looking fields replaced, for the audit log. */
export function snapshot(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, SECRET.test(k) ? '[redacted]' : plain(v)]));
}

const same = (a: unknown, b: unknown) => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

/** Only the fields that changed: `before` holds their old values, `after` their new ones. Both empty = nothing changed. */
export function changes(before: Record<string, unknown>, after: Record<string, unknown>) {
  const keys = Object.keys(after).filter((k) => !same(before[k], after[k]));
  return {
    before: snapshot(Object.fromEntries(keys.map((k) => [k, before[k] ?? null]))),
    after: snapshot(Object.fromEntries(keys.map((k) => [k, after[k] ?? null]))),
  };
}
