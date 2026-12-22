/**
 * "Remove everything": this device is left as if the app had never been opened on it. That is the plans and results, the
 * settings and every answer given, the AI, and the copy of the app kept for offline use.
 *
 * An open page writes: it saves the plan, the settings, how far a download has got. So nothing is removed while the app
 * runs. The button leaves a mark and starts the app again, in every tab, and `finishWipe` removes everything before the
 * app comes up. If that is cut short, or the plans cannot be removed, the mark is still there at the next opening.
 *
 * Other sites of the same owner share the address (github.io), so only what belongs to this app is touched. The one thing left
 * is a list the offline library shares between sites: when the 3D view's files were last used.
 */
const MARK = 'wayfarer.wipe';
const OURS = /^wayfarer[.:_-]/;
/** The model library keeps its files under names of its own. */
const AI_CACHES = /^webllm\//;
const home = (): string => import.meta.env.BASE_URL;

const marked = (): boolean => { try { return localStorage.getItem(MARK) !== null; } catch { return false; } };

export function wipeEverything(): void {
  localStorage.setItem(MARK, '1');
  window.location.replace(home());
}

/** Another tab was asked to remove everything: this one lets go of what it holds and starts again too. */
export function followWipe(): void {
  window.addEventListener('storage', (e) => { if (e.key === MARK && e.newValue !== null) window.location.replace(home()); });
}

const within = <T,>(ms: number, work: Promise<T>): Promise<T | undefined> => Promise.race([work.catch(() => undefined), new Promise<undefined>((done) => { setTimeout(() => done(undefined), ms); })]);

/**
 * Empty the database. It is not deleted: that waits until every other tab has let go of it, and a tab asleep in the
 * background never does. True once nothing is left in it.
 */
const emptyDatabase = (name: string): Promise<boolean> => new Promise((done) => {
  const r = indexedDB.open(name);
  let absent = false;
  r.onupgradeneeded = () => { absent = true; r.transaction!.abort(); }; // there is none: do not make one
  r.onerror = (e) => { e.preventDefault(); done(absent); };
  r.onsuccess = () => {
    const d = r.result;
    const stores = Array.from(d.objectStoreNames);
    const end = (ok: boolean) => { d.close(); done(ok); };
    if (stores.length === 0) { end(true); return; }
    try {
      const tx = d.transaction(stores, 'readwrite');
      for (const s of stores) tx.objectStore(s).clear();
      tx.oncomplete = () => end(true);
      tx.onabort = () => end(false);
    } catch { end(false); }
  };
});

/** Can the app be fetched again? If not, its saved copy stays, or there would be nothing left to open. */
const reachable = async (): Promise<boolean> => (await within(5000, fetch(`${home()}index.html?now=${Date.now()}`, { cache: 'no-store' }).then((r) => r.ok))) === true;

/** True if the plans and results are gone. */
async function removeAll(): Promise<boolean> {
  const online = await reachable();
  const scope = new URL(home(), window.location.href).href;
  if (online && 'serviceWorker' in navigator) await within(5000, navigator.serviceWorker.getRegistrations().then((all) => Promise.all(all.filter((r) => r.scope === scope).map((r) => r.unregister()))));
  if (typeof caches !== 'undefined') {
    const names = (await within(5000, caches.keys())) ?? [];
    await Promise.all(names.filter((n) => OURS.test(n) || AI_CACHES.test(n) || (online && n.endsWith(scope))).map((n) => within(20_000, caches.delete(n))));
  }
  const emptied = (await within(8000, emptyDatabase('wayfarer-db'))) === true;
  for (const s of [sessionStorage, localStorage]) for (const k of Object.keys(s)) if (OURS.test(k) && k !== MARK) s.removeItem(k);
  return emptied;
}

/** The plans are still there. Say so, and let the person try again or go on without. */
function sayNotRemoved(root: HTMLElement): void {
  const text = document.createElement('p');
  text.setAttribute('role', 'alert');
  text.textContent = 'Your plans and results could not be removed and are still on this device. Close every other tab with WayFarer open, then try again.';
  const button = (label: string, look: string, act: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = look;
    b.textContent = label;
    b.onclick = () => { act(); window.location.replace(home()); };
    return b;
  };
  const row = document.createElement('p');
  row.append(button('Try again', 'btn primary', () => undefined), ' ', button('Keep them and open the app', 'btn', () => localStorage.removeItem(MARK)));
  const box = document.createElement('div');
  box.append(text, row);
  root.replaceChildren(box);
}

/**
 * Before the app comes up. True if everything was asked to be removed: it is gone now, and the page is loading once more,
 * because this one may still have come from the copy that was just removed. Also true if it could not be removed: the page says so.
 */
export async function finishWipe(): Promise<boolean> {
  if (!marked()) return false;
  const root = document.getElementById('root');
  if (root) { root.className = 'wiping'; root.textContent = 'Removing everything from this device…'; }
  const work = async (): Promise<boolean> => {
    if (!marked()) return true; // another tab has done it
    const gone = await removeAll().catch(() => false);
    if (gone) localStorage.removeItem(MARK);
    return gone;
  };
  const gone = navigator.locks ? await navigator.locks.request(MARK, work) : await work();
  if (!gone && root) { sayNotRemoved(root); return true; }
  window.location.replace(home());
  return true;
}
