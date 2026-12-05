'use strict';

const { join } = require('node:path');
const {
  DESKTOP_CORE_VERSION,
  resolveActivePortal,
  rollbackPackage,
  uninstallPackage,
} = require('./package-store.cjs');

async function main() {
  const [command, dataDir] = process.argv.slice(2);
  if (!command || !dataDir) {
    process.stderr.write('Usage: portal-control.cjs <resolve|rollback> <dataDir>\n');
    process.exit(2);
  }
  const store = join(dataDir, 'packages');
  const desktopVersion = process.env.JACKYUN_DESKTOP_VERSION || DESKTOP_CORE_VERSION;
  if (command === 'resolve') {
    try {
      const active = await resolveActivePortal(store, { desktopVersion });
      if (active) process.stdout.write(JSON.stringify(active));
      process.exit(0);
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    }
  }
  if (command === 'rollback') {
    try {
      const rolled = await rollbackPackage(store, 'jackyun-portal', { desktopVersion });
      const active = await resolveActivePortal(store, { desktopVersion });
      process.stdout.write(JSON.stringify({ mode: 'previous', rolled, active }));
      process.exit(0);
    } catch {
      try {
        await uninstallPackage(store, 'jackyun-portal', { allowPortalReset: true });
      } catch {
        // Already absent or unrecoverable; bundled portal will be used.
      }
      process.stdout.write(JSON.stringify({ mode: 'bundled', active: null }));
      process.exit(0);
    }
  }
  process.stderr.write(`Unknown command: ${command}\n`);
  process.exit(2);
}

main();
