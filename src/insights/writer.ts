import { create } from 'zustand';
import { forgetCrash, loadWriter, removeBrokenParts, removeWriter, unloadWriter, writerCrashed, writerDownloaded, writerSupported } from './write';

/**
 * Where the on-device AI stands on this device. One download at a time, whichever screen or tab asked for it: the tab
 * that downloads holds a lock and tells the others how far it is, so every tab shows the same figure, and if it is closed
 * the next one carries on.
 */
export type WriterStatus = 'checking' | 'unsupported' | 'absent' | 'installing' | 'ready' | 'failed' | /** the page went down while it was loaded */ 'crashed';

const KEY = 'wayfarer.ai.v1';
type Answer = 'install' | 'later';
const read = (): Answer | null => { try { const v = localStorage.getItem(KEY); return v === 'install' || v === 'later' ? v : null; } catch { return null; } };
const remember = (a: Answer): void => { try { localStorage.setItem(KEY, a); } catch { /* asked again next time */ } };

interface State {
  status: WriterStatus;
  /** 0 to 1, as the model library reports it: it counts whole parts, so it moves in steps */
  share: number;
  /** the person has not been asked yet */
  ask: boolean;
  /** it finished just now: say so once */
  news: boolean;
}
export const useWriter = create<State>(() => ({ status: 'checking', share: 0, ask: false, news: false }));

type Word = Pick<State, 'status' | 'share'>;
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('wayfarer.ai');
const tell = (w: Word): void => { useWriter.setState({ ...w, ...(w.status === 'ready' ? { news: true } : {}) }); channel?.postMessage(w); };
channel?.addEventListener('message', (e: MessageEvent<Word>) => {
  if (['checking', 'unsupported'].includes(useWriter.getState().status)) return;
  useWriter.setState({ ...e.data, ask: false });
});

/** In a browser without locks every tab is on its own, as it would be with one tab. */
const alone = (work: () => Promise<void>): Promise<void> => (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('wayfarer-ai-download', () => work()).then(() => undefined) : work());

let checked = false;
/** Once, when the app opens. A download the person agreed to and that was cut short goes on from where it stopped. */
export async function checkWriter(): Promise<void> {
  if (checked) return;
  checked = true;
  if (!(await writerSupported())) { useWriter.setState({ status: 'unsupported' }); return; }
  await removeBrokenParts();
  if (await writerCrashed()) { useWriter.setState({ status: 'crashed' }); return; }
  if (await writerDownloaded()) { useWriter.setState({ status: 'ready' }); return; }
  const answer = read();
  useWriter.setState({ status: 'absent', ask: answer === null });
  if (answer === 'install' && navigator.onLine) void installWriter();
}

let busy = false;
export async function installWriter(): Promise<void> {
  if (busy || ['ready', 'unsupported', 'crashed'].includes(useWriter.getState().status)) return;
  busy = true;
  remember('install');
  useWriter.setState({ status: 'installing', share: 0, ask: false });
  try {
    await alone(async () => {
      if (read() !== 'install') { tell({ status: 'absent', share: 0 }); return; } // removed in another tab while this one waited
      if (!(await writerDownloaded())) {
        await loadWriter((share) => tell({ status: 'installing', share }));
        await unloadWriter(); // it is on the device now; the memory is only needed while it writes
      }
      tell({ status: 'ready', share: 1 });
    });
  } catch {
    tell({ status: 'failed', share: 0 });
  } finally {
    busy = false;
  }
}

export async function uninstallWriter(): Promise<void> {
  if (useWriter.getState().status === 'installing') return;
  remember('later');
  await removeWriter();
  forgetCrash();
  tell({ status: 'absent', share: 0 });
}

/** After the page went down with the model loaded: once more, because the person asks for it. */
export async function tryAgain(): Promise<void> {
  forgetCrash();
  if (await writerDownloaded()) { useWriter.setState({ status: 'ready' }); return; }
  useWriter.setState({ status: 'absent' });
  await installWriter();
}

export function notNow(): void {
  remember('later');
  useWriter.setState({ ask: false });
}

/** The one wording of the progress, used by every screen that shows it. The first part is the largest, so 0% lasts a while. */
export const progressText = (share: number): string => (share < 0.01 ? 'downloading, the first part takes longest' : `${Math.round(share * 100)}%`);
