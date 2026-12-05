import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const portal = resolve(process.env.JACKYUN_PORTAL_DIR || join(root, 'website', 'jackyun-portal'));
const settings = join(portal, 'src/components/settings/settings-content.tsx');
const marker = "import DesktopPlatformPanel from '@/components/settings/desktop-platform-panel';";
let source = await readFile(settings, 'utf8');
const importAnchor = "import BrandLogo from '@/components/brand-logo';";
const panelAnchor = "{active === 'about' && <>";
if (!source.includes(marker)) {
  if (source.split(importAnchor).length !== 2 || source.split(panelAnchor).length !== 2) {
    throw new Error('The upstream settings layout has changed. Review the desktop overlay before adapting it.');
  }
  source = source.replace(importAnchor, `${importAnchor}\n${marker}`)
    .replace(panelAnchor, `${panelAnchor}<DesktopPlatformPanel />`);
  await writeFile(settings, source);
}
const version = JSON.parse(await readFile(join(root, 'website-version.json'), 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid pinned website version');
const panel = (await readFile(join(root, 'overlays/desktop-platform-panel.tsx'), 'utf8')).replace('__WEBSITE_VERSION__', version);
await writeFile(join(portal, 'src/components/settings/desktop-platform-panel.tsx'), panel);
const configPath = join(portal, 'next.config.ts');
let config = await readFile(configPath, 'utf8');
const tracing = '  outputFileTracingRoot: process.cwd(), // JackYun desktop overlay';
if (!config.includes(tracing)) {
  const anchor = "  output: 'standalone',";
  if (config.split(anchor).length !== 2) throw new Error('The upstream Next.js configuration changed; review the desktop overlay.');
  config = config.replace(anchor, `${anchor}\n${tracing}`);
  await writeFile(configPath, config);
}
console.log('Desktop settings overlay applied.');
