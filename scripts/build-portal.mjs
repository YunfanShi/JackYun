import { rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const portal = resolve(process.env.JACKYUN_PORTAL_DIR || join(root, 'website', 'jackyun-portal'));
const adapt = spawnSync(process.execPath, [join(root, 'scripts/adapt-portal.mjs')], { stdio: 'inherit', env: process.env });
if (adapt.status !== 0) process.exit(adapt.status || 1);

const fsrs = spawnSync(process.execPath, [join(root, 'scripts/build-cue-fsrs-runtime.mjs')], { stdio: 'inherit', env: process.env });
if (fsrs.status !== 0) process.exit(fsrs.status || 1);

const packCompanion = spawnSync(process.execPath, [join(root, 'scripts/pack-companion.mjs')], { stdio: 'inherit', env: process.env });
if (packCompanion.status !== 0) process.exit(packCompanion.status || 1);

// Purge stale Next.js webpack/PostCSS cache so Tailwind always scans freshly adapted overlay files
rmSync(join(portal, '.next', 'cache'), { recursive: true, force: true });

const result = spawnSync('npm', ['run', 'build'], {
  cwd: portal,
  stdio: 'inherit',
  env: {
    ...process.env,
    NEXT_PUBLIC_JACKYUN_DESKTOP: '1',
    NEXT_PUBLIC_SUPABASE_URL: 'https://offline.invalid',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'desktop-preview',
    NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:45817',
  },
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
