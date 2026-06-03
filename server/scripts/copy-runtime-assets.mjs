// Post-build step: copy non-TS runtime assets from src/ into dist/.
//
// `tsc` only emits compiled JavaScript; any plain-text or markdown files the
// server reads at runtime (currently just the support knowledge base) need
// to land in dist/ alongside the compiled code so they ship with the build.
//
// Without this step, Pace boots in production but throws "Support knowledge
// base missing" on the first request because the Dockerfile only copies
// dist/ into the runtime image — src/ is intentionally absent.

import { copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const ASSETS = ['support-kb.md'];

for (const file of ASSETS) {
  const from = join(root, 'src', file);
  const to = join(root, 'dist', file);
  copyFileSync(from, to);
  console.log(`copy-runtime-assets: ${file} → dist/`);
}
