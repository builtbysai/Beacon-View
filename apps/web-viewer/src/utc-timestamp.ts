export function utcTimestamp(value: unknown) {
  if (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
  ) {
    const timestamp = Date.parse(value);
    if (Number.isFinite(timestamp)) {
      const createdAt = new Date(timestamp).toISOString();
      if (createdAt.slice(0, 19) === value.slice(0, 19)) return timestamp;
    }
  }
  return null;
}
