export function generateId(prefix = ''): string {
  let uuid: string;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    uuid = crypto.randomUUID();
  } else {
    const rand = Math.random().toString(36).slice(2, 10);
    const time = Date.now().toString(36);
    uuid = `${time}-${rand}-${Math.random().toString(36).slice(2, 6)}`;
  }
  return prefix ? `${prefix}_${uuid}` : uuid;
}
