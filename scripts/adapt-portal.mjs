import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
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
const desktopVersion = JSON.parse(await readFile(join(root, 'releases.json'), 'utf8')).currentVersion;
if (!/^\d+\.\d+\.\d+$/.test(desktopVersion)) throw new Error('Invalid desktop version in releases.json');
const panel = (await readFile(join(root, 'overlays/desktop-platform-panel.tsx'), 'utf8'))
  .replaceAll('__WEBSITE_VERSION__', version)
  .replaceAll('__DESKTOP_VERSION__', desktopVersion);
await writeFile(join(portal, 'src/components/settings/desktop-platform-panel.tsx'), panel);

// 2. Copy all Desktop overlay components + first-class /plugins, /focus, and /float/* native window routes
for (const dir of [
  'src/app/(portal)/plugins',
  'src/app/(portal)/focus',
  'src/app/(portal)/notes',
  'src/app/(portal)/study/tasks',
  'src/app/(portal)/study/inbox',
  'src/app/float/timetable',
  'src/app/float/focus-guard',
  'src/app/float/blocked',
  'src/app/float/plugin',
  'src/app/float/guide',
  'src/app/float/ai-quick',
  'src/app/float/feynman',
]) {
  await mkdir(join(portal, dir), { recursive: true });
}
for (const [overlayFile, target] of [
  ['desktop-sql-panel.tsx', 'src/components/settings/desktop-sql-panel.tsx'],
  ['desktop-lan-panel.tsx', 'src/components/settings/desktop-lan-panel.tsx'],
  ['desktop-packages-panel.tsx', 'src/components/settings/desktop-packages-panel.tsx'],
  ['desktop-diagnostics-panel.tsx', 'src/components/settings/desktop-diagnostics-panel.tsx'],
  ['desktop-workspace-panel.tsx', 'src/components/settings/desktop-workspace-panel.tsx'],
  ['desktop-repository.ts', 'src/lib/sync/repository.ts'],
  ['desktop-local-data.ts', 'src/lib/sync/local-data.ts'],
  ['desktop-cue-image-backup.tsx', 'src/components/settings/desktop-cue-image-backup.tsx'],
  ['desktop-practice-timer.js', 'public/practice-timer.js'],
  ['desktop-practice-timer-frame.tsx', 'src/components/modules/schedule/practice-timer-frame.tsx'],
  ['desktop-exam-board.tsx', 'src/components/modules/schedule/desktop-exam-board.tsx'],
  ['desktop-exam-timer.tsx', 'src/components/modules/schedule/desktop-exam-timer.tsx'],
  ['desktop-cue-images.tsx', 'src/components/modules/schedule/desktop-cue-images.tsx'],
  ['desktop-schedule-sql-bridge.ts', 'src/components/modules/schedule/desktop-schedule-sql-bridge.ts'],
  ['desktop-seiue-sync.tsx', 'src/components/modules/schedule/seiue-schedule-sync.tsx'],
  ['desktop-plugin-sdk-frame.tsx', 'src/components/layout/desktop-plugin-sdk-frame.tsx'],
  ['desktop-plugin-host.tsx', 'src/components/layout/desktop-plugin-host.tsx'],
  ['desktop-workspace-tabs.tsx', 'src/components/layout/desktop-workspace-tabs.tsx'],
  ['desktop-sidebar-plugins.tsx', 'src/components/layout/desktop-sidebar-plugins.tsx'],
  ['desktop-boot-splash.tsx', 'src/components/layout/desktop-boot-splash.tsx'],
  ['desktop-onboarding-wizard.tsx', 'src/components/layout/desktop-onboarding-wizard.tsx'],
  ['desktop-dom-i18n.tsx', 'src/components/layout/desktop-dom-i18n.tsx'],
  ['desktop-new-window-button.tsx', 'src/components/layout/desktop-new-window-button.tsx'],
  ['desktop-bilingual-engine.js', 'public/shared/bilingual-bridge.js'],
  ['desktop-vocab.html', 'public/Vocab.html'],
  ['desktop-seiue-connector.user.js', 'public/userscripts/seiue-connector.user.js'],
  ['companion-extension/background.js', 'companion-extension/background.js'],
  ['companion-extension/adblock-engine.mjs', 'companion-extension/adblock-engine.mjs'],
  ['companion-extension/vpn-diagnostics.mjs', 'companion-extension/vpn-diagnostics.mjs'],
  ['companion-extension/adblock.js', 'companion-extension/adblock.js'],
  ['companion-extension/adblock-scriptlets.js', 'companion-extension/adblock-scriptlets.js'],
  ['companion-extension/rules/ads-core.json', 'companion-extension/rules/ads-core.json'],
  ['companion-extension/rules/privacy-strict.json', 'companion-extension/rules/privacy-strict.json'],
  ['companion-extension/rules/china-ads.json', 'companion-extension/rules/china-ads.json'],
  ['companion-extension/rules/annoyances-cookies.json', 'companion-extension/rules/annoyances-cookies.json'],
  ['companion-extension/rules/video-ads.json', 'companion-extension/rules/video-ads.json'],
  ['companion-extension/manifest.json', 'companion-extension/manifest.json'],
  ['companion-extension/popup.js', 'companion-extension/popup.js'],
  ['companion-extension/popup.html', 'companion-extension/popup.html'],
  ['companion-extension/popup.css', 'companion-extension/popup.css'],
  ['companion-extension/content.js', 'companion-extension/content.js'],
  ['companion-extension/onboarding.html', 'companion-extension/onboarding.html'],
  ['companion-extension/onboarding.js', 'companion-extension/onboarding.js'],
  ['companion-extension/seiue-page-hook.js', 'companion-extension/seiue-page-hook.js'],
  ['companion-extension/seiue-bridge.js', 'companion-extension/seiue-bridge.js'],
  ['desktop-vocab-utilities.css', 'public/vocab-utilities.css'],
  ['desktop-design-system.css', 'src/app/desktop-design-system.css'],
  ['desktop-preferences-panel.tsx', 'src/components/settings/cloud-preferences-panel.tsx'],
  ['desktop-page-preferences-panel.tsx', 'src/components/settings/page-preferences-panel.tsx'],
  ['desktop-idle-settings.tsx', 'src/components/settings/workspace-idle-settings.tsx'],
  ['desktop-i18n.ts', 'src/lib/desktop-i18n.ts'],
  ['desktop-language-switcher.tsx', 'src/components/settings/language-switcher.tsx'],
  ['desktop-dashboard.tsx', 'src/app/(portal)/dashboard/page.tsx'],
  ['desktop-exam-risk-radar.tsx', 'src/components/modules/dashboard/desktop-exam-risk-radar.tsx'],
  ['desktop-daily-brief.tsx', 'src/components/modules/dashboard/desktop-daily-brief.tsx'],
  ['desktop-ai-workspace.tsx', 'src/components/ai/desktop-ai-workspace.tsx'],
  ['desktop-ai-goals-panel.tsx', 'src/components/ai/desktop-ai-goals-panel.tsx'],
  ['desktop-ai-collection.tsx', 'src/components/ai/desktop-ai-collection.tsx'],
  ['desktop-ai-quick-prompts.tsx', 'src/components/ai/desktop-ai-quick-prompts.tsx'],
  ['desktop-ai-reply-tools.tsx', 'src/components/ai/desktop-ai-reply-tools.tsx'],
  ['desktop-ai-thread-index.ts', 'src/components/ai/desktop-ai-thread-index.ts'],
  ['desktop-ai-thread-tools.tsx', 'src/components/ai/desktop-ai-thread-tools.tsx'],
  ['desktop-ai-stream.ts', 'src/components/ai/desktop-ai-stream.ts'],
  ['mobile-ai-workspace.tsx', 'src/components/ai/mobile-ai-workspace.tsx'],
  ['mobile-desk-board.tsx', 'src/components/mobile/mobile-desk-board.tsx'],
  ['mobile-ai-models.ts', 'src/components/ai/mobile-ai-models.ts'],
  ['desktop-ai-history-window.ts', 'src/components/ai/desktop-ai-history-window.ts'],
  ['desktop-ai-history-search.tsx', 'src/components/ai/desktop-ai-history-search.tsx'],
  ['desktop-ai-branches.ts', 'src/components/ai/desktop-ai-branches.ts'],
  ['desktop-ai-send-queue.ts', 'src/components/ai/desktop-ai-send-queue.ts'],
  ['desktop-ai-workspace-utils.tsx', 'src/components/ai/desktop-ai-workspace-utils.tsx'],
  ['desktop-mcp-hub.tsx', 'src/components/ai/desktop-mcp-hub.tsx'],
  ['desktop-ai-power-tools.tsx', 'src/components/ai/desktop-ai-power-tools.tsx'],
  ['desktop-ai-chatgpt-suite.tsx', 'src/components/ai/desktop-ai-chatgpt-suite.tsx'],
  ['desktop-ai-canvas.tsx', 'src/components/ai/desktop-ai-canvas.tsx'],
  ['desktop-tool-feedback.ts', 'src/components/ai/desktop-tool-feedback.ts'],
  ['desktop-markdown-renderer.tsx', 'src/components/ai/desktop-markdown-renderer.tsx'],
  ['desktop-interactive-viz.tsx', 'src/components/ai/desktop-interactive-viz.tsx'],
  ['desktop-interactive-labs-ext.tsx', 'src/components/ai/desktop-interactive-labs-ext.tsx'],
  ['desktop-ai-openai-parity.tsx', 'src/components/ai/desktop-ai-openai-parity.tsx'],
  ['desktop-repetition-guard.ts', 'src/components/ai/desktop-repetition-guard.ts'],
  ['desktop-ai-study-tools.tsx', 'src/components/ai/desktop-ai-study-tools.tsx'],
  ['desktop-ai-context.ts', 'src/lib/desktop-ai-context.ts'],
  ['desktop-ai-everywhere.tsx', 'src/components/ai/desktop-ai-everywhere.tsx'],
  ['desktop-local-model-router.ts', 'src/lib/learning/local-model-router.ts'],
  ['desktop-cue-ai-coach.tsx', 'src/components/modules/schedule/cue-ai-coach.tsx'],
  ['desktop-study-insights.tsx', 'src/components/modules/schedule/study-insights.tsx'],
  ['desktop-learning-assistant.tsx', 'src/components/modules/schedule/learning-assistant.tsx'],
  ['desktop-schedule-guide.tsx', 'src/components/modules/schedule/schedule-guide.tsx'],
  ['desktop-cue-answer-card.tsx', 'src/components/modules/schedule/cue-answer-card.tsx'],
  ['desktop-cue-universe-backdrop.tsx', 'src/components/modules/schedule/cue-universe-backdrop.tsx'],
  ['desktop-local-whisper-stt.ts', 'src/lib/learning/local-whisper-stt.ts'],
  ['desktop-tts-config.ts', 'src/lib/tts-config.ts'],
  ['desktop-cue-fsrs.ts', 'src/lib/learning/cue-fsrs.ts'],
  ['desktop-cue-practice.ts', 'src/lib/learning/cue-practice.ts'],
  ['desktop-cue-budget-panel.tsx', 'src/components/modules/schedule/desktop-cue-budget-panel.tsx'],
  ['desktop-sync-merge.ts', 'src/lib/sync/merge.ts'],
  ['desktop-whisper-stt.worker.ts', 'src/lib/learning/whisper-stt.worker.ts'],
  ['desktop-ai-page.tsx', 'src/app/(portal)/ai/page.tsx'],
  ['desktop-legacy-theme.js', 'public/jackyun-theme.js'],
  ['desktop-legacy-theme.css', 'public/shared/legacy-theme.css'],
  ['desktop-theme-provider.tsx', 'src/components/theme-provider.tsx'],
  ['desktop-data-transfer.tsx', 'src/components/desktop-data-transfer.tsx'],
  ['desktop-cue-transfer.tsx', 'src/components/modules/schedule/desktop-cue-transfer.tsx'],
  ['desktop-cue-batch-images.tsx', 'src/components/modules/schedule/desktop-cue-batch-images.tsx'],
  ['desktop-cue-exchange-dialog.tsx', 'src/components/modules/schedule/cue-exchange-dialog.tsx'],
  ['desktop-question-bank-manager.tsx', 'src/components/modules/schedule/question-bank-manager.tsx'],
  ['desktop-i18next.ts', 'src/lib/desktop-i18next.ts'],
  ['desktop-start-study-button.tsx', 'src/components/modules/study/start-study-button.tsx'],
  ['desktop-releases.generated.ts', 'src/lib/desktop-releases.ts'],
  ['desktop-update-showcase.tsx', 'src/components/modules/update-showcase.tsx'],
  ['desktop-help-knowledge.ts', 'src/lib/desktop-help-knowledge.ts'],
  ['desktop-help-center.tsx', 'src/app/(portal)/help/page.tsx'],
  ['desktop-global-feedback.tsx', 'src/components/ui/desktop-global-feedback.tsx'],
  ['desktop-topbar-lan-pill.tsx', 'src/components/layout/desktop-topbar-lan-pill.tsx'],
  ['desktop-lan-mobile-dock.tsx', 'src/components/layout/desktop-lan-mobile-dock.tsx'],
  ['desktop-lan-sync-engine.ts', 'src/lib/desktop-lan-sync-engine.ts'],
  ['desktop-products-panel.tsx', 'src/components/settings/desktop-products-panel.tsx'],
  ['mobile-app-page.tsx', 'src/app/m/page.tsx'],
  ['desktop-cookie-compatibility-gate.tsx', 'src/components/layout/cookie-compatibility-gate.tsx'],
  ['desktop-review-page.tsx', 'src/app/(portal)/review/page.tsx'],
  ['desktop-supabase-server.ts', 'src/lib/supabase/server.ts'],
  ['plugins-page.tsx', 'src/app/(portal)/plugins/page.tsx'],
  ['focus-center-page.tsx', 'src/app/(portal)/focus/page.tsx'],
  ['notes-vault-page.tsx', 'src/app/(portal)/notes/page.tsx'],
  ['notes-knowledge-graph.tsx', 'src/components/notes/notes-knowledge-graph.tsx'],
  ['desktop-inbox-page.tsx', 'src/app/(portal)/study/inbox/page.tsx'],
  ['desktop-tasks-page.tsx', 'src/app/(portal)/study/tasks/page.tsx'],
  ['desktop-tasks-modals.tsx', 'src/app/(portal)/study/tasks/desktop-tasks-modals.tsx'],
  ['desktop-tasks-quick-add.tsx', 'src/app/(portal)/study/tasks/desktop-tasks-quick-add.tsx'],
  ['desktop-exam-tracks-panel.tsx', 'src/app/(portal)/study/tasks/desktop-exam-tracks-panel.tsx'],
  ['desktop-music-studio.tsx', 'src/components/modules/music/desktop-music-studio.tsx'],
  ['desktop-music-ambient.ts', 'src/components/modules/music/desktop-music-ambient.ts'],
  ['desktop-music-page.tsx', 'src/app/(portal)/music/page.tsx'],
  ['desktop-music-sync-page.tsx', 'src/app/(portal)/music-sync/page.tsx'],
  ['desktop-tasks-shared.ts', 'src/app/(portal)/study/tasks/desktop-tasks-shared.ts'],
  ['desktop-live-activities.ts', 'src/lib/desktop-live-activities.ts'],
  ['float-timetable-page.tsx', 'src/app/float/timetable/page.tsx'],
  ['float-focus-guard-page.tsx', 'src/app/float/focus-guard/page.tsx'],
  ['float-blocked-page.tsx', 'src/app/float/blocked/page.tsx'],
  ['float-plugin-page.tsx', 'src/app/float/plugin/page.tsx'],
  ['float-guide-page.tsx', 'src/app/float/guide/page.tsx'],
  ['float-ai-quick-page.tsx', 'src/app/float/ai-quick/page.tsx'],
  ['float-feynman-page.tsx', 'src/app/float/feynman/page.tsx'],
]) {
  await mkdir(dirname(join(portal, target)), { recursive: true });
  await writeFile(join(portal, target), await readFile(join(root, 'overlays', overlayFile)));
}
// Copy pre-compiled static offline bilingual pack into public/shared/i18n-pack.json (100% offline runtime)
await mkdir(join(portal, 'public/shared'), { recursive: true });
await writeFile(
  join(portal, 'public/shared/i18n-pack.json'),
  await readFile(join(root, 'overlays/desktop-i18n-pack.json')),
);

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
const onboardingImport = "import DesktopOnboardingWizard from '@/components/layout/desktop-onboarding-wizard';";
const domI18nImport = "import DesktopDomI18n from '@/components/layout/desktop-dom-i18n';";
if (!rootLayout.includes(designCssImport)) {
  const cssAnchor = "import './device-workspace.css';";
  if (!rootLayout.includes(cssAnchor)) {
    throw new Error('The upstream RootLayout CSS anchor changed.');
  }
  rootLayout = rootLayout.replace(cssAnchor, `${cssAnchor}\n${designCssImport}\n${bootSplashImport}\n${onboardingImport}\n${domI18nImport}`);
} else {
  if (!rootLayout.includes(onboardingImport)) {
    rootLayout = rootLayout.replace(bootSplashImport, `${bootSplashImport}\n${onboardingImport}`);
  }
  if (!rootLayout.includes(domI18nImport)) {
    rootLayout = rootLayout.replace(onboardingImport, `${onboardingImport}\n${domI18nImport}`);
  }
}
if (!rootLayout.includes('/shared/bilingual-bridge.js')) {
  const siteDialogScript = '<Script src="/shared/site-dialog.js" strategy="beforeInteractive" />';
  if (rootLayout.includes(siteDialogScript)) {
    rootLayout = rootLayout.replace(
      siteDialogScript,
      `${siteDialogScript}<Script src="/shared/bilingual-bridge.js" strategy="beforeInteractive" />`,
    );
  }
}
if (!rootLayout.includes('<DesktopBootSplash />')) {
  const themeAnchor = '<ThemeProvider>{children}</ThemeProvider>';
  if (!rootLayout.includes(themeAnchor)) {
    throw new Error('The upstream RootLayout ThemeProvider anchor changed.');
  }
  rootLayout = rootLayout.replace(themeAnchor, `<DesktopBootSplash /><DesktopOnboardingWizard /><DesktopDomI18n />${themeAnchor}`);
} else {
  if (!rootLayout.includes('<DesktopOnboardingWizard />')) {
    rootLayout = rootLayout.replace('<DesktopBootSplash />', '<DesktopBootSplash /><DesktopOnboardingWizard />');
  }
  if (!rootLayout.includes('<DesktopDomI18n />')) {
    rootLayout = rootLayout.replace('<DesktopOnboardingWizard />', '<DesktopOnboardingWizard /><DesktopDomI18n />');
  }
}
const defaultThemeAnchor = "var s=localStorage.getItem('jackyun_theme'),t=s==='gray'||s==='dark'?s:'light'";
const es2023PolyfillSnippet = "if(!Array.prototype.toSorted){Array.prototype.toSorted=function(fn){return Array.prototype.slice.call(this).sort(fn);};}if(!Array.prototype.toReversed){Array.prototype.toReversed=function(){return Array.prototype.slice.call(this).reverse();};}if(!Array.prototype.toSpliced){Array.prototype.toSpliced=function(){var a=Array.prototype.slice.call(this);Array.prototype.splice.apply(a,arguments);return a;};}if(!Array.prototype.with){Array.prototype.with=function(i,v){var a=Array.prototype.slice.call(this);var idx=i<0?a.length+i:i;if(idx<0||idx>=a.length)throw new RangeError('Invalid index');a[idx]=v;return a;};}if(!Array.prototype.findLast){Array.prototype.findLast=function(fn,t){for(var i=this.length-1;i>=0;i--)if(fn.call(t,this[i],i,this))return this[i];};}if(!Array.prototype.findLastIndex){Array.prototype.findLastIndex=function(fn,t){for(var i=this.length-1;i>=0;i--)if(fn.call(t,this[i],i,this))return i;return -1;};}";
const cryptoPolyfillSnippet = "if(typeof crypto!=='undefined'&&typeof crypto.randomUUID!=='function'&&typeof crypto.getRandomValues==='function'){crypto.randomUUID=function(){var b=new Uint8Array(16);crypto.getRandomValues(b);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;var h='';for(var i=0;i<16;i++)h+=(b[i]<16?'0':'')+b[i].toString(16);return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);};}" + es2023PolyfillSnippet;
if (rootLayout.includes(defaultThemeAnchor)) {
  rootLayout = rootLayout.replace(
    defaultThemeAnchor,
    `${cryptoPolyfillSnippet}var s=localStorage.getItem('jackyun_theme'),t=s==='light'||s==='gray'||s==='dark'?s:'dark'`,
  );
} else if (!rootLayout.includes('Array.prototype.toSorted')) {
  const alreadyDarkAnchor = "var s=localStorage.getItem('jackyun_theme'),t=s==='light'||s==='gray'||s==='dark'?s:'dark'";
  if (rootLayout.includes(alreadyDarkAnchor)) {
    rootLayout = rootLayout.replace(alreadyDarkAnchor, `${es2023PolyfillSnippet}${alreadyDarkAnchor}`);
  }
}
await writeFile(rootLayoutPath, rootLayout);

// 2c. Clean Desktop Settings: hide web-only categories (离线与PWA / 账户与安全 / 手表与设备 / Companion扩展 / 兑换码), keep 连接与同步 (SEIUE), guest banner, web AI quota & web copy
let settingsLatest = await readFile(settings, 'utf8');
const guestBannerAnchor = '{isGuest && <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-[#f9ab00]/40';
if (settingsLatest.includes(guestBannerAnchor)) {
  settingsLatest = settingsLatest.replace(
    guestBannerAnchor,
    "{isGuest && process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1' && <div className=\"mb-5 flex flex-col gap-3 rounded-2xl border border-[#f9ab00]/40",
  );
}
const legacyDesktopCatFilters = [
  "!['offline','account','connections','companion','redemption'].includes(item.id)",
  "!['offline','account','watch','connections','companion','redemption'].includes(item.id)",
];
const newDesktopCatFilter = "!['offline','account','watch','companion','redemption'].includes(item.id)";
const visibleCatAnchor = "return categories.filter((item) => (item.id !== 'redemption' || redemptionVisible) &&";
const desktopCatFilter = `return categories.filter((item) => (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1' || ${newDesktopCatFilter}) && (item.id !== 'redemption' || redemptionVisible) &&`;
let catFilterPatched = false;
for (const oldFilter of legacyDesktopCatFilters) {
  if (settingsLatest.includes(oldFilter)) {
    settingsLatest = settingsLatest.replace(oldFilter, newDesktopCatFilter);
    catFilterPatched = true;
  }
}
if (!catFilterPatched && settingsLatest.includes(visibleCatAnchor) && !settingsLatest.includes(desktopCatFilter)) {
  settingsLatest = settingsLatest.replace(visibleCatAnchor, desktopCatFilter);
}
// Rename 'connections' category to 连接与同步 (Connections & Sync) and mount SeiueScheduleSync in Desktop mode
const oldConnectionsCat = "{ id: 'connections', label: '账户关联', labelEn: 'Connections', icon: 'link', keywords: '滴答清单 Dida365 第三方 任务 同步' },";
const newConnectionsCat = "{ id: 'connections', label: '连接与同步', labelEn: 'Connections & Sync', icon: 'sync', keywords: '连接 同步 SEIUE 希悦 课表 作业 调课 换课 换老师 换教室 滴答清单 Dida365 第三方' },";
if (settingsLatest.includes(oldConnectionsCat)) {
  settingsLatest = settingsLatest.replace(oldConnectionsCat, newConnectionsCat);
}
const seiueSyncImport = "const SeiueScheduleSync = dynamic(() => import('@/components/modules/schedule/seiue-schedule-sync'), { loading: SettingsPanelLoading });\nconst noopSeiueReviewTasks = () => {};";
const accountConnDynamic = "const AccountConnectionsPanel = dynamic(() => import('@/components/settings/account-connections-panel'), { loading: SettingsPanelLoading });";
if (!settingsLatest.includes('SeiueScheduleSync') && settingsLatest.includes(accountConnDynamic)) {
  settingsLatest = settingsLatest.replace(accountConnDynamic, `${accountConnDynamic}\n${seiueSyncImport}`);
}
const webConnectionsPanelAnchor = "{active === 'connections' && (isGuest ? <Panel title={isEn ? 'Connections' : '账户关联'}";
const webConnectionsPanelEnd = "<AccountConnectionsPanel /></Panel>)}";
if (
  settingsLatest.includes(webConnectionsPanelAnchor) &&
  settingsLatest.includes(webConnectionsPanelEnd) &&
  !settingsLatest.includes('JACKYUN_DESKTOP_CONNECTIONS_SYNC')
) {
  settingsLatest = settingsLatest
    .replace(
      webConnectionsPanelAnchor,
      "{active === 'connections' && (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' ? <>{/* JACKYUN_DESKTOP_CONNECTIONS_SYNC */}<Panel title={isEn ? 'Connections & Sync' : '连接与同步'} description={isEn ? 'Connect SEIUE to sync your weekly timetable, homework deadlines, and automatic class, teacher, or room change alerts to the Dynamic Island and Focus Center.' : '连接 SEIUE 希悦同步周课表、作业待办与校历；后台自动检测换课、换老师、换教室并更新课表与灵动岛提示。'}><SeiueScheduleSync selectedDate={new Date().toLocaleDateString('en-CA')} onReviewTasks={noopSeiueReviewTasks} /></Panel></> : (isGuest ? <Panel title={isEn ? 'Connections' : '账户关联'}",
    )
    .replace(webConnectionsPanelEnd, "<AccountConnectionsPanel /></Panel>))}");
}
// Replace web-only AI quota & cloud-proxy panel in Desktop mode with Local AI & TTS panel
const webAiPanelAnchor = "{active === 'ai' && <><Panel title=\"平台额度\"";
if (settingsLatest.includes(webAiPanelAnchor) && !settingsLatest.includes('/* JACKYUN_DESKTOP_AI_SETTINGS */')) {
  settingsLatest = settingsLatest.replace(
    webAiPanelAnchor,
    "{active === 'ai' && (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' ? <>/* JACKYUN_DESKTOP_AI_SETTINGS */<Panel title=\"本地 AI 与模型配置\" description=\"桌面端默认直连本机 LM Studio / Ollama，也支持将个人第三方 API Key 存入 macOS 钥匙串；按 ⌘J 可在任意页面呼出 AI 悬浮快问窗。\"><div className=\"flex flex-wrap gap-3\"><Link href=\"/ai\" className=\"inline-flex items-center gap-2 rounded-xl bg-[var(--foreground)] px-4 py-2.5 text-sm font-semibold text-[var(--background)]\">打开 JackYun AI 工作台</Link><button type=\"button\" onClick={() => window.dispatchEvent(new CustomEvent('jackyun-desktop-ai-ask', {}))} className=\"inline-flex items-center gap-2 rounded-xl border border-[var(--card-border)] px-4 py-2.5 text-sm font-medium text-[var(--foreground)]\">呼出悬浮快问窗 (⌘J)</button></div></Panel><Panel title=\"语音朗读\"><TtsConfigPanel /></Panel></> : <><Panel title=\"平台额度\"",
  ).replace(
    '<Panel title="语音"><TtsConfigPanel /></Panel></>}',
    '<Panel title="语音"><TtsConfigPanel /></Panel></>)}',
  );
}
// Mount Products & Ecosystem tab inside Settings (available in Desktop, LAN, Web, and Mobile)
const productsCatLine = "  { id: 'products', label: '产品与生态', labelEn: 'Products', icon: 'apps', keywords: '产品 下载 客户端 macOS Android Scanner Companion LAN 移动端 products download' },";
const aboutCatAnchor = "  { id: 'about', label: '关于与支持', labelEn: 'About & Support', icon: 'info', keywords: '版本 更新 帮助 注销 version update about' },";
if (!settingsLatest.includes("id: 'products'") && settingsLatest.includes(aboutCatAnchor)) {
  settingsLatest = settingsLatest.replace(aboutCatAnchor, `${productsCatLine}\n${aboutCatAnchor}`);
}
const productsImportLine = "const DesktopProductsPanel = dynamic(() => import('@/components/settings/desktop-products-panel'), { loading: SettingsPanelLoading });";
if (!settingsLatest.includes('DesktopProductsPanel') && settingsLatest.includes(accountConnDynamic)) {
  settingsLatest = settingsLatest.replace(accountConnDynamic, `${accountConnDynamic}\n${productsImportLine}`);
}
const aboutSectionAnchor = "{active === 'about' && <>";
if (!settingsLatest.includes("{active === 'products'") && settingsLatest.includes(aboutSectionAnchor)) {
  settingsLatest = settingsLatest.replace(aboutSectionAnchor, `{active === 'products' && <DesktopProductsPanel />}\n        ${aboutSectionAnchor}`);
}
// Clean up web-only phrasing in Settings panels for Desktop mode
settingsLatest = settingsLatest
  .replace('每个页面独立调整；保存后立即生效，并在登录后同步到云端。', '每个页面独立调整；保存后立即在本机生效。')
  .replace('登录后的启动页面', '桌面启动页面')
  .replace('完成登录后默认打开的模块', '启动应用后默认打开的页面')
  .replace('自动跟随浏览器，或固定使用中国标准时间', '自动跟随系统时区，或固定使用中国标准时间')
  .replace('网站通知', '桌面通知')
  .replace('修改会先保留为草稿，点击保存后才应用并同步。', '修改会先保留为草稿，点击保存后立即应用到本机。')
  .replace('本地备份与云端备份', '本机增量备份')
  .replace('本机每个有数据的页面最多自动保留十个增量恢复版本；已有服务器备份可按需查看。', '本机每个有数据的页面最多自动保留 10 个增量恢复快照，可随时一键回滚。');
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
const cueContextSyncMarker = '/* JACKYUN_DESKTOP_CUE_CONTEXT_SYNC */';
const stepCueAnchor = '  const stepCueId = useRef(current?.id);\n  useEffect(() => {\n    if (current?.id === stepCueId.current) return;\n    stepCueId.current = current?.id;\n    setRevealedStepCount(0);\n  }, [current?.id]);';
if (!schedule.includes(cueContextSyncMarker) && schedule.includes(stepCueAnchor)) {
  schedule = schedule.replace(
    stepCueAnchor,
    `${stepCueAnchor}\n\n  ${cueContextSyncMarker}\n  useEffect(() => {\n    if (typeof window === 'undefined' || process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;\n    if (!current) {\n      window.dispatchEvent(new CustomEvent('jackyun-desktop-context-change', { detail: { scopeKey: null, clear: true } }));\n      return;\n    }\n    const lines = [\n      current.subjectName ? \`科目：\${current.subjectName}\` : '',\n      current.unit ? \`单元：\${current.unit}\` : '',\n      \`题目：\${current.prompt}\`,\n      current.subtitle ? \`补充：\${current.subtitle}\` : '',\n      revealed && current.answer ? \`参考答案：\${current.answer}\` : '',\n      revealed && current.markingPoints?.length ? \`得分点：\${current.markingPoints.join('；')}\` : '',\n      !revealed ? '（当前学生尚未翻看答案，请优先引导回忆与启发，不要直接泄露全部答案）' : '',\n    ].filter(Boolean);\n    window.dispatchEvent(new CustomEvent('jackyun-desktop-context-change', {\n      detail: {\n        scopeKey: \`cue:\${current.id}\`,\n        kind: 'cue',\n        context: lines.join('\\n'),\n        contextLabel: \`CUE · \${current.subjectName || '复习'}\`,\n        subject: current.subjectName,\n        unit: current.unit,\n      },\n    }));\n  }, [current, revealed]);\n  useEffect(() => {\n    if (typeof window === 'undefined' || process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;\n    return () => {\n      window.dispatchEvent(new CustomEvent('jackyun-desktop-context-change', { detail: { scopeKey: null, clear: true } }));\n    };\n  }, []);`,
  );
}
const cueAiBtnMarker = '/* JACKYUN_DESKTOP_CUE_INLINE_AI */';
const cueShuffleAnchor = '<button type="button" onClick={toggleShuffle}';
if (!schedule.includes(cueAiBtnMarker) && schedule.includes(cueShuffleAnchor)) {
  const cueAiButton = `{/* JACKYUN_DESKTOP_CUE_INLINE_AI */}{process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' && current && <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('jackyun-desktop-ai-ask', { detail: { scopeKey: 'cue:' + current.id, kind: 'cue', context: [current.subjectName, current.unit, current.prompt, current.subtitle, current.answer ? '参考答案：' + current.answer : '', current.markingPoints?.length ? '得分点：' + current.markingPoints.join('；') : ''].filter(Boolean).join('\\n'), contextLabel: '当前 CUE · ' + (current.subjectName || '复习'), subject: current.subjectName, unit: current.unit } }))} aria-label="用悬浮 AI 讲解当前 CUE" title="原地呼出 AI 悬浮窗（不离开当前复习）" className="inline-flex h-10 shrink-0 items-center gap-1 rounded-full border border-[var(--brand)]/50 bg-[var(--brand)]/10 px-3 text-xs font-semibold text-[var(--brand)] hover:bg-[var(--brand)]/20"><span aria-hidden="true" className="material-icons-round text-base">auto_awesome</span><span className="hidden sm:inline">问 AI</span></button>}
          ${cueShuffleAnchor}`;
  schedule = schedule.replace(cueShuffleAnchor, cueAiButton);
}
schedule = schedule.replace('<DesktopCueTransfer />', '<DesktopCueTransfer onOpenManager={() => setCueManager(true)} />');
const cueTransferImport = "import DesktopCueTransfer from './desktop-cue-transfer';";
if (!schedule.includes(cueTransferImport)) {
  const transferMountAnchor = '{universeEnabled && <button type="button" onClick={() => setStarSummary(\'album\')} className="min-h-10 rounded-lg border border-[var(--card-border)] px-3">我的星空收藏</button>}\n          </div>\n        </details>';
  if (schedule.includes(cueImport) && schedule.includes(transferMountAnchor)) {
    schedule = schedule
      .replace(cueImport, `${cueImport}\n${cueTransferImport}`)
      .replace(
        transferMountAnchor,
        `${transferMountAnchor}\n        {process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' && <DesktopCueTransfer onOpenManager={() => setCueManager(true)} />}`,
      );
  }
}
// Keep all forward navigation paths connected to the automatic retry scheduler.
const cueRetryReplacements = [
  ["    if (offset > 0 && currentIndex === groupEnd - 1 && groupIndex < groupCount - 1) { setIndex(groupEnd); setRevealed(false); setSelectedChoice(undefined); queueMicrotask(() => studyRef.current?.focus()); return; }", "    if (offset > 0) { advance(Math.min(cues.length - 1, currentIndex + 1)); return; }"],
  ["disabled={!practice.active && index >= cues.length - 1}", "disabled={!practice.active && index >= cues.length - 1 && !(automaticPractice && roundComplete && practice.pending.length)}"],
  ["disabled={!practice.active && currentIndex >= cues.length - 1}", "disabled={!practice.active && currentIndex >= cues.length - 1 && !(automaticPractice && roundComplete && practice.pending.length)}"],
  [`setGroupSummaryIndex(null); setIndex(groupEnd); setRevealed(false); setSelectedChoice(undefined); queueMicrotask(() => studyRef.current?.focus()); }} className="min-h-11 rounded-full bg-[var(--brand)]`, `setGroupSummaryIndex(null); advance(groupEnd); }} className="min-h-11 rounded-full bg-[var(--brand)]`],
];
const retryOld = "state.mode && roundComplete, practicePolicy, state.mode && roundComplete";
const retryIntermediate = "roundComplete, practicePolicy, state.mode && roundComplete";
const retryFixed = "roundComplete, practicePolicy, false, Boolean(state.mode)";
if (schedule.includes(retryOld)) schedule = schedule.replace(retryOld, retryFixed);
else if (schedule.includes(retryIntermediate)) schedule = schedule.replace(retryIntermediate, retryFixed);
else if (!schedule.includes(retryFixed)) throw new Error('CUE retry dispatch anchor changed');
for (const [before, after] of cueRetryReplacements) {
  if (schedule.includes(before)) schedule = schedule.replace(before, after);
  else if (!schedule.includes(after)) throw new Error(`CUE retry navigation anchor changed: ${before.slice(0, 70)}`);
}
const cueSummaryAnchor = '            {firstWeakCueIndex >= 0 && <button type="button"';
const cueSummaryRetry = '            {roundComplete && automaticPractice && practice.pending.length > 0 && <button type="button" onClick={() => { setGroupSummaryIndex(null); setPractice(state => enterCuePractice(state, Date.now(), undefined, cues[currentIndex]?.id, true, true, practicePolicy)); }} className="min-h-11 rounded-full border border-[var(--card-border)] px-5 text-sm font-semibold">进入待重练 · {practice.pending.length} 条</button>}\n';
schedule = schedule.replace(/^.*advance\(currentIndex\).*进入待重练.*\n/gm, '');
if (!schedule.includes(cueSummaryRetry)) {
  if (!schedule.includes(cueSummaryAnchor)) throw new Error('CUE group summary anchor changed');
  schedule = schedule.replace(cueSummaryAnchor, cueSummaryRetry + cueSummaryAnchor);
}
const cueBudgetImport = "import DesktopCueBudgetPanel from './desktop-cue-budget-panel';";
if (!schedule.includes(cueBudgetImport)) {
  schedule = schedule.replace(cueImport, `${cueImport}\n${cueBudgetImport}`);
}
if (!schedule.includes('<DesktopCueBudgetPanel')) {
  const mount = "      {view === 'cue' && ready && <CueEntryPreview";
  if (!schedule.includes(mount)) throw new Error('Desktop CUE budget view anchor changed');
  schedule = schedule.replace(mount, `      {view === 'cue' && ready && <DesktopCueBudgetPanel state={state} today={dateKey(now)} onSchedule={scheduleCueBudget} onStartNow={startBudgetCueStudy} />}\n${mount}`);
}
// Companion daily deferrals never become assessments or retry cards.
const companionSkipPatches = [
  ['  ratedGrade?: FsrsGrade;\n  isRetry?: boolean;', '  ratedGrade?: FsrsGrade;\n  skipped?: boolean;\n  isRetry?: boolean;'],
  ['  const aiBatchFirstSentRef = useRef(false);', '  const aiBatchFirstSentRef = useRef(false);\n  const companionDeferredRef = useRef(new Map<string, string>());'],
  ['const isExcluded = (id: string) => Boolean(assessments[id] || extraExcludeIds?.has(id) || prevBatchIdSet.has(id));', 'const isDeferred = (id: string) => companionDeferredRef.current.get(id) === dateKey(new Date()) || cueById.get(id)?.reviewSkippedOn === dateKey(new Date());\n    const isExcluded = (id: string) => Boolean(isDeferred(id) || assessments[id] || extraExcludeIds?.has(id) || prevBatchIdSet.has(id));'],
  ['.filter((item) => !extraExcludeIds?.has(item.cueId) && !prevBatchIdSet.has(item.cueId)', '.filter((item) => !isDeferred(item.cueId) && !extraExcludeIds?.has(item.cueId) && !prevBatchIdSet.has(item.cueId)'],
  ['const anchor = (current && !assessments[current.id] && !retryIdSet.has(current.id)', 'const anchor = (current && !isExcluded(current.id) && !retryIdSet.has(current.id)'],
  ["          } else if (cmd.type === 'batch-rate' && Array.isArray(cmd.ratings)", "          } else if ((cmd.type === 'batch-skip' || cmd.type === 'batch-unskip') && cmd.cueId && cmd.date === dateKey(new Date())) {\n            const skip = cmd.type === 'batch-skip';\n            if (skip) companionDeferredRef.current.set(cmd.cueId, cmd.date); else companionDeferredRef.current.delete(cmd.cueId);\n            onSkipToday(cmd.cueId, cmd.date, skip);\n            setAiBatchItems(prev => prev.map(item => item.cueId === cmd.cueId ? { ...item, skipped: skip } : item));\n          } else if (cmd.type === 'batch-rate' && Array.isArray(cmd.ratings)"],
  ['**按我已学范围评定通过**', '若我明确要求跳过整张卡或整张卡未学过，输出 [[JY: 实际编号=SKIP]] 暂缓今日复习，不评分、不讲解、不再提问；部分未学先询问是否暂缓'],
  ['**未学/超纲内容按已学范围通过不扣分**', '整张卡未学过或明确跳过时输出 [[JY: 实际编号=SKIP]]，不评分、不再提问，继续其余卡'],
];
for (const [before, after] of companionSkipPatches) {
  if (schedule.includes(after)) continue;
  if (!schedule.includes(before)) throw new Error('Companion daily skip anchor changed: ' + before.slice(0, 100));
  schedule = schedule.replace(before, after);
}
// Explicit Companion corrections replace original assessment, not the spaced-retry attempt.
const correctionPatches = [
  ['const rateCueById = useCallback((targetCueId: string, status: LearningStatus, grade: FsrsGrade) => {', 'const rateCueById = useCallback((targetCueId: string, status: LearningStatus, grade: FsrsGrade, correction = false) => {'],
  ['const isRetryCard = practice.pending.some((item) => item.cueId === cleanId);', 'const isRetryCard = !correction && practice.pending.some((item) => item.cueId === cleanId);'],
  ['latest.rateCueById(r.cueId, st, g);', 'latest.rateCueById(r.cueId, st, g, r.correction === true);'],
  ['missedPoints?: number[] }) =>', 'missedPoints?: number[]; correction?: boolean }) =>'],
  ['...(matched.hitPoints ? { hitPoints: matched.hitPoints } : {}),', 'hitPoints: matched.hitPoints || [],'],
  ['...(matched.missedPoints ? { missedPoints: matched.missedPoints } : {}),', 'missedPoints: matched.missedPoints || [],'],
  ['同步标签用 A/B/C/D 如', '首次评分误判时用 [[JY_CORRECT: 实际编号=A|M+1,2]] 更正原档；教学后复测只写正文；同步标签用 A/B/C/D 如'],
];
for (const [before, after] of (schedule.includes('correction = false, pointRecall?') ? [] : correctionPatches)) {
  if (!schedule.includes(after)) {
    if (!schedule.includes(before)) throw new Error('Companion correction anchor changed: '+before);
    schedule = schedule.replace(before, after);
  }
}
schedule = schedule.replace('const fresh = correction || !alreadyAssessed || isRetryCard;', 'const fresh = !alreadyAssessed || isRetryCard;');
const reviewLogicPath = join(portal, 'src/lib/learning/schedule-control.ts');
let reviewLogic = await readFile(reviewLogicPath, 'utf8');
// Clear stale weak evidence on genuine same-session correction.
reviewLogic = reviewLogic.replace('sameDayWeak, ...(weakestStatus ? { weakestStatus } : {}), ...(practiceAttempts ?', 'sameDayWeak, weakestStatus, ...(practiceAttempts ?');
// Three-way CUE evidence flows from Companion through desktop draft and the real review history.
const pointRecallType = "{total:number;independent:number[];hinted:number[];missed:number[]}";
const pointPatches = [
  ['  hitPoints?: number[];\n  missedPoints?: number[];', '  hitPoints?: number[];\n  missedPoints?: number[];\n  pointRecall?: '+pointRecallType+';'],
  ['nextVerifyPrompt?: string })', 'nextVerifyPrompt?: string; pointRecall?: '+pointRecallType+' })'],
  ['correction = false) => {\n    const cleanId', 'correction = false, pointRecall?: '+pointRecallType+') => {\n    const cleanId'],
  ['recallMode: currentRecallMode,\n    });\n  }, [assessments, currentRecallMode, fsrsConfig, onAssessment, practice.pending', 'recallMode: pointRecall?.hinted.length ? \'hinted\' : pointRecall && pointRecall.independent.length===pointRecall.total ? \'independent\' : currentRecallMode, pointRecall,\n    });\n  }, [assessments, currentRecallMode, fsrsConfig, onAssessment, practice.pending'],
  ['missedPoints?: number[]; correction?: boolean })', 'missedPoints?: number[]; correction?: boolean; pointRecall?: '+pointRecallType+' })'],
  ['grade: FsrsGrade; hitPoints?: number[]; missedPoints?: number[] }>();', 'grade: FsrsGrade; hitPoints?: number[]; missedPoints?: number[]; pointRecall?: '+pointRecallType+' }>();'],
  ['latest.rateCueById(r.cueId, st, g, r.correction === true);','latest.rateCueById(r.cueId, st, g, r.correction === true, r.pointRecall);'],
  ['                  grade: g,\n                  ...(Array.isArray(r.hitPoints)', '                  grade: g, pointRecall:r.pointRecall,\n                  ...(Array.isArray(r.hitPoints)'],
  ['                    missedPoints: matched.missedPoints || [],','                    missedPoints: matched.missedPoints || [], pointRecall:matched.pointRecall,'],
  ["if (Array.isArray(r.missedPoints) && r.missedPoints.length > 0) {","if (r.pointRecall?.missed.length || r.pointRecall?.hinted.length) {"],
  ['for (const idx of r.missedPoints) {','for (const idx of [...r.pointRecall!.missed,...r.pointRecall!.hinted]) {'],
  [ "`漏采分点：${pt.trim().slice(0, 100)}`", "`${r.pointRecall!.hinted.includes(idx)?'提示后答出':'未答出'}：${pt.trim().slice(0, 100)}`" ],
  ['...(extra?.nextVerifyPrompt!==undefined?{nextVerifyPrompt:extra.nextVerifyPrompt}:{})', '...(extra?.nextVerifyPrompt!==undefined?{nextVerifyPrompt:extra.nextVerifyPrompt}:{}), ...(extra?.pointRecall?{pointRecall:extra.pointRecall}:{})'],
];
for (const [before,after] of pointPatches) {
  if (!schedule.includes(after)) {
    if (!schedule.includes(before)) throw new Error('Three-color CUE anchor changed: '+before.slice(0,100));
    schedule=schedule.replaceAll(before,after);
  }
}
schedule=schedule.replaceAll('必须记入 `M-`','必须记入 `M~`').replaceAll('改对的点记 `M-`','改对的点记 `M~`');
const triadRule = '三色采分点：M+ 独立答出；M~ 实质提示后自己答出（黄色，不算首次独立成功）；M- 尝试提示后仍不能答出（红色），未核实不标红。输出三类，空类用0，如 [[JY: 实际编号=C|M+1|M~2|M-3]]。已经评分后补充提示结果用 JY_CORRECT 更正采分点，保留首次独立档位。';
if(!schedule.includes(triadRule)) {
  schedule=schedule.replace("      '   - **A（秒过）", "      '"+triadRule+"',\n      '   - **A（秒过）");
  schedule=schedule.replace('继续按刚才的规则（','继续按刚才的规则（'+triadRule+'；');
}
const reviewPatches = [
 ['export interface CueReview {','export interface CueReview {\n  pointRecall?: FsrsReviewEvidence[\'pointRecall\'];'],
 ['export interface CueAssessment {','export interface CueAssessment {\n  pointRecall?: FsrsReviewEvidence[\'pointRecall\'];'],
 ['buildEvidence(cue.id, assessment.focusSeconds)','{...buildEvidence(cue.id, assessment.focusSeconds), pointRecall:assessment.pointRecall}'],
 ['...(assessment.recallMode ? { recallMode: assessment.recallMode } : {}),','...(assessment.recallMode ? { recallMode: assessment.recallMode } : {}), ...(assessment.pointRecall?{pointRecall:assessment.pointRecall}:{}),'],
 ['const evidence: FsrsReviewEvidence = {','const evidence: FsrsReviewEvidence = {\n    pointRecall:assessment.pointRecall,'],
];
for(const [before,after] of reviewPatches) {
  if(!reviewLogic.includes(after)) {if(!reviewLogic.includes(before)) throw new Error('CUE history anchor changed: '+before);reviewLogic=reviewLogic.replaceAll(before,after);}
}
// Practice retries do not rewrite the original independent point evidence.
reviewLogic=reviewLogic.replace('review.id === existing.id ? { ...review, ...(assessment.grade ? { fsrsGrade: assessment.grade } : {}), ...(assessment.recallMode ? { recallMode: assessment.recallMode } : {}), ...(assessment.pointRecall?{pointRecall:assessment.pointRecall}:{}),', 'review.id === existing.id ? { ...review, ...(assessment.grade ? { fsrsGrade: assessment.grade } : {}), ...(assessment.recallMode && !practice ? { recallMode: assessment.recallMode } : {}), pointRecall:practice?existing.pointRecall:assessment.pointRecall,');
await writeFile(reviewLogicPath, reviewLogic);
await writeFile(schedulePath, schedule);

// 3b. Suppress web cloud DeferredAiChat FAB in Desktop mode (replaced by local DesktopAiEverywhere)
const deferredAiPath = join(portal, 'src/components/modules/deferred-ai-chat.tsx');
let deferredAiSrc = await readFile(deferredAiPath, 'utf8');
const deferredAiMarker = '/* JACKYUN_DESKTOP_USE_LOCAL_AI_FAB */';
if (!deferredAiSrc.includes(deferredAiMarker)) {
  const fnAnchor = 'export default function DeferredAiChat() {';
  if (deferredAiSrc.includes(fnAnchor)) {
    deferredAiSrc = deferredAiSrc.replace(
      fnAnchor,
      `${fnAnchor}\n  ${deferredAiMarker}\n  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1') return null;`,
    );
    await writeFile(deferredAiPath, deferredAiSrc);
  }
}

// 4. Patch public/shared/error-notices.js: Desktop-accurate error messages, auto-heal stale ChunkLoadError, and strict crash-only allowlist
const errorNoticesPath = join(portal, 'public/shared/error-notices.js');
let errorNotices = await readFile(errorNoticesPath, 'utf8');
const desktopCatalogMarker = '/* JACKYUN_DESKTOP_LOCAL_ERROR_COPY_V1 */';
if (!errorNotices.includes(desktopCatalogMarker)) {
  const catalogAnchor = 'window.JackyunResolveErrorCode=';
  if (errorNotices.includes(catalogAnchor)) {
    const desktopCopyBlock = `${desktopCatalogMarker}
if(typeof location!=='undefined'&&(location.hostname==='127.0.0.1'||location.hostname==='localhost')&&window.JackyunErrorCatalog){
  if(window.JackyunErrorCatalog['JY-4002'])window.JackyunErrorCatalog['JY-4002'].message='本地页面模块版本已更新或缓存过期，请刷新页面重新加载（非网络问题）。';
  if(window.JackyunErrorCatalog['JY-2001'])window.JackyunErrorCatalog['JY-2001'].message='本地桌面服务连接中断，请尝试刷新页面或重启 JackYun Desktop。';
  if(window.JackyunErrorCatalog['JY-2004'])window.JackyunErrorCatalog['JY-2004'].message='该服务在本地桌面模式下暂不可用或未启动。';
  if(window.JackyunErrorCatalog['JY-3101'])window.JackyunErrorCatalog['JY-3101'].message='本机磁盘或 SQLite 写入失败，请检查本机可用磁盘空间。';
}
${catalogAnchor}`;
    errorNotices = errorNotices.replace(catalogAnchor, desktopCopyBlock);
  }
}
const chunkHealMarker = '/* JACKYUN_DESKTOP_CHUNK_AUTO_HEAL_V1 */';
if (!errorNotices.includes(chunkHealMarker)) {
  const healAnchor = 'const desktopCrashAllowlist = new Set(';
  if (errorNotices.includes(healAnchor)) {
    errorNotices = errorNotices.replace(
      healAnchor,
      `${chunkHealMarker}
    if (isDesktopLocal && code === 'JY-4002') {
      try {
        const last = Number(sessionStorage.getItem('jy_chunk_reload_at') || 0);
        if (Date.now() - last > 15000) {
          sessionStorage.setItem('jy_chunk_reload_at', String(Date.now()));
          location.reload();
          return;
        }
      } catch {}
    }
    ${healAnchor}`,
    );
  }
}
const crashOnlyMarker = '/* JACKYUN_DESKTOP_CRASH_ONLY_V2 */';
if (!errorNotices.includes(crashOnlyMarker)) {
  const reportAnchor = '    if(input.silent===true || isMuted(code,now))return;';
  const oldQuietBlockRegex = /\/\* JACKYUN_DESKTOP_OFFLINE_QUIET \*\/[\s\S]*?if\(input\.silent===true \|\| isMuted\(code,now\)\)return;/;
  const crashAllowBlock = `${crashOnlyMarker}
    const isDesktopLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
    if (isDesktopLocal && code === 'JY-4002') {
      try {
        const last = Number(sessionStorage.getItem('jy_chunk_reload_at') || 0);
        if (Date.now() - last > 15000) {
          sessionStorage.setItem('jy_chunk_reload_at', String(Date.now()));
          location.reload();
          return;
        }
      } catch {}
    }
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
}
await writeFile(errorNoticesPath, errorNotices);

// 4b. Replace PortalError & GlobalError boundaries with Desktop-aware self-healing recovery (catches WebKit module/chunk errors + hard reload)
const portalErrorPath = join(portal, 'src/app/(portal)/error.tsx');
await writeFile(portalErrorPath, `'use client';

import { useEffect, useState } from 'react';
import { getStoredLanguage } from '@/lib/i18n';

export default function PortalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const isChunkError = /ChunkLoadError|Loading chunk|CSS_CHUNK_LOAD_FAILED|Importing a module script failed|Failed to fetch dynamically imported module|Load failed/i.test(\`\${error?.name || ''} \${error?.message || ''}\`);
  const [isEn, setIsEn] = useState(false);

  useEffect(() => {
    setIsEn(getStoredLanguage() === 'en');
    console.error('[portal-error]', error);
    if (isChunkError) {
      try {
        const last = Number(sessionStorage.getItem('jy_chunk_reload_at') || 0);
        if (Date.now() - last > 10000) {
          sessionStorage.setItem('jy_chunk_reload_at', String(Date.now()));
          window.location.replace(window.location.href);
        }
      } catch {
        window.location.reload();
      }
    }
  }, [error, isChunkError]);

  return (
    <section className="mx-auto my-8 max-w-xl rounded-2xl border border-rose-500/30 bg-[var(--card)] p-6 text-[var(--foreground)] shadow-lg">
      <h1 className="text-lg font-semibold text-rose-500">
        {isChunkError
          ? (isEn ? 'Refreshing Updated Local Assets…' : '正在刷新本地新版资源…')
          : (isEn ? 'Module Interrupted — Ready to Recover' : '当前模块临时中断，可一键恢复')}
      </h1>
      <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground)]">
        {isChunkError
          ? (isEn
              ? 'Detected updated local page assets (not a network issue). Your SQLite data is completely safe.'
              : '检测到本地页面模块已更新（非网络问题），你的本机数据完全安全。如果未自动恢复，请点击下方刷新。')
          : (isEn
              ? 'Your local SQLite and study data are safe. Review the details below and click Refresh or Back to Home:'
              : '你的本机 SQLite 与学习数据不会丢失。以下是具体错误原因，可立即刷新页面或返回工作台：')}
      </p>
      {error?.message && (
        <pre className="mt-3 max-h-32 overflow-auto whitespace-pre-wrap rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3 font-mono text-xs text-rose-500">
          {error.name ? \`\${error.name}: \` : ''}{error.message}
        </pre>
      )}
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={() => window.location.replace(window.location.href)}
          className="rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)]"
        >
          {isEn ? 'Hard Refresh' : '强制刷新页面'}
        </button>
        <button
          type="button"
          onClick={reset}
          className="rounded-xl border border-[var(--card-border)] px-4 py-2 text-xs font-medium text-[var(--foreground)]"
        >
          {isEn ? 'Retry Module' : '重试当前模块'}
        </button>
        <a
          href="/dashboard"
          className="rounded-xl border border-[var(--card-border)] px-4 py-2 text-xs font-medium text-[var(--muted-foreground)]"
        >
          {isEn ? 'Back to Home' : '返回工作台首页'}
        </a>
      </div>
    </section>
  );
}
`);

const globalErrorPath = join(portal, 'src/app/global-error.tsx');
await writeFile(globalErrorPath, `'use client';

import { useEffect } from 'react';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const isRecoverableAssetError = /ChunkLoadError|Loading chunk|CSS_CHUNK_LOAD_FAILED|Importing a module script failed|Failed to fetch dynamically imported module|Load failed|Hydration/i.test(\`\${error?.name || ''} \${error?.message || ''}\`);

  useEffect(() => {
    console.error('[desktop-global-error]', error);
    if (isRecoverableAssetError) {
      try {
        const last = Number(sessionStorage.getItem('jy_global_reload_at') || 0);
        if (Date.now() - last > 10000) {
          sessionStorage.setItem('jy_global_reload_at', String(Date.now()));
          window.location.replace(window.location.href);
        }
      } catch {
        window.location.reload();
      }
    }
  }, [error, isRecoverableAssetError]);

  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#09090b', color: '#f4f4f5', fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif', padding: 24 }}>
        <main style={{ width: '100%', maxWidth: 520, borderRadius: 20, border: '1px solid rgba(255,255,255,0.1)', background: '#111114', padding: 28, boxShadow: '0 24px 60px rgba(0,0,0,0.55)' }}>
          <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: '#fb7185' }}>
            {isRecoverableAssetError ? '本地模块资源正在自动恢复…' : '工作台页面遇到临时异常'}
          </h1>
          <p style={{ marginTop: 10, fontSize: 13, lineHeight: 1.6, color: '#a1a1aa' }}>
            你的本机 SQLite 学习数据完全安全。可点击下方按钮强制重新加载当前视图或返回工作台首页。
          </p>
          {error?.message && (
            <pre style={{ marginTop: 12, maxHeight: 140, overflow: 'auto', whiteSpace: 'pre-wrap', borderRadius: 12, border: '1px solid rgba(255,255,255,0.08)', background: '#09090b', padding: 12, fontSize: 11, color: '#fda4af' }}>
              {error.name ? \`\${error.name}: \` : ''}{error.message}
            </pre>
          )}
          <div style={{ marginTop: 18, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button type="button" onClick={() => window.location.replace(window.location.href)} style={{ border: 0, borderRadius: 10, background: '#f4f4f5', color: '#09090b', padding: '9px 16px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              强制刷新页面
            </button>
            <button type="button" onClick={reset} style={{ border: '1px solid rgba(255,255,255,0.14)', borderRadius: 10, background: 'transparent', color: '#f4f4f5', padding: '9px 16px', fontSize: 12, fontWeight: 500, cursor: 'pointer' }}>
              重试渲染
            </button>
            <a href="/dashboard" style={{ border: '1px solid rgba(255,255,255,0.14)', borderRadius: 10, padding: '9px 16px', fontSize: 12, color: '#a1a1aa', textDecoration: 'none' }}>
              返回首页工作台
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
`);

// 5. Patch src/app/(portal)/layout.tsx: skip server-side Supabase auth check in Desktop offline mode & mount DesktopPluginHost
const layoutPath = join(portal, 'src/app/(portal)/layout.tsx');
let layout = await readFile(layoutPath, 'utf8');
const pluginHostImport = "import DesktopPluginHost from '@/components/layout/desktop-plugin-host';";
const workspaceTabsImport = "import DesktopWorkspaceTabs from '@/components/layout/desktop-workspace-tabs';";
if (!layout.includes(pluginHostImport)) {
  const layoutImportAnchor = "import FlyingTimer from '@/components/modules/floating-timer';";
  const layoutMountAnchor = '<FlyingTimer />';
  if (!layout.includes(layoutImportAnchor) || !layout.includes(layoutMountAnchor)) {
    throw new Error('The upstream PortalLayout changed; review DesktopPluginHost overlay.');
  }
  layout = layout
    .replace(layoutImportAnchor, `${layoutImportAnchor}\n${pluginHostImport}\n${workspaceTabsImport}`)
    .replace(layoutMountAnchor, `${layoutMountAnchor}<DesktopPluginHost />`);
} else if (!layout.includes(workspaceTabsImport)) {
  layout = layout.replace(pluginHostImport, `${pluginHostImport}\n${workspaceTabsImport}`);
}
if (!layout.includes('<DesktopWorkspaceTabs />')) {
  const mainTagAnchor = '<main data-portal-main';
  if (layout.includes(mainTagAnchor)) {
    layout = layout.replace(mainTagAnchor, `<DesktopWorkspaceTabs />${mainTagAnchor}`);
  }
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

// 7. Patch src/components/layout/sidebar.tsx: mount DesktopSidebarPlugins right below the System group at the bottom of the sidebar nav
const sidebarPath = join(portal, 'src/components/layout/sidebar.tsx');
let sidebar = await readFile(sidebarPath, 'utf8');
const sidebarPluginImport = "import DesktopSidebarPlugins from '@/components/layout/desktop-sidebar-plugins';";
const sidebarPluginTag = '<DesktopSidebarPlugins collapsed={collapsed && !mobileViewport} />';
const sidebarImportAnchor = "import BrandLogo from '@/components/brand-logo';";
let sidebarChanged = false;
if (!sidebar.includes(sidebarPluginImport)) {
  if (!sidebar.includes(sidebarImportAnchor)) {
    throw new Error('The upstream Sidebar changed; review DesktopSidebarPlugins overlay.');
  }
  sidebar = sidebar.replace(sidebarImportAnchor, `${sidebarImportAnchor}\n${sidebarPluginImport}`);
  sidebarChanged = true;
}
// Remove any previous top-of-nav placement
const topPlacementRegex = /(<nav className="min-h-0 flex-1 overflow-y-auto px-2 py-3 \[scrollbar-width:none\] \[&::-webkit-scrollbar\]:hidden">)\r?\n\s*<DesktopSidebarPlugins collapsed=\{collapsed && !mobileViewport\} \/>/;
if (topPlacementRegex.test(sidebar)) {
  sidebar = sidebar.replace(topPlacementRegex, '$1');
  sidebarChanged = true;
}
// Mount right below orderedGroups (i.e. below the System group) before </nav>
const navEndRegex = /(\s*\}\)\}\r?\n)(\s*<\/nav>)/;
if (!sidebar.includes(sidebarPluginTag)) {
  if (!navEndRegex.test(sidebar)) {
    throw new Error('The upstream Sidebar nav end changed; review DesktopSidebarPlugins overlay.');
  }
  sidebar = sidebar.replace(navEndRegex, `$1        ${sidebarPluginTag}\n$2`);
  sidebarChanged = true;
}
if (sidebarChanged) {
  await writeFile(sidebarPath, sidebar);
}

// 7b. Elevate major built-in Desktop features (任务安排、课表与专注、本地笔记库) into the native 学习 (learning) navigation group
const navPath = join(portal, 'src/lib/navigation.ts');
let navSrc = await readFile(navPath, 'utf8');
const tasksNavEntry = "  { id: 'study-tasks', labelKey: 'nav.study-tasks', icon: 'checklist', href: '/study/tasks', group: 'learning', protected: true },";
const focusNavEntry = "  { id: 'focus', labelKey: 'nav.focus', icon: 'shield', href: '/focus', group: 'learning', protected: true },";
const notesNavEntry = "  { id: 'notes', labelKey: 'nav.notes', icon: 'edit_note', href: '/notes', group: 'learning', protected: true },";
const scheduleNavAnchor = "  { id: 'schedule', labelKey: 'nav.schedule', icon: 'calendar_month', href: '/schedule', group: 'learning' },";
if (!navSrc.includes("id: 'study-tasks'") && navSrc.includes(scheduleNavAnchor)) {
  navSrc = navSrc.replace(scheduleNavAnchor, `${tasksNavEntry}\n${scheduleNavAnchor}`);
}
if (!navSrc.includes("id: 'focus'") && navSrc.includes(scheduleNavAnchor)) {
  navSrc = navSrc.replace(scheduleNavAnchor, `${focusNavEntry}\n${scheduleNavAnchor}`);
}
if (!navSrc.includes("id: 'notes'") && navSrc.includes(scheduleNavAnchor)) {
  navSrc = navSrc.replace(scheduleNavAnchor, `${notesNavEntry}\n${scheduleNavAnchor}`);
}
await writeFile(navPath, navSrc);

const i18nPath = join(portal, 'src/lib/i18n.ts');
let i18nSrc = await readFile(i18nPath, 'utf8');
const i18nAnchor = "  'nav.schedule':";
if (!i18nSrc.includes("'nav.study-tasks'") && i18nSrc.includes(i18nAnchor)) {
  i18nSrc = i18nSrc.replace(i18nAnchor, "  'nav.study-tasks':          { zh: '任务安排',             en: 'Task Planner' },\n" + i18nAnchor);
}
if (!i18nSrc.includes("'nav.focus'") && i18nSrc.includes(i18nAnchor)) {
  i18nSrc = i18nSrc.replace(i18nAnchor, "  'nav.focus':                { zh: '课表与专注',           en: 'Timetable & Focus' },\n" + i18nAnchor);
}
if (!i18nSrc.includes("'nav.notes'") && i18nSrc.includes(i18nAnchor)) {
  i18nSrc = i18nSrc.replace(i18nAnchor, "  'nav.notes':                { zh: '本地笔记库',           en: 'Notes Vault' },\n" + i18nAnchor);
}
await writeFile(i18nPath, i18nSrc);

// 8. Patch src/components/layout/topbar.tsx: add Quick Plugin Launcher + Multi-Window button & hide cloud login nag in Desktop mode
const topbarPath = join(portal, 'src/components/layout/topbar.tsx');
let topbar = await readFile(topbarPath, 'utf8');
const topbarMarker = "import { OPEN_PLUGIN_LAUNCHER_EVENT } from '@/components/layout/desktop-plugin-host';";
const newWinImport = "import DesktopNewWindowButton from '@/components/layout/desktop-new-window-button';";
if (!topbar.includes(topbarMarker)) {
  const topbarImportAnchor = "import GlobalSearch, { OPEN_GLOBAL_SEARCH_EVENT } from '@/components/layout/global-search';";
  const topbarSearchBtnEnd = 'onClick={() => window.dispatchEvent(new Event(OPEN_GLOBAL_SEARCH_EVENT))}>';
  const topbarLoginAnchor = '        ) : (\r\n          <Button asChild variant="ghost" className="p-2"><a\r\n            href="/login" aria-label="登录并同步"';
  const topbarLoginAnchorLf = '        ) : (\n          <Button asChild variant="ghost" className="p-2"><a\n            href="/login" aria-label="登录并同步"';
  if (!topbar.includes(topbarImportAnchor) || !topbar.includes(topbarSearchBtnEnd)) {
    throw new Error('The upstream Topbar changed; review Desktop plugin launcher overlay.');
  }
  topbar = topbar.replace(topbarImportAnchor, `${topbarImportAnchor}\n${topbarMarker}\n${newWinImport}`);
  const launcherButton = `{process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' && (
          <>
            <DesktopNewWindowButton />
            <Button
              type="button"
              variant="ghost"
              className="hidden h-9 items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/25 sm:inline-flex"
              title={lang === 'en' ? 'Open Plugin Launcher (⌘⇧P)' : '打开插件启动器 (⌘⇧P)'}
              onClick={() => window.dispatchEvent(new Event(OPEN_PLUGIN_LAUNCHER_EVENT))}
            >
              <span aria-hidden="true" className="material-icons-round text-base text-[var(--foreground)]">extension</span>
              <span>{lang === 'en' ? 'Plugins' : '插件'}</span>
              <kbd className="rounded bg-[var(--card)] px-1 text-[10px] text-[var(--muted-foreground)]">⌘⇧P</kbd>
            </Button>
          </>
        )}
        <Button type="button" variant="ghost" size="icon" aria-label={lang === 'zh' ? '全站搜索' : 'Search everywhere'} title={lang === 'zh' ? '搜索页面、任务和错题（Ctrl K）' : 'Search pages, tasks, and reviews (Ctrl K)'} onClick={() => window.dispatchEvent(new Event(OPEN_GLOBAL_SEARCH_EVENT))}>`;
  const fullSearchStart = `<Button type="button" variant="ghost" size="icon" aria-label={lang === 'zh' ? '全站搜索' : 'Search everywhere'} title={lang === 'zh' ? '搜索页面、任务和错题（Ctrl K）' : 'Search pages, tasks, and reviews (Ctrl K)'} ${topbarSearchBtnEnd}`;
  if (!topbar.includes(fullSearchStart)) {
    throw new Error('The upstream Topbar search button changed.');
  }
  topbar = topbar.replace(fullSearchStart, launcherButton);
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
} else {
  let changed = false;
  if (!topbar.includes(newWinImport)) {
    topbar = topbar.replace(topbarMarker, `${topbarMarker}\n${newWinImport}`);
    changed = true;
  }
  if (!topbar.includes('<DesktopNewWindowButton />')) {
    const oldLauncherStart = "{process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' && (\n          <Button";
    if (topbar.includes(oldLauncherStart)) {
      topbar = topbar.replace(
        oldLauncherStart,
        "{process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' && (<><DesktopNewWindowButton /><Button",
      ).replace(
        '</kbd>\n          </Button>\n        )}',
        '</kbd>\n          </Button></>\n        )}',
      );
      changed = true;
    }
  }
  if (topbar.includes('<span>插件</span>')) {
    topbar = topbar
      .replace('title="打开插件启动器 (⌘⇧P)"', "title={lang === 'en' ? 'Open Plugin Launcher (⌘⇧P)' : '打开插件启动器 (⌘⇧P)'}")
      .replace('<span>插件</span>', "<span>{lang === 'en' ? 'Plugins' : '插件'}</span>");
    changed = true;
  }
  if (changed) await writeFile(topbarPath, topbar);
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

// 10. Mount DesktopWorkspacePanel (Chrome Web -> Desktop migration + unlimited local backup) in Settings -> 数据与隐私
let settingsDataPatch = await readFile(settings, 'utf8');
const wsImport = "import DesktopWorkspacePanel from '@/components/settings/desktop-workspace-panel';";
if (!settingsDataPatch.includes(wsImport)) {
  settingsDataPatch = settingsDataPatch.replace(marker, `${marker}\n${wsImport}`);
}
const dataPanelAnchor = "{active === 'data' && <>";
if (settingsDataPatch.includes(dataPanelAnchor) && !settingsDataPatch.includes('<DesktopWorkspacePanel />')) {
  settingsDataPatch = settingsDataPatch.replace(
    dataPanelAnchor,
    `${dataPanelAnchor}{process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' && <Panel title="桌面端数据迁移与全量备份" description="支持从 Chrome 网页版一键迁入全部历史数据，以及本地全量备份恢复。"><DesktopWorkspacePanel /></Panel>}`,
  );
}
await writeFile(settings, settingsDataPatch);

// 11. Eliminate forced /login redirects in Desktop mode (/studio, /beta) and fix /login escape hatch
for (const gated of [
  { rel: 'src/app/(portal)/studio/page.tsx', redirectTarget: "if (!user) redirect('/login?next=/studio');", title: 'AI 工作室（本地桌面模式）', desc: '桌面端无需登录即可直接使用本机大模型（LM Studio / Ollama）与全部学习工具；如需使用云端 Beta 工作室，可按需前往登录。' },
  { rel: 'src/app/(portal)/beta/page.tsx', redirectTarget: "if (!user) redirect('/login?next=/beta');", title: 'Beta 测试通道（本地桌面模式）', desc: '桌面端默认离线本地运行，无需登录云端测试账号即可使用全部桌面增强功能。' },
]) {
  const p = join(portal, gated.rel);
  let src = await readFile(p, 'utf8');
  if (src.includes(gated.redirectTarget) && !src.includes('JACKYUN_DESKTOP_NO_LOGIN_TRAP')) {
    const replacement = `/* JACKYUN_DESKTOP_NO_LOGIN_TRAP */
  if (!user && process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1') {
    return (
      <div className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-7">
        <h1 className="text-xl font-semibold text-[var(--foreground)]">${gated.title}</h1>
        <p className="text-sm leading-6 text-[var(--muted-foreground)]">${gated.desc}</p>
        <div className="flex flex-wrap gap-3 pt-2">
          <a href="/ai" className="rounded-xl bg-[var(--foreground)] px-4 py-2.5 text-xs font-semibold text-[var(--background)]">前往 JackYun AI 工作台</a>
          <a href="/focus" className="rounded-xl border border-[var(--card-border)] px-4 py-2.5 text-xs font-medium text-[var(--foreground)]">前往课表与专注</a>
          <a href="/dashboard" className="rounded-xl border border-[var(--card-border)] px-4 py-2.5 text-xs font-medium text-[var(--muted-foreground)]">返回首页工作台</a>
        </div>
      </div>
    );
  }
  ${gated.redirectTarget}`;
    src = src.replace(gated.redirectTarget, replacement);
    await writeFile(p, src);
  }
}

const loginPagePath = join(portal, 'src/app/(auth)/login/page.tsx');
let loginSrc = await readFile(loginPagePath, 'utf8');
if (!loginSrc.includes('JACKYUN_DESKTOP_LOGIN_ESCAPE')) {
  loginSrc = loginSrc.replace(
    "const guestTarget = requested?.startsWith('/') && !requested.startsWith('//') ? requested : '/dashboard';",
    "/* JACKYUN_DESKTOP_LOGIN_ESCAPE */\n  const guestTarget = process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' ? '/dashboard' : (requested?.startsWith('/') && !requested.startsWith('//') ? requested : '/dashboard');",
  );
  loginSrc = loginSrc.replace(
    '游客登录',
    "{process.env.NEXT_PUBLIC_JACKYUN_DESKTOP === '1' ? '← 返回桌面工作台（无需登录）' : '游客登录'}",
  );
  await writeFile(loginPagePath, loginSrc);
}

// 12. Inject universal bilingual bridge + 3-theme legacy CSS/JS into all static/standalone HTML files in public/
const publicDir = join(portal, 'public');
const htmlBridgeTag = '<script src="/shared/bilingual-bridge.js"></script>';
const htmlThemeScriptTag = '<script src="/jackyun-theme.js"></script>';
const htmlLegacyCssTag = '<link rel="stylesheet" href="/shared/legacy-theme.css" data-jy-legacy-theme="1" />';
function injectHeadOrBody(html, tag) {
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${tag}\n</head>`);
  if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, `${tag}\n</body>`);
  return `${html}\n${tag}\n`;
}
async function injectHtmlBilingual(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const ent of entries) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) {
      await injectHtmlBilingual(full);
    } else if (ent.name.endsWith('.html')) {
      let html = await readFile(full, 'utf8');
      let changed = false;
      if (!html.includes('/shared/legacy-theme.css')) {
        html = injectHeadOrBody(html, htmlLegacyCssTag);
        changed = true;
      }
      if (!html.includes('/jackyun-theme.js')) {
        html = injectHeadOrBody(html, htmlThemeScriptTag);
        changed = true;
      }
      if (!html.includes('/shared/bilingual-bridge.js')) {
        html = injectHeadOrBody(html, htmlBridgeTag);
        changed = true;
      }
      if (changed) await writeFile(full, html);
    }
  }
}
await injectHtmlBilingual(publicDir);

console.log('Desktop offline-quiet, zero-login-trap, Chrome migration, bilingual HTML bridge, and floating window overlays applied.');
