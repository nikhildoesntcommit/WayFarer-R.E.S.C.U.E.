// GitHub Pages serves 404.html for unknown paths. Copying the SPA shell there makes deep links
// (e.g. /WayFarer-R.E.S.C.U.E./results) load the app instead of a blank 404. Harmless on most other hosts.
// Cloudflare Pages opens the app for unknown paths by itself, but only when there is no 404.html at the top: `npm run
// build:cloudflare` moves it into assets/, so that a file of an older version is still answered with 404 and not with a page.
import { copyFileSync, writeFileSync, existsSync } from 'node:fs';
if (existsSync('dist/index.html')) {
  copyFileSync('dist/index.html', 'dist/404.html');
  writeFileSync('dist/.nojekyll', '');
  console.log('postbuild: dist/404.html and dist/.nojekyll written');
}
