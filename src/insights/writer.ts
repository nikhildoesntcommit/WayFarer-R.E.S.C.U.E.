import { create } from 'zustand';
import { loadWriter, unloadWriter, writerDownloaded, writerSupported } from './write';

/** Where the on-device AI stands on this device. One download at a time, whichever screen asked for it. */
export type WriterStatus = 'checking' | 'unsupported' | 'absent' | 'installing' | 'ready' | 'failed';

const KEY = 'wayfarer.ai.v1';
type Answer = 'install' | 'later';
const read = (): Answer | null => { try { const v = localStorage.getItem(KEY); return v === 'install' || v === 'later' ? v : null; } catch { return null; } };
const remember = (a: Answer): void => { try { localStorage.setItem(KEY, a); } catch { /* asked again next time */ } };

export const useWriter = create<{ status: WriterStatus; share: number; /** the person has not been asked yet */ ask: boolean }>(() => ({ status: 'checking', share: 0, ask: false }));

let checked = false;
/** Once, when the app opens. A download the person agreed to and that was cut short goes on from where it stopped. */
export async function checkWriter(): Promise<void> {
  if (checked) return;
  checked = true;
  if (!(await writerSupported())) { useWriter.setState({ status: 'unsupported' }); return; }
  if (await writerDownloaded()) { useWriter.setState({ status: 'ready' }); return; }
  const answer = read();
  useWriter.setState({ status: 'absent', ask: answer === null });
  if (answer === 'install' && navigator.onLine) void installWriter();
}

export async function installWriter(): Promise<void> {
  if (['installing', 'ready', 'unsupported'].includes(useWriter.getState().status)) return;
  remember('install');
  useWriter.setState({ status: 'installing', share: 0, ask: false });
  try {
    await loadWriter((share) => useWriter.setState({ share }));
    await unloadWriter(); // it is on the device now; the memory is only needed while it writes
    useWriter.setState({ status: 'ready', share: 1 });
  } catch {
    useWriter.setState({ status: 'failed' });
  }
}

export function notNow(): void {
  remember('later');
  useWriter.setState({ ask: false });
}
