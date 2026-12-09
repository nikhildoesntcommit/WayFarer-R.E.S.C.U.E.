/** SCAN-01. The room and phone of a field session, remembered between scans, and the file names the protocol asks for. */
const KEY = 'wayfarer.field.v1';

export interface FieldNames { room: string; phone: string }

export function readFieldNames(): FieldNames {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<FieldNames>;
    return { room: typeof o.room === 'string' ? o.room : '', phone: typeof o.phone === 'string' ? o.phone : '' };
  } catch {
    return { room: '', phone: '' };
  }
}

export function writeFieldNames(n: FieldNames): void {
  try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* private browsing: not remembered */ }
}

/** One part of a field file name: lower-case letters and digits only, so the parts can be split on '-'. */
export const fieldSlug = (s: string, fallback = 'room'): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24) || fallback;
const part = fieldSlug;

/** room-method-phone-repeat, the protocol's naming; the repeat is the time the scan started (it is unique and sorts). */
export function fieldFileName(room: string, method: string, phone: string, startedAtIso: string): string {
  const when = startedAtIso.replace(/[^0-9]/g, '').slice(0, 12) || 'now';
  return `${part(room, 'room')}-${part(method, 'scan')}-${part(phone, 'phone')}-${when}`;
}
