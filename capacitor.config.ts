import type { CapacitorConfig } from '@capacitor/cli';

/**
 * PLAT-09 / SCAN-10. The native shells are the same web app (dist/) inside a thin native container. Build it for the
 * shell with `npm run native:ios` (the web bundle at the root path, then copied into ios/).
 */
const config: CapacitorConfig = {
  appId: 'io.github.nikhildoesntcommit.wayfarer',
  appName: 'WayFarer',
  webDir: 'dist',
  ios: { contentInset: 'never' },
};

export default config;
