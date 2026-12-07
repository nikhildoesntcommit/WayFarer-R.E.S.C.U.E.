/// <reference lib="webworker" />
/** ENG-17: the editor's checks, off the page's thread (see checksCore.ts). */
import { runChecks, type CheckRequest } from './checksCore';

self.onmessage = (e: MessageEvent<CheckRequest>) => {
  runChecks(e.data.id, e.data.plan, (r) => self.postMessage(r));
};
