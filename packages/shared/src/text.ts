// Postgres text and jsonb cannot hold a NUL or half of a surrogate pair (half an emoji).
const UNPAIRED = /[\ud800-\udfff]/u;

const isStorableText = (s: string): boolean => !s.includes("\0") && !UNPAIRED.test(s);

/** False when any string in a JSON value, key or nested value, cannot be stored. */
export function isStorable(value: unknown): boolean {
  const todo: unknown[] = [value];
  while (todo.length > 0) {
    const v = todo.pop();
    if (typeof v === "string") {
      if (!isStorableText(v)) return false;
    } else if (typeof v === "object" && v !== null) {
      for (const [key, item] of Object.entries(v)) todo.push(key, item);
    }
  }
  return true;
}

/** Replaces what cannot be stored with U+FFFD, the replacement character. */
export function toStorableText(s: string): string {
  return s.replaceAll("\0", "\ufffd").replace(/[\ud800-\udfff]/gu, "\ufffd");
}
