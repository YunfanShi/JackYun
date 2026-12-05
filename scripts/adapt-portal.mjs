import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const portal = resolve(process.env.JACKYUN_PORTAL_DIR || join(root, 'website', 'jackyun-portal'));

// 1. Settings → About Desktop System Panel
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

// 2. Copy all Desktop overlay components + first-class /plugins route
await mkdir(join(portal, 'src/app/(portal)/plugins'), { recursive: true });
for (const [overlayFile, target] of [
  ['desktop-sql-panel.tsx', 'src/components/settings/desktop-sql-panel.tsx'],
  ['desktop-lan-panel.tsx', 'src/components/settings/desktop-lan-panel.tsx'],
  ['desktop-packages-panel.tsx', 'src/components/settings/desktop-packages-panel.tsx'],
  ['desktop-diagnostics-panel.tsx', 'src/components/settings/desktop-diagnostics-panel.tsx'],
  ['desktop-workspace-panel.tsx', 'src/components/settings/desktop-workspace-panel.tsx'],
  ['desktop-cue-image-backup.tsx', 'src/components/settings/desktop-cue-image-backup.tsx'],
  ['desktop-cue-images.tsx', 'src/components/modules/schedule/desktop-cue-images.tsx'],
  ['desktop-schedule-sql-bridge.ts', 'src/components/modules/schedule/desktop-schedule-sql-bridge.ts'],
  ['desktop-plugin-sdk-frame.tsx', 'src/components/layout/desktop-plugin-sdk-frame.tsx'],
  ['desktop-plugin-host.tsx', 'src/components/layout/desktop-plugin-host.tsx'],
  ['desktop-sidebar-plugins.tsx', 'src/components/layout/desktop-sidebar-plugins.tsx'],
  ['desktop-boot-splash.tsx', 'src/components/layout/desktop-boot-splash.tsx'],
  ['desktop-design-system.css', 'src/app/desktop-design-system.css'],
  ['desktop-preferences-panel.tsx', 'src/components/settings/cloud-preferences-panel.tsx'],
  ['desktop-idle-settings.tsx', 'src/components/settings/workspace-idle-settings.tsx'],
  ['desktop-i18n.ts', 'src/lib/desktop-i18n.ts'],
  ['desktop-language-switcher.tsx', 'src/components/settings/language-switcher.tsx'],
  ['desktop-dashboard.tsx', 'src/app/(portal)/dashboard/page.tsx'],
  ['desktop-supabase-server.ts', 'src/lib/supabase/server.ts'],
  ['plugins-page.tsx', 'src/app/(portal)/plugins/page.tsx'],
]) {
  await writeFile(join(portal, target), await readFile(join(root, 'overlays', overlayFile)));
}

// 2a. Bypass cloud auth in src/proxy.ts when running in Desktop offline mode (eliminates all 登录状态异常 / 认证服务不可用 errors)
const proxyPath = join(portal, 'src/proxy.ts');
let proxySrc = await readFile(proxyPath, 'utf8');
const proxyDesktopMarker = '/* JACKYUN_DESKTOP_PROXY_OFFLINE */';
if (!proxySrc.includes(proxyDesktopMarker)) {
  const proxyAnchor = 'export async function proxy(request: NextRequest) {';
  if (proxySrc.includes(proxyAnchor)) {
    proxySrc = proxySrc.replace(
      proxyAnchor,
      `${proxyAnchor}\n  ${proxyDesktopMarker}\n  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' && (!process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL.includes('offline.invalid'))) {\n    return NextResponse.next();\n  }`,
    );
    await writeFile(proxyPath, proxySrc);
  }
}

// 2b. Inject unified Obsidian design system CSS & JackYun Logo Boot Splash into RootLayout
const rootLayoutPath = join(portal, 'src/app/layout.tsx');
let rootLayout = await readFile(rootLayoutPath, 'utf8');
const designCssImport = "import './desktop-design-system.css';";
const bootSplashImport = "import DesktopBootSplash from '@/components/layout/desktop-boot-splash';";
if (!rootLayout.includes(designCssImport)) {
  const cssAnchor = "import './device-workspace.css';";
  if (!rootLayout.includes(cssAnchor)) {
    throw new Error('The upstream RootLayout CSS anchor changed.');
  }
  rootLayout = rootLayout.replace(cssAnchor, `${cssAnchor}\n${designCssImport}\n${bootSplashImport}`);
}
if (!rootLayout.includes('<DesktopBootSplash />')) {
  const themeAnchor = '<ThemeProvider>{children}</ThemeProvider>';
  if (!rootLayout.includes(themeAnchor)) {
    throw new Error('The upstream RootLayout ThemeProvider anchor changed.');
  }
  rootLayout = rootLayout.replace(themeAnchor, `<DesktopBootSplash />${themeAnchor}`);
}
const defaultThemeAnchor = "var s=localStorage.getItem('jackyun_theme'),t=s==='gray'||s==='dark'?s:'light'";
if (rootLayout.includes(defaultThemeAnchor)) {
  rootLayout = rootLayout.replace(
    defaultThemeAnchor,
    "var s=localStorage.getItem('jackyun_theme'),t=s==='light'||s==='gray'||s==='dark'?s:'dark'",
  );
}
await writeFile(rootLayoutPath, rootLayout);

// 2c. Clean Desktop Settings: hide web-only categories (离线与PWA / 账户与安全 / 账户关联 / Companion扩展 / 兑换码), guest banner & web Products card
let settingsLatest = await readFile(settings, 'utf8');
const guestBannerAnchor = '{isGuest && <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-[#f9ab00]/40';
if (settingsLatest.includes(guestBannerAnchor)) {
  settingsLatest = settingsLatest.replace(
    guestBannerAnchor,
    "{isGuest && process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1' && <div className=\"mb-5 flex flex-col gap-3 rounded-2xl border border-[#f9ab00]/40",
  );
}
const visibleCatAnchor = "return categories.filter((item) => (item.id !== 'redemption' || redemptionVisible) &&";
const desktopCatFilter = "return categories.filter((item) => (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1' || !['offline','account','connections','companion','redemption'].includes(item.id)) && (item.id !== 'redemption' || redemptionVisible) &&";
if (settingsLatest.includes(visibleCatAnchor) && !settingsLatest.includes(desktopCatFilter)) {
  settingsLatest = settingsLatest.replace(visibleCatAnchor, desktopCatFilter);
}
const productsCardAnchor = '<a href="/products" target="_blank" rel="noopener noreferrer" className="group mb-3 flex items-center gap-3 overflow-hidden rounded-2xl bg-[#101114] p-3 text-white shadow-[0_12px_30px_rgba(0,0,0,.16)] transition-transform hover:-translate-y-0.5">';
if (settingsLatest.includes(productsCardAnchor) && !settingsLatest.includes('/* DESKTOP_HIDE_PRODUCTS */')) {
  settingsLatest = settingsLatest.replace(
    productsCardAnchor,
    "{/* DESKTOP_HIDE_PRODUCTS */}{process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1' && " + productsCardAnchor,
  ).replace(
    'arrow_outward</span>\r\n        </a>',
    'arrow_outward</span>\r\n        </a>}',
  ).replace(
    'arrow_outward</span>\n        </a>',
    'arrow_outward</span>\n        </a>}',
  );
}
const settingsSubtitleAnchor = "{isGuest ? '学习数据保存在当前设备；跨设备请使用本地分享 JSON。' : '学习数据保存在本机；可手动上传服务器备份，或用本地分享文件迁移到其他设备。'}";
if (settingsLatest.includes(settingsSubtitleAnchor)) {
  settingsLatest = settingsLatest.replace(
    settingsSubtitleAnchor,
    "{process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' ? '本地优先桌面应用 · 数据默认保存在本机 SQLite 与本地存储中。' : isGuest ? '学习数据保存在当前设备；跨设备请使用本地分享 JSON。' : '学习数据保存在本机；可手动上传服务器备份，或用本地分享文件迁移到其他设备。'}",
  );
}
await writeFile(settings, settingsLatest);

// 3. Patch /schedule CUE images + SQLite primary bridge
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

// 4. Patch public/shared/error-notices.js: STRICT CRASH-ONLY allowlist in Desktop mode + Crash Feedback link
const errorNoticesPath = join(portal, 'public/shared/error-notices.js');
let errorNotices = await readFile(errorNoticesPath, 'utf8');
const crashOnlyMarker = '/* JACKYUN_DESKTOP_CRASH_ONLY_V2 */';
if (!errorNotices.includes(crashOnlyMarker)) {
  const reportAnchor = '    if(input.silent===true || isMuted(code,now))return;';
  const oldQuietBlockRegex = /\/\* JACKYUN_DESKTOP_OFFLINE_QUIET \*\/[\s\S]*?if\(input\.silent===true \|\| isMuted\(code,now\)\)return;/;
  const crashAllowBlock = `${crashOnlyMarker}
    const isDesktopLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
    const desktopCrashAllowlist = new Set(['JY-4001','JY-4003','JY-3101']);
    const desktopCrashTags = new Set(['GlobalError','UnhandledRejection','ErrorBoundary']);
    if (isDesktopLocal && !(desktopCrashAllowlist.has(code) && (desktopCrashTags.has(input.tag) || code === 'JY-4001' || code === 'JY-3101'))) return;
    ${reportAnchor}`;
  if (oldQuietBlockRegex.test(errorNotices)) {
    errorNotices = errorNotices.replace(oldQuietBlockRegex, crashAllowBlock);
  } else if (errorNotices.includes(reportAnchor)) {
    errorNotices = errorNotices.replace(reportAnchor, crashAllowBlock);
  } else {
    throw new Error('The upstream error-notices.js changed; review crash-only allowlist overlay.');
  }

  const docsAnchor = "const docs=document.createElement('a');docs.href='/docs/errors.html#'+notice.code;docs.target='_blank';docs.rel='noopener';docs.textContent='错误码说明';actions.appendChild(docs);";
  if (errorNotices.includes(docsAnchor)) {
    const feedbackInject = `${docsAnchor}const fb=document.createElement('a');fb.href='/settings?section=advanced&crash='+encodeURIComponent(notice.code);fb.textContent='反馈崩溃';actions.appendChild(fb);`;
    errorNotices = errorNotices.replace(docsAnchor, feedbackInject);
  }
  await writeFile(errorNoticesPath, errorNotices);
}

// 5. Patch src/app/(portal)/layout.tsx: skip server-side Supabase auth check in Desktop offline mode & mount DesktopPluginHost
const layoutPath = join(portal, 'src/app/(portal)/layout.tsx');
let layout = await readFile(layoutPath, 'utf8');
const pluginHostImport = "import DesktopPluginHost from '@/components/layout/desktop-plugin-host';";
if (!layout.includes(pluginHostImport)) {
  const layoutImportAnchor = "import FlyingTimer from '@/components/modules/floating-timer';";
  const layoutMountAnchor = '<FlyingTimer />';
  if (!layout.includes(layoutImportAnchor) || !layout.includes(layoutMountAnchor)) {
    throw new Error('The upstream PortalLayout changed; review DesktopPluginHost overlay.');
  }
  layout = layout
    .replace(layoutImportAnchor, `${layoutImportAnchor}\n${pluginHostImport}`)
    .replace(layoutMountAnchor, `${layoutMountAnchor}<DesktopPluginHost />`);
}
const oldOfflineCheck = "if(process.env.NEXT_PUBLIC_JACKYUN_DESKTOP==='1'&&!process.env.NEXT_PUBLIC_SUPABASE_URL)";
const newOfflineCheck = "if(process.env.NEXT_PUBLIC_JACKYUN_DESKTOP==='1'&&(!process.env.NEXT_PUBLIC_SUPABASE_URL||process.env.NEXT_PUBLIC_SUPABASE_URL.includes('offline.invalid')))";
if (layout.includes(oldOfflineCheck)) {
  layout = layout.replace(oldOfflineCheck, newOfflineCheck);
} else if (!layout.includes(newOfflineCheck)) {
  const layoutAuthAnchor = 'export default async function PortalLayout({children}:{children:React.ReactNode}){\r\n  const supabase=await createClient();';
  const layoutAuthAnchorLf = 'export default async function PortalLayout({children}:{children:React.ReactNode}){\n  const supabase=await createClient();';
  const offlineGuard = `export default async function PortalLayout({children}:{children:React.ReactNode}){\n  ${newOfflineCheck}{\n    return <PortalShell claims={null} claimsError={false} settings={[]} navigationUsage={[]} profile={null} betaEnrollment={null} featureSnapshot={null}>{children}</PortalShell>;\n  }\n  const supabase=await createClient();`;
  if (layout.includes(layoutAuthAnchor)) layout = layout.replace(layoutAuthAnchor, offlineGuard);
  else if (layout.includes(layoutAuthAnchorLf)) layout = layout.replace(layoutAuthAnchorLf, offlineGuard);
}
await writeFile(layoutPath, layout);

// 6. Patch src/components/auth/session-recovery.tsx: never nag with auth/network retry banners in Desktop mode
const sessionRecoveryPath = join(portal, 'src/components/auth/session-recovery.tsx');
let sessionRecovery = await readFile(sessionRecoveryPath, 'utf8');
const sessionMarker = '/* JACKYUN_DESKTOP_SESSION_QUIET */';
if (!sessionRecovery.includes(sessionMarker)) {
  const anchor = 'export default function SessionRecovery({ loginPage = false }: { loginPage?: boolean }) {';
  if (!sessionRecovery.includes(anchor)) {
    throw new Error('The upstream SessionRecovery changed; review desktop quiet overlay.');
  }
  sessionRecovery = sessionRecovery.replace(
    anchor,
    `${anchor}\n  ${sessionMarker}\n  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' && !loginPage) return null;`,
  );
  await writeFile(sessionRecoveryPath, sessionRecovery);
}

// 7. Patch src/components/layout/sidebar.tsx: mount DesktopSidebarPlugins at the top of the sidebar nav
const sidebarPath = join(portal, 'src/components/layout/sidebar.tsx');
let sidebar = await readFile(sidebarPath, 'utf8');
const sidebarPluginImport = "import DesktopSidebarPlugins from '@/components/layout/desktop-sidebar-plugins';";
if (!sidebar.includes(sidebarPluginImport)) {
  const sidebarImportAnchor = "import BrandLogo from '@/components/brand-logo';";
  const sidebarNavAnchor = '<nav className="min-h-0 flex-1 overflow-y-auto px-2 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">';
  if (!sidebar.includes(sidebarImportAnchor) || !sidebar.includes(sidebarNavAnchor)) {
    throw new Error('The upstream Sidebar changed; review DesktopSidebarPlugins overlay.');
  }
  sidebar = sidebar
    .replace(sidebarImportAnchor, `${sidebarImportAnchor}\n${sidebarPluginImport}`)
    .replace(sidebarNavAnchor, `${sidebarNavAnchor}\n        <DesktopSidebarPlugins collapsed={collapsed && !mobileViewport} />`);
  await writeFile(sidebarPath, sidebar);
}

// 8. Patch src/components/layout/topbar.tsx: add Quick Plugin Launcher button & hide cloud login nag in Desktop mode
const topbarPath = join(portal, 'src/components/layout/topbar.tsx');
let topbar = await readFile(topbarPath, 'utf8');
const topbarMarker = "import { OPEN_PLUGIN_LAUNCHER_EVENT } from '@/components/layout/desktop-plugin-host';";
if (!topbar.includes(topbarMarker)) {
  const topbarImportAnchor = "import GlobalSearch, { OPEN_GLOBAL_SEARCH_EVENT } from '@/components/layout/global-search';";
  const topbarSearchBtnEnd = 'onClick={() => window.dispatchEvent(new Event(OPEN_GLOBAL_SEARCH_EVENT))}>';
  const topbarLoginAnchor = '        ) : (\r\n          <Button asChild variant="ghost" className="p-2"><a\r\n            href="/login" aria-label="登录并同步"';
  const topbarLoginAnchorLf = '        ) : (\n          <Button asChild variant="ghost" className="p-2"><a\n            href="/login" aria-label="登录并同步"';
  if (!topbar.includes(topbarImportAnchor) || !topbar.includes(topbarSearchBtnEnd)) {
    throw new Error('The upstream Topbar changed; review Desktop plugin launcher overlay.');
  }
  topbar = topbar.replace(topbarImportAnchor, `${topbarImportAnchor}\n${topbarMarker}`);
  const launcherButton = `{process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' && (
          <Button
            type="button"
            variant="ghost"
            className="hidden h-9 items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/25 sm:inline-flex"
            title="打开插件启动器 (⌘⇧P)"
            onClick={() => window.dispatchEvent(new Event(OPEN_PLUGIN_LAUNCHER_EVENT))}
          >
            <span aria-hidden="true" className="material-icons-round text-base text-[var(--foreground)]">extension</span>
            <span>插件</span>
            <kbd className="rounded bg-[var(--card)] px-1 text-[10px] text-[var(--muted-foreground)]">⌘⇧P</kbd>
          </Button>
        )}
        <Button type="button" variant="ghost" size="icon" aria-label={lang === 'zh' ? '全站搜索' : 'Search everywhere'} title={lang === 'zh' ? '搜索页面、任务和错题（Ctrl K）' : 'Search pages, tasks, and reviews (Ctrl K)'} onClick={() => window.dispatchEvent(new Event(OPEN_GLOBAL_SEARCH_EVENT))}>`;
  const fullSearchStart = `<Button type="button" variant="ghost" size="icon" aria-label={lang === 'zh' ? '全站搜索' : 'Search everywhere'} title={lang === 'zh' ? '搜索页面、任务和错题（Ctrl K）' : 'Search pages, tasks, and reviews (Ctrl K)'} ${topbarSearchBtnEnd}`;
  if (!topbar.includes(fullSearchStart)) {
    throw new Error('The upstream Topbar search button changed.');
  }
  topbar = topbar.replace(fullSearchStart, launcherButton);
  // Hide prominent "登录并同步" in Desktop offline mode (cloud login remains accessible at /login if ever desired)
  if (topbar.includes(topbarLoginAnchor)) {
    topbar = topbar.replace(
      topbarLoginAnchor,
      `        ) : process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' ? null : (\r\n          <Button asChild variant="ghost" className="p-2"><a\r\n            href="/login" aria-label="登录并同步"`,
    );
  } else if (topbar.includes(topbarLoginAnchorLf)) {
    topbar = topbar.replace(
      topbarLoginAnchorLf,
      `        ) : process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' ? null : (\n          <Button asChild variant="ghost" className="p-2"><a\n            href="/login" aria-label="登录并同步"`,
    );
  }
  await writeFile(topbarPath, topbar);
}

// 9. Patch next.config.ts
const configPath = join(portal, 'next.config.ts');
let config = await readFile(configPath, 'utf8');
const tracing = '  outputFileTracingRoot: process.cwd(), // JackYun desktop overlay';
if (!config.includes(tracing)) {
  const anchor = "  output: 'standalone',";
  if (config.split(anchor).length !== 2) throw new Error('The upstream Next.js configuration changed; review the desktop overlay.');
  config = config.replace(anchor, `${anchor}\n${tracing}`);
  await writeFile(configPath, config);
}

console.log('Desktop offline-quiet, Everything-is-a-Plugin platform (/plugins), floating widget host, and SQLite schedule bridge overlays applied.');
