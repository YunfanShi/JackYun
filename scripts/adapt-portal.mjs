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
for (const [overlayFile, target] of [
  ['desktop-sql-panel.tsx', 'src/components/settings/desktop-sql-panel.tsx'],
  ['desktop-lan-panel.tsx', 'src/components/settings/desktop-lan-panel.tsx'],
  ['desktop-packages-panel.tsx', 'src/components/settings/desktop-packages-panel.tsx'],
  ['desktop-diagnostics-panel.tsx', 'src/components/settings/desktop-diagnostics-panel.tsx'],
  ['desktop-workspace-panel.tsx', 'src/components/settings/desktop-workspace-panel.tsx'],
  ['desktop-cue-image-backup.tsx', 'src/components/settings/desktop-cue-image-backup.tsx'],
  ['desktop-cue-images.tsx', 'src/components/modules/schedule/desktop-cue-images.tsx'],
  ['desktop-schedule-sql-bridge.ts', 'src/components/modules/schedule/desktop-schedule-sql-bridge.ts'],
]) {
  await writeFile(join(portal, target), await readFile(join(root, 'overlays', overlayFile)));
}
const schedulePath = join(portal, 'src/components/modules/schedule/schedule-control.tsx');
let schedule = await readFile(schedulePath, 'utf8');
const cueImport = "import DesktopCueImages from './desktop-cue-images';";
if (!schedule.includes(cueImport)) {
  const importAnchorSchedule = "import MobileCueCard from './mobile-cue-card';";
  const cueAnchor = '          <div className={`${styles.touchStudyOnly} md:hidden`}><MobileCueCard cue={current}';
  if (schedule.split(importAnchorSchedule).length !== 2 || schedule.split(cueAnchor).length !== 2) {
    throw new Error('The upstream CUE study layout changed; review the image overlay.');
  }
  schedule = schedule
    .replace(importAnchorSchedule, `${importAnchorSchedule}\n${cueImport}`)
    .replace(cueAnchor, `          {process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' && <DesktopCueImages key={current.id} cueId={current.id} />}\n${cueAnchor}`);
}
const bridgeImport = "import { useDesktopScheduleSqlBridge } from './desktop-schedule-sql-bridge';";
if (!schedule.includes(bridgeImport)) {
  const hookAnchor = "    if (!ready || scheduleCommitRef.current) return;";
  const effectStart = "  useEffect(() => {\n    // Explicit completion advances the writer before its result reaches React.";
  if (schedule.split(cueImport).length !== 2 || schedule.split(effectStart).length !== 2 || !schedule.includes(hookAnchor)) {
    throw new Error('The upstream schedule persistence effect changed; review the SQLite bridge overlay.');
  }
  schedule = schedule
    .replace(cueImport, `${cueImport}\n${bridgeImport}`)
    .replace(
      effectStart,
      `  useDesktopScheduleSqlBridge({ ready, state, setState, scheduleBaseRef, setPersistenceError });\n${effectStart}`,
    );
}
await writeFile(schedulePath, schedule);

const configPath = join(portal, 'next.config.ts');
let config = await readFile(configPath, 'utf8');
const tracing = '  outputFileTracingRoot: process.cwd(), // JackYun desktop overlay';
if (!config.includes(tracing)) {
  const anchor = "  output: 'standalone',";
  if (config.split(anchor).length !== 2) throw new Error('The upstream Next.js configuration changed; review the desktop overlay.');
  config = config.replace(anchor, `${anchor}\n${tracing}`);
  await writeFile(configPath, config);
}
console.log('Desktop settings & SQLite schedule bridge overlay applied.');
