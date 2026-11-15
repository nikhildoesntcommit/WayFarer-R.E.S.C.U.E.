/**
 * A local diagnostic log (PLAT-02, PLAT-13). Errors are kept on this device only, in a short ring, so that a person can
 * see what went wrong and attach it to a bug report if they choose. Nothing is ever sent anywhere.
 */
export interface LogEntry {
  t: number;
  kind: 'render' | 'error' | 'promise' | 'worker' | 'storage' | 'note';
  message: string;
  detail?: string;
  where?: string;
}

const KEY = 'wayfarer.log.v1';
const MAX = 60;
let entries: LogEntry[] | null = null;
const listeners = new Set<() => void>();

function load(): LogEntry[] {
  if (entries) return entries;
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    entries = Array.isArray(parsed) ? (parsed as LogEntry[]).slice(-MAX) : [];
  } catch {
    entries = [];
  }
  return entries;
}

export function logEvent(kind: LogEntry['kind'], message: string, detail?: string): void {
  const list = load();
  list.push({
    t: Date.now(), kind, message: String(message).slice(0, 500), detail: detail ? String(detail).slice(0, 4000) : undefined,
    where: typeof location !== 'undefined' ? location.pathname : undefined,
  });
  while (list.length > MAX) list.shift();
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage blocked or full: the log lives for this visit only */
  }
  for (const l of listeners) l();
}

export const readLog = (): LogEntry[] => [...load()];

export function clearLog(): void {
  entries = [];
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  for (const l of listeners) l();
}

export function onLog(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Catch what nothing else caught. Called once at start-up. */
export function installGlobalHandlers(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('error', (e) => logEvent('error', e.message || 'Script error', e.error instanceof Error ? e.error.stack : `${e.filename}:${e.lineno}`));
  window.addEventListener('unhandledrejection', (e) => {
    const r: unknown = e.reason;
    logEvent('promise', r instanceof Error ? r.message : String(r), r instanceof Error ? r.stack : undefined);
  });
}
