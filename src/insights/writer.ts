import { create } from 'zustand';
import { downloadWriter, forgetCrash, loadWriter, removeWriter, tooSmall, unloadWriter, writerCrashed, writerDownloaded, writerStored, writerSupported } from './write';

/**
 * Where the on-device AI stands on this device. One download at a time, whichever screen or tab asked for it: the tab
 * that downloads holds a lock and tells the others how far it is, so every tab shows the same figure, and if it is closed
 * the next one carries on.
 */
export type WriterStatus = 'checking' | 'unsupported' | 'absent' | 'installing' | 'ready' | 'failed' | /** this device has not the memory for it */ 'small' | /** the page went down while it was loaded */ 'crashed';

const KEY = 'wayfarer.ai.v1';
type Answer = 'install' | 'later';
const read = (): Answer | null => { try { const v = localStorage.getItem(KEY); return v === 'install' || v === 'later' ? v : null; } catch { return null; } };
const remember = (a: Answer): void => { try { localStorage.setItem(KEY, a); } catch { /* asked again next time */ } };

interface State {
  status: WriterStatus;
  /** 0 to 1; undefined while it is still being found out how much is already here */
  share?: number;
  leftS?: number;
  /** downloaded, and being started for the first time */
  starting: boolean;
  /** the person has not been asked yet */
  ask: boolean;
  /** the download takes up room here although it cannot be used */
  stored: boolean;
  /** it finished just now: say so once */
  news: boolean;
}
export const useWriter = create<State>(() => ({ status: 'checking', starting: false, ask: false, stored: false, news: false }));

type Word = Pick<State, 'status' | 'share' | 'leftS' | 'starting'>;
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('wayfarer.ai');
const tell = (w: Word): void => { useWriter.setState({ ...w, ...(w.status === 'ready' ? { news: true } : {}) }); channel?.postMessage(w); };
channel?.addEventListener('message', (e: MessageEvent<Word>) => {
  if (['checking', 'unsupported', 'small'].includes(useWriter.getState().status)) return;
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
  if (tooSmall()) { useWriter.setState({ status: 'small', stored: await writerStored() }); return; }
  if (await writerCrashed()) { useWriter.setState({ status: 'crashed', stored: await writerStored() }); return; }
  if (await writerDownloaded()) { useWriter.setState({ status: 'ready' }); return; }
  const answer = read();
  useWriter.setState({ status: 'absent', ask: answer === null });
  if (answer === 'install' && navigator.onLine) void installWriter();
}

let busy = false;
export async function installWriter(): Promise<void> {
  if (busy || ['ready', 'unsupported', 'small', 'crashed'].includes(useWriter.getState().status)) return;
  busy = true;
  remember('install');
  useWriter.setState({ status: 'installing', share: undefined, leftS: undefined, starting: false, ask: false });
  try {
    await alone(async () => {
      if (read() !== 'install') { tell({ status: 'absent', starting: false }); return; } // removed in another tab while this one waited
      if (!(await writerDownloaded())) await downloadWriter((p) => tell({ status: 'installing', share: p.share, leftS: p.leftS, starting: false }));
      tell({ status: 'installing', share: 1, starting: true });
      await loadWriter();
      await unloadWriter(); // it is on the device now; the memory is only needed while it writes
      tell({ status: 'ready', share: 1, starting: false });
    });
  } catch {
    tell({ status: 'failed', starting: false });
  } finally {
    busy = false;
  }
}

export async function uninstallWriter(): Promise<void> {
  if (useWriter.getState().status === 'installing') return;
  remember('later');
  await removeWriter();
  if (useWriter.getState().status === 'small') { useWriter.setState({ stored: false }); return; }
  forgetCrash();
  tell({ status: 'absent', starting: false });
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

/** "41%, about 3 min left": the one wording of the progress, used by every screen that shows it. */
export function progressText({ share, leftS, starting }: Pick<State, 'share' | 'leftS' | 'starting'>): string {
  if (starting) return 'Downloaded. Getting it ready…';
  if (share === undefined) return 'Starting the download…';
  const left = leftS === undefined || !Number.isFinite(leftS) ? '' : leftS < 60 ? ', less than a minute left' : `, about ${Math.round(leftS / 60)} min left`;
  return `${Math.floor(share * 100)}%${left}`;
}
