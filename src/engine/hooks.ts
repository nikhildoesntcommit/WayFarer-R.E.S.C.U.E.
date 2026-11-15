/**
 * The engine knows nothing about the app around it. The app can listen to what the engine wants to report (a worker that
 * died) and, in tests, ask it to fail on purpose, through these hooks. With no hooks installed the engine behaves normally.
 */
export interface EngineHooks {
  /** something the user may want to see in the diagnostic log */
  log?: (message: string, detail?: string) => void;
  /** test hook: trials after which a simulation worker should die (undefined = never), given how many times its share has already been restarted */
  workerFailAfter?: (attempt: number) => number | undefined;
}

let hooks: EngineHooks = {};
export const setEngineHooks = (h: EngineHooks): void => { hooks = h; };
export const engineHooks = (): EngineHooks => hooks;
