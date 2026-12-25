'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLanguage } from '@/components/language-provider';

type InstalledPackage = {
  id: string;
  name: string;
  description?: string;
  kind: 'portal' | 'module';
  active: string;
  previous: string | null;
  enabled: boolean;
  trust?: 'verified' | 'signed' | 'unsigned-dev';
  signerKeyId?: string | null;
  entry: string | null;
  capabilities?: string[];
  permissions?: string[];
  mountUrl?: string | null;
  minDesktopVersion: string | null;
  versions: string[];
};

type PackageOverview = {
  desktopVersion: string;
  portalSource: string;
  rollbackNotice: string;
  securityPolicy?: {
    requireSignature: boolean;
    trustedKeyIds: string[];
  };
  packages: InstalledPackage[];
};

type PackagePreview = {
  id: string;
  name: string;
  description: string;
  kind: 'portal' | 'module';
  version: string;
  installedVersion: string | null;
  fileCount: number;
  permissions: string[];
  compatible: boolean;
  compatibilityError: string | null;
  filesValid: boolean;
  fileError: string | null;
  signature: { verified: boolean; keyId: string | null; reason: string };
  signatureAllowed: boolean;
  canInstall: boolean;
};

type ActiveModuleState = {
  id: string;
  name: string;
  version: string;
  srcDoc: string;
};

async function callPackages<T>(body: object): Promise<T> {
  const response = await fetch('/__desktop/v1/packages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as { result?: T; error?: string };
  if (!response.ok || data.result === undefined) {
    throw new Error(data.error || '软件包操作失败');
  }
  return data.result;
}

function buildSandboxedSrcDoc(rawHtml: string, sdkScript: string): string {
  const cleaned = rawHtml.replace(/<script\s+src=["']\/__desktop\/v1\/sdk\.js["']\s*><\/script>/gi, '');
  const cspMeta =
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data:;">';
  const injected = `${cspMeta}<script>${sdkScript.replace(/<\/script>/gi, '<\\/script>')}</script>`;
  if (/<head[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<head([^>]*)>/i, `<head$1>${injected}`);
  }
  return `<!doctype html><html><head>${injected}</head><body>${cleaned}</body></html>`;
}

function renderInlineReleaseText(text: string) {
  // Parse **bold** and `code` inline tokens cleanly without dumping raw Markdown syntax
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={i} className="font-semibold text-[var(--foreground)]">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code
          key={i}
          className="mx-0.5 rounded-md border border-[var(--card-border)]/70 bg-[var(--foreground)]/[0.06] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--foreground)]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <span key={i}>{tok}</span>;
  });
}

function PolishedReleaseNotes({ raw }: { raw: string }) {
  const lines = String(raw || '').split(/\r?\n/);
  const blocks: Array<
    | { kind: 'h2'; text: string }
    | { kind: 'h3'; text: string }
    | { kind: 'bullet'; text: string }
    | { kind: 'para'; text: string }
  > = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^---+$/.test(line)) continue;
    if (line.startsWith('### ')) {
      blocks.push({ kind: 'h3', text: line.slice(4).trim() });
    } else if (line.startsWith('## ')) {
      blocks.push({ kind: 'h2', text: line.slice(3).trim() });
    } else if (line.startsWith('# ')) {
      blocks.push({ kind: 'h2', text: line.slice(2).trim() });
    } else if (/^[-*•]\s+/.test(line)) {
      blocks.push({ kind: 'bullet', text: line.replace(/^[-*•]\s+/, '').trim() });
    } else if (/^\d+\.\s+/.test(line)) {
      blocks.push({ kind: 'bullet', text: line.replace(/^\d+\.\s+/, '').trim() });
    } else {
      blocks.push({ kind: 'para', text: line });
    }
  }

  if (blocks.length === 0) return null;

  return (
    <div className="max-h-64 space-y-2 overflow-y-auto rounded-2xl border border-[var(--card-border)]/70 bg-[var(--foreground)]/[0.03] p-4 text-xs leading-relaxed text-[var(--muted-foreground)] backdrop-blur-md">
      {blocks.map((b, idx) => {
        if (b.kind === 'h2') {
          return (
            <div
              key={idx}
              className="border-b border-[var(--card-border)]/50 pb-1 pt-1.5 text-[12.5px] font-semibold tracking-tight text-[var(--foreground)] first:pt-0"
            >
              {renderInlineReleaseText(b.text)}
            </div>
          );
        }
        if (b.kind === 'h3') {
          return (
            <div key={idx} className="pt-1 text-[11.5px] font-semibold text-[var(--foreground)]/90">
              {renderInlineReleaseText(b.text)}
            </div>
          );
        }
        if (b.kind === 'bullet') {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5 text-[11.5px] leading-5">
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[var(--foreground)]/50" />
              <span className="min-w-0 flex-1">{renderInlineReleaseText(b.text)}</span>
            </div>
          );
        }
        return (
          <p key={idx} className="text-[11.5px] leading-5">
            {renderInlineReleaseText(b.text)}
          </p>
        );
      })}
    </div>
  );
}

export default function DesktopPackagesPanel() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [overview, setOverview] = useState<PackageOverview | null>(null);
  const [sourcePath, setSourcePath] = useState('');
  const [pkgPreview, setPkgPreview] = useState<PackagePreview | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [restartPending, setRestartPending] = useState(false);
  const [remoteInfo, setRemoteInfo] = useState<{
    tagName?: string;
    releaseVersion?: string;
    releaseNotes?: string;
    htmlUrl?: string | null;
    hasChecksums?: boolean;
    coreUpdateAvailable?: boolean;
    portalUpdateAvailable?: boolean;
    recommendedAction?: 'core-atomic-update' | 'portal-hot-update' | 'none';
    atomicCoreAsset?: { name: string; size: number; downloadUrl: string; sha256?: string | null } | null;
    coreAssets?: Array<{ name: string; size: number; downloadUrl: string; sha256?: string | null }>;
    portalAssets?: Array<{ name: string; size: number; downloadUrl: string; sha256?: string | null; version?: string | null }>;
  } | null>(null);
  const [updatingAtomic, setUpdatingAtomic] = useState(false);
  const [activeModule, setActiveModule] = useState<ActiveModuleState | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const refresh = useCallback(async () => {
    const data = await callPackages<PackageOverview>({ action: 'list' });
    setOverview(data);
    setActiveModule((current) => {
      if (!current) return null;
      const matched = data.packages.find((pkg) => pkg.id === current.id && pkg.enabled && pkg.mountUrl);
      return matched ? current : null;
    });
  }, []);

  useEffect(() => {
    void refresh().catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Failed to load package info' : '读取软件包信息失败'));
    });
  }, [refresh, isEn]);

  // Strict postMessage capability bridge for the opaque-origin (no allow-same-origin) module iframe
  useEffect(() => {
    if (!activeModule) return undefined;
    const currentModuleId = activeModule.id;
    const onMessage = (event: MessageEvent) => {
      const targetWindow = iframeRef.current?.contentWindow;
      if (!targetWindow || event.source !== targetWindow) return;
      const msg = event.data as { type?: string; requestId?: string; channel?: string; body?: object } | null;
      if (!msg || msg.type !== 'jackyun-sdk-req' || typeof msg.requestId !== 'string') return;

      void (async () => {
        try {
          let response: Response;
          if (msg.channel === 'storage') {
            response = await fetch(`/__desktop/v1/modules/${currentModuleId}/storage`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(msg.body || {}),
            });
          } else if (msg.channel === 'cues') {
            response = await fetch(`/__desktop/v1/modules/${currentModuleId}/cues`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(msg.body || {}),
            });
          } else if (msg.channel === 'lan') {
            response = await fetch(`/__desktop/v1/modules/${currentModuleId}/lan`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(msg.body || {}),
            });
          } else if (msg.channel === 'ai' || msg.channel === 'power' || msg.channel === 'backend' || msg.channel === 'native' || msg.channel === 'drive') {
            response = await fetch(`/__desktop/v1/modules/${encodeURIComponent(currentModuleId)}/${msg.channel}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(msg.body || {}),
            });
          } else if (msg.channel === 'health') {
            response = await fetch('/__desktop/v1/health');
          } else {
            targetWindow.postMessage(
              { type: 'jackyun-sdk-res', requestId: msg.requestId, ok: false, error: '未授权的扩展能力通道' },
              '*',
            );
            return;
          }
          const payload = (await response.json()) as { result?: unknown; error?: string };
          targetWindow.postMessage(
            {
              type: 'jackyun-sdk-res',
              requestId: msg.requestId,
              ok: response.ok,
              result: payload.result,
              error: payload.error,
            },
            '*',
          );
        } catch (err) {
          targetWindow.postMessage(
            {
              type: 'jackyun-sdk-res',
              requestId: msg.requestId,
              ok: false,
              error: err instanceof Error ? err.message : '扩展请求失败',
            },
            '*',
          );
        }
      })();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeModule]);

  async function openSandboxedModule(pkg: InstalledPackage) {
    if (!pkg.mountUrl) return;
    setBusy(true);
    setMessage('');
    try {
      const [htmlRes, sdkRes] = await Promise.all([fetch(pkg.mountUrl), fetch('/__desktop/v1/sdk.js')]);
      if (!htmlRes.ok) throw new Error(isEn ? 'Unable to load module UI assets' : '无法加载模块界面资源');
      if (!sdkRes.ok) throw new Error(isEn ? 'Unable to load Desktop extension SDK' : '无法加载桌面扩展 SDK');
      const [rawHtml, sdkScript] = await Promise.all([htmlRes.text(), sdkRes.text()]);
      setActiveModule({
        id: pkg.id,
        name: pkg.name,
        version: pkg.active,
        srcDoc: buildSandboxedSrcDoc(rawHtml, sdkScript),
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Failed to open module' : '打开模块失败'));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleSignaturePolicy() {
    if (!overview?.securityPolicy) return;
    setBusy(true);
    setMessage('');
    try {
      const next = !overview.securityPolicy.requireSignature;
      await callPackages({ action: 'set-security-policy', requireSignature: next });
      await refresh();
      setMessage(next ? (isEn ? 'Strict signature verification enabled.' : '已开启严格签名模式：未通过 Ed25519 验签的软件包将被拒绝安装。') : (isEn ? 'Developer preview mode enabled (unsigned packages allowed).' : '已切换为开发预览模式：允许安装本地未签名包。'));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Failed to update security policy' : '更新安全策略失败'));
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview() {
    if (!sourcePath.trim()) {
      setMessage(isEn ? 'Enter a local package directory path (containing manifest.json).' : '请输入本地软件包目录路径（包含 manifest.json）。');
      return;
    }
    setBusy(true);
    setMessage('');
    setPkgPreview(null);
    try {
      const res = await callPackages<PackagePreview>({ action: 'preview', sourcePath: sourcePath.trim() });
      setPkgPreview(res);
      setMessage(res.canInstall ? (isEn ? 'Pre-check passed. Review permissions and signature before installing.' : '预校验通过，请核对权限与签名状态后确认安装。') : (isEn ? 'Package failed compatibility, integrity, or signature checks.' : '该软件包未通过兼容性、完整性或签名检查，已阻止安装。'));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Preview failed' : '预览失败'));
    } finally {
      setBusy(false);
    }
  }

  async function handleClearCacheAndReload() {
    setBusy(true);
    setMessage(isEn ? 'Clearing stale caches and reloading…' : '正在清理旧页面缓存并强制刷新到最新版本…');
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => !k.toLowerCase().includes('transformers'))
            .map((k) => caches.delete(k)),
        );
      }
      window.location.reload();
    } catch {
      window.location.reload();
    }
  }

  async function handleCheckRemote() {
    setBusy(true);
    setMessage('');
    setRemoteInfo(null);
    try {
      const res = await callPackages<{
        ok: boolean;
        offline?: boolean;
        hasRelease?: boolean;
        tagName?: string;
        releaseVersion?: string;
        releaseNotes?: string;
        htmlUrl?: string | null;
        hasChecksums?: boolean;
        coreUpdateAvailable?: boolean;
        portalUpdateAvailable?: boolean;
        recommendedAction?: 'core-atomic-update' | 'portal-hot-update' | 'none';
        atomicCoreAsset?: { name: string; size: number; downloadUrl: string; sha256?: string | null } | null;
        coreAssets?: Array<{ name: string; size: number; downloadUrl: string; sha256?: string | null }>;
        portalAssets?: Array<{ name: string; size: number; downloadUrl: string; sha256?: string | null; version?: string | null }>;
        moduleAssets?: Array<{ name: string }>;
        message?: string;
        error?: string;
      }>({ action: 'check-remote-updates' });
      if (!res.ok) {
        setMessage(res.error || (res.offline ? (isEn ? 'Offline: cannot check remote updates.' : '当前处于离线状态，无法检查远程更新。') : (isEn ? 'Failed to check remote updates' : '检查远程更新失败')));
      } else if (!res.hasRelease) {
        setMessage(res.message || (isEn ? 'No official release published yet.' : '远程仓库尚未发布正式 Release。'));
      } else {
        setRemoteInfo(res);
        setMessage(
          isEn
            ? `Found release ${res.tagName}: ${res.coreUpdateAvailable ? 'Desktop update available' : 'Desktop client is up to date'}; ${res.portalAssets?.length ?? 0} portal asset(s), ${res.moduleAssets?.length ?? 0} module(s).`
            : `发现远端版本 ${res.tagName}：${res.coreUpdateAvailable ? '桌面客户端有新版本可下载' : '桌面客户端已是最新版本'}；网页包 ${res.portalAssets?.length ?? 0} 个，模块 ${res.moduleAssets?.length ?? 0} 个。`,
        );
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Failed to check remote updates' : '检查远程更新失败'));
    } finally {
      setBusy(false);
    }
  }

  async function handleCoreAtomicUpdate(asset: { name: string; downloadUrl: string; sha256?: string | null }) {
    if (!asset.sha256) {
      setMessage(isEn ? 'Missing SHA-256 checksum for atomic update; please download the DMG instead.' : '缺少 SHA-256 校验值，请下载 DMG 手动更新。');
      return;
    }
    setUpdatingAtomic(true);
    setBusy(true);
    setMessage(isEn ? 'Downloading, verifying SHA-256, and staging atomic update…' : '正在后台下载并校验 SHA-256，完成后将自动原子替换并重启（失败自动回退）…');
    try {
      await callPackages({
        action: 'core-self-update',
        url: asset.downloadUrl,
        expectedSha256: asset.sha256,
        targetVersion: remoteInfo?.releaseVersion || remoteInfo?.tagName || '',
      });
      setMessage(isEn ? 'Atomic update staged! Restarting JackYun Desktop now…' : '原子更新包校验通过！正在重启并切换至新版本，请稍候 3–5 秒…');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Atomic update failed' : '原子自更新失败'));
      setUpdatingAtomic(false);
      setBusy(false);
    }
  }

  async function handlePortalHotUpdate(asset: { name: string; downloadUrl: string; sha256?: string | null }) {
    if (!asset.sha256) {
      setMessage(isEn ? 'Missing SHA-256 checksum for portal hot-update.' : '缺少 SHA-256 校验值，无法执行界面热更新。');
      return;
    }
    setUpdatingAtomic(true);
    setBusy(true);
    setMessage(isEn ? 'Downloading & atomically installing UI bundle…' : '正在下载、校验并原子安装最新界面包…');
    try {
      const installed = await callPackages<{ id: string; version: string }>({
        action: 'install-remote',
        url: asset.downloadUrl,
        expectedSha256: asset.sha256,
      });
      setMessage(
        isEn
          ? `UI bundle v${installed.version} verified & installed! Hot-restarting local UI service…`
          : `界面包 v${installed.version} 校验并原子安装成功！正在无感热重启界面服务…`,
      );
      await callPackages({ action: 'restart-portal' });
      window.setTimeout(() => window.location.reload(), 2400);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Portal hot-update failed' : '界面包热更新失败'));
    } finally {
      setUpdatingAtomic(false);
      setBusy(false);
    }
  }

  async function handleInstall() {
    if (!sourcePath.trim()) {
      setMessage(isEn ? 'Enter a local package directory path (containing manifest.json).' : '请输入本地软件包目录路径（包含 manifest.json）。');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const res = await callPackages<{
        id: string;
        version: string;
        previous: string | null;
        restartRequired?: boolean;
      }>({ action: 'install', sourcePath: sourcePath.trim() });
      setSourcePath('');
      setPkgPreview(null);
      await refresh();
      if (res.restartRequired) {
        setRestartPending(true);
        setMessage(
          isEn
            ? `Installed UI bundle ${res.id} v${res.version}. Click "Restart Local UI Service" to apply (window stays open, local data untouched).`
            : `已安装界面更新包 ${res.id} v${res.version}，点击“重启本地界面服务”生效（桌面窗口保持运行，用户数据不受影响）。`,
        );
      } else {
        setMessage(
          isEn
            ? `Installed local module ${res.id} v${res.version}${res.previous ? ` (previous v${res.previous} kept)` : ''}.`
            : `已安装本地模块 ${res.id} v${res.version}${res.previous ? `（原版本 v${res.previous} 已保留）` : ''}。`,
        );
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Installation failed' : '安装失败'));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(pkg: InstalledPackage) {
    setBusy(true);
    setMessage('');
    try {
      await callPackages({ action: 'toggle', id: pkg.id, enabled: !pkg.enabled });
      await refresh();
      setMessage(isEn ? `${pkg.id} ${pkg.enabled ? 'disabled' : 'enabled'}.` : `${pkg.id} 已${pkg.enabled ? '停用' : '启用'}。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Failed to toggle status' : '状态切换失败'));
    } finally {
      setBusy(false);
    }
  }

  async function handleRollback(pkg: InstalledPackage) {
    setBusy(true);
    setMessage('');
    try {
      const res = await callPackages<{ active: string; previous: string; restartRequired?: boolean }>({
        action: 'rollback',
        id: pkg.id,
      });
      await refresh();
      if (res.restartRequired) {
        setRestartPending(true);
        setMessage(isEn ? `Rolled back UI bundle to v${res.active}. Click "Restart Local UI Service" to apply.` : `已回退界面包至 v${res.active}，点击“重启本地界面服务”立即生效。`);
      } else {
        setMessage(isEn ? `Rolled back ${pkg.id} to v${res.active}.` : `已将 ${pkg.id} 回退到 v${res.active}。`);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Rollback failed' : '回退失败'));
    } finally {
      setBusy(false);
    }
  }

  async function handleUninstall(pkg: InstalledPackage) {
    setBusy(true);
    setMessage('');
    try {
      if (pkg.id === 'jackyun-portal') {
        await callPackages({ action: 'reset-portal' });
        setRestartPending(true);
        setMessage(isEn ? 'Reset to bundled app UI build. Click "Restart Local UI Service" to apply.' : '已恢复为应用内置界面版本，点击“重启本地界面服务”生效。');
      } else {
        await callPackages({ action: 'uninstall', id: pkg.id });
        setMessage(isEn ? `Uninstalled ${pkg.id} (personal study data and images were kept).` : `已卸载 ${pkg.id}（个人学习数据与图片未受影响）。`);
      }
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : (isEn ? 'Uninstall failed' : '卸载失败'));
    } finally {
      setBusy(false);
    }
  }

  async function handleRestartPortal() {
    setBusy(true);
    setMessage(isEn ? 'Restarting local UI service; the desktop window will reload automatically…' : '正在重启本地界面服务，桌面窗口将自动刷新…');
    try {
      await callPackages({ action: 'restart-portal' });
    } catch (error) {
      setBusy(false);
      setMessage(error instanceof Error ? error.message : (isEn ? 'Restart request failed' : '重启请求失败'));
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-[var(--card-border)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">{isEn ? 'App Updates, Cache & Sandboxed Extensions' : '客户端更新、缓存与沙箱扩展'}</h3>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            {isEn
              ? 'Legacy PWA SW cache is disabled on Desktop (updates apply on 1st launch). Check GitHub Releases, preview changelogs, or clear cache.'
              : '已禁用桌面端 PWA 旧缓存（更新后一次重启即生效）；支持 GitHub Releases 检查、更新日志预览与一键清缓存热重载。'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCheckRemote()}
            className="rounded-xl bg-[var(--brand)] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50 dark:text-[#202124]"
          >
            {busy ? (isEn ? 'Checking…' : '检查中…') : (isEn ? 'Check for Updates' : '检查客户端更新')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleClearCacheAndReload()}
            className="rounded-xl border border-[var(--card-border)] px-3 py-1.5 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/10"
          >
            {isEn ? 'Clear Cache & Reload' : '清缓存并热重载'}
          </button>
        </div>
      </div>

      {remoteInfo && (
        <div className="mt-3 space-y-2 rounded-xl border border-[var(--brand)]/35 bg-[var(--brand)]/5 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm">
              {isEn ? `Remote ${remoteInfo.tagName}` : `远端版本 ${remoteInfo.tagName}`}
              {remoteInfo.coreUpdateAvailable ? (isEn ? ' · Update available' : ' · 有新版本可用') : (isEn ? ' · Up to date' : ' · 已是最新')}
            </strong>
            <div className="flex flex-wrap items-center gap-2">
              {!remoteInfo.coreUpdateAvailable && !remoteInfo.portalUpdateAvailable && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  {isEn
                    ? `Up to date (v${overview?.desktopVersion || remoteInfo.releaseVersion || ''})`
                    : `已是最新版本 (v${overview?.desktopVersion || remoteInfo.releaseVersion || ''})`}
                </span>
              )}
              {remoteInfo.coreUpdateAvailable && remoteInfo.atomicCoreAsset?.sha256 && (
                <button
                  type="button"
                  disabled={busy || updatingAtomic}
                  onClick={() => void handleCoreAtomicUpdate(remoteInfo.atomicCoreAsset!)}
                  className="rounded-full bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {updatingAtomic
                    ? (isEn ? 'Updating…' : '原子更新中…')
                    : (isEn ? `Atomic Update & Restart (${remoteInfo.tagName})` : `一键原子升级并重启 (${remoteInfo.tagName})`)}
                </button>
              )}
              {remoteInfo.portalUpdateAvailable &&
                remoteInfo.portalAssets?.filter((a) => Boolean(a.sha256)).map((asset) => (
                  <button
                    key={asset.name}
                    type="button"
                    disabled={busy || updatingAtomic}
                    onClick={() => void handlePortalHotUpdate(asset)}
                    className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 font-semibold text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-300"
                  >
                    {isEn ? `Hot-Update UI (${asset.version || 'latest'})` : `一键热更新界面 (${asset.version || '最新'})`}
                  </button>
                ))}
              {remoteInfo.coreUpdateAvailable &&
                remoteInfo.coreAssets?.filter((a) => /\.dmg$/i.test(a.name)).map((asset) => (
                  <a
                    key={asset.name}
                    href={asset.downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-full bg-[var(--foreground)] px-3 py-1 font-semibold text-[var(--background)] hover:opacity-90"
                  >
                    {isEn ? `Download DMG` : `手动下载 DMG`}
                  </a>
                ))}
              {remoteInfo.coreUpdateAvailable && !remoteInfo.atomicCoreAsset?.sha256 && (
                <span className="self-center text-[11px] text-[var(--muted-foreground)]">
                  {isEn ? '(Checksums unavailable — use DMG)' : '（未获取到 SHA256SUMS 校验，请手动下载 DMG）'}
                </span>
              )}
              {remoteInfo.htmlUrl && (
                <a
                  href={remoteInfo.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-full border border-[var(--card-border)] px-3 py-1 font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  {isEn ? 'Release Page ↗' : '查看 Release 页面 ↗'}
                </a>
              )}
            </div>
          </div>
          {remoteInfo.releaseNotes && <PolishedReleaseNotes raw={remoteInfo.releaseNotes} />}
        </div>
      )}

      {overview && (
        <dl className="mt-3 space-y-1 text-xs text-[var(--muted-foreground)]">
          <div className="flex justify-between gap-4">
            <dt>{isEn ? 'Active UI Bundle Source' : '当前界面包来源'}</dt>
            <dd>{overview.portalSource === 'bundled' ? (isEn ? 'Bundled App Build' : '应用内置版本') : overview.portalSource}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>{isEn ? 'Desktop Core Version' : '桌面核心版本'}</dt>
            <dd>v{overview.desktopVersion}</dd>
          </div>
          {overview.securityPolicy && (
            <div className="flex items-center justify-between gap-4">
              <dt>{isEn ? `Ed25519 Policy (${overview.securityPolicy.trustedKeyIds.length} trusted key(s))` : `Ed25519 签名策略（可信公钥 ${overview.securityPolicy.trustedKeyIds.length} 个）`}</dt>
              <dd className="flex items-center gap-2">
                <span>{overview.securityPolicy.requireSignature ? (isEn ? 'Strict Verification' : '严格验签') : (isEn ? 'Dev Mode (Unsigned Allowed)' : '开发模式（允许未签名）')}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggleSignaturePolicy()}
                  className="rounded border border-[var(--card-border)] px-2 py-0.5 text-xs"
                >
                  {overview.securityPolicy.requireSignature ? (isEn ? 'Switch to Dev' : '切回开发模式') : (isEn ? 'Enable Strict' : '开启严格验签')}
                </button>
              </dd>
            </div>
          )}
        </dl>
      )}

      {overview?.rollbackNotice && (
        <p role="alert" className="mt-2 rounded-lg border border-[var(--card-border)] p-2 text-xs text-[var(--foreground)]">
          {overview.rollbackNotice}
        </p>
      )}

      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          type="text"
          value={sourcePath}
          onChange={(e) => setSourcePath(e.target.value)}
          placeholder={isEn ? 'Local package directory path (with manifest.json)' : '输入本地软件包目录路径（含 manifest.json）'}
          className="flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
          disabled={busy}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void handlePreview()}
          className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm"
        >
          {isEn ? 'Preview Manifest' : '预览清单与权限'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleCheckRemote()}
          className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm"
        >
          {isEn ? 'Check Remote' : '检查远程更新'}
        </button>
      </div>

      {pkgPreview && (
        <div className="mt-3 rounded-lg border border-[var(--card-border)] p-3 text-xs">
          <div className="font-semibold text-[var(--foreground)]">
            {isEn ? `Pre-Install Preview: ${pkgPreview.name} (${pkgPreview.id} · v${pkgPreview.version})` : `安装前预览：${pkgPreview.name} (${pkgPreview.id} · v${pkgPreview.version})`}
          </div>
          <ul className="mt-1 space-y-1 text-[var(--muted-foreground)]">
            <li>
              {isEn
                ? `Type: ${pkgPreview.kind === 'portal' ? 'UI Bundle' : 'Module'} · Files: ${pkgPreview.fileCount}${pkgPreview.installedVersion ? ` · Installed: v${pkgPreview.installedVersion}` : ' · Fresh install'}`
                : `类型：${pkgPreview.kind === 'portal' ? '应用界面包' : '功能模块'} · 文件数：${pkgPreview.fileCount}${pkgPreview.installedVersion ? ` · 当前已装 v${pkgPreview.installedVersion}` : ' · 全新安装'}`}
            </li>
            <li>{isEn ? 'Permissions: ' : '声明权限：'}{pkgPreview.permissions.length > 0 ? pkgPreview.permissions.join(', ') : (isEn ? 'None' : '无特殊权限')}</li>
            <li>
              {isEn ? 'Integrity: ' : '兼容性与校验：'}
              {pkgPreview.compatible ? (isEn ? 'Compatible' : '兼容') : (isEn ? `Incompatible (${pkgPreview.compatibilityError})` : `不兼容(${pkgPreview.compatibilityError})`)} · {pkgPreview.filesValid ? (isEn ? 'SHA-256 OK' : 'SHA-256 通过') : (isEn ? `Hash mismatch (${pkgPreview.fileError})` : `文件校验失败(${pkgPreview.fileError})`)}
            </li>
            <li>
              {isEn ? 'Signature: ' : '签名状态：'}
              {pkgPreview.signature.verified
                ? (isEn ? `Ed25519 Verified (${pkgPreview.signature.keyId})` : `已通过 Ed25519 验签 (${pkgPreview.signature.keyId})`)
                : `${pkgPreview.signature.reason}${pkgPreview.signatureAllowed ? (isEn ? ' (Allowed in Dev Mode)' : '（开发模式允许）') : (isEn ? ' (Blocked by policy)' : '（当前安全策略拒绝安装）')}`}
            </li>
          </ul>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={busy || !pkgPreview.canInstall}
              onClick={() => void handleInstall()}
              className="rounded-lg bg-[#4285F4] px-3 py-1.5 text-white disabled:opacity-50"
            >
              {isEn ? 'Confirm Install / Update' : '确认安装 / 更新'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setPkgPreview(null)}
              className="rounded-lg border border-[var(--card-border)] px-3 py-1.5"
            >
              {isEn ? 'Cancel' : '取消'}
            </button>
          </div>
        </div>
      )}

      {restartPending && (
        <div className="mt-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRestartPortal()}
            className="rounded-lg bg-[#4285F4] px-3 py-2 text-sm text-white"
          >
            {isEn ? 'Restart Local UI Service & Reload' : '重启本地界面服务并刷新'}
          </button>
        </div>
      )}

      {message && (
        <p role="status" className="mt-3 text-sm text-[var(--foreground)]">
          {message}
        </p>
      )}

      {overview && overview.packages.length > 0 && (
        <ul className="mt-3 space-y-2 text-sm">
          {overview.packages.map((pkg) => (
            <li
              key={pkg.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--card-border)] p-3"
            >
              <div>
                <div className="font-medium text-[var(--foreground)]">
                  {pkg.name} <span className="text-xs text-[var(--muted-foreground)]">({pkg.id} · v{pkg.active})</span>
                </div>
                {pkg.description && (
                  <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">{pkg.description}</p>
                )}
                <div className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                  {pkg.kind === 'portal' ? (isEn ? 'UI Bundle' : '应用界面包') : (isEn ? 'Module' : '功能模块')} · {pkg.enabled ? (isEn ? 'Enabled' : '已启用') : (isEn ? 'Disabled' : '已停用')}
                  {pkg.trust === 'verified' ? (isEn ? ` · Verified (${pkg.signerKeyId || 'trusted'})` : ` · 已验签(${pkg.signerKeyId || 'trusted'})`) : (isEn ? ' · Unsigned Dev' : ' · 开发未签名')}
                  {pkg.capabilities && pkg.capabilities.length > 0 ? ` · ${isEn ? 'Capabilities' : '能力'}: ${pkg.capabilities.join('/')}` : ''}
                  {pkg.permissions && pkg.permissions.length > 0 ? ` · ${isEn ? 'Permissions' : '权限'}: ${pkg.permissions.join(',')}` : ''}
                  {pkg.previous ? ` · ${isEn ? 'Rollback' : '可回退至'} v${pkg.previous}` : ''}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                {pkg.mountUrl && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void openSandboxedModule(pkg)}
                    className="rounded-lg bg-[#4285F4] px-2.5 py-1 text-white"
                  >
                    {isEn ? 'Open' : '打开模块'}
                  </button>
                )}
                {pkg.id !== 'jackyun-portal' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggle(pkg)}
                    className="rounded-lg border border-[var(--card-border)] px-2.5 py-1"
                  >
                    {pkg.enabled ? (isEn ? 'Disable' : '停用') : (isEn ? 'Enable' : '启用')}
                  </button>
                )}
                {pkg.previous && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRollback(pkg)}
                    className="rounded-lg border border-[var(--card-border)] px-2.5 py-1"
                  >
                    {isEn ? `Rollback v${pkg.previous}` : `回退 v${pkg.previous}`}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUninstall(pkg)}
                  className="rounded-lg border border-[var(--card-border)] px-2.5 py-1"
                >
                  {pkg.id === 'jackyun-portal' ? (isEn ? 'Reset Built-in' : '恢复内置版') : (isEn ? 'Uninstall' : '卸载')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {activeModule && (
        <div className="mt-4 rounded-xl border border-[var(--card-border)] p-3">
          <div className="flex items-center justify-between gap-2 pb-2">
            <span className="text-sm font-medium text-[var(--foreground)]">
              {isEn ? `Running Sandboxed Module: ${activeModule.name} (v${activeModule.version})` : `运行中沙箱模块：${activeModule.name} (v${activeModule.version})`}
            </span>
            <button
              type="button"
              onClick={() => setActiveModule(null)}
              className="rounded-lg border border-[var(--card-border)] px-2.5 py-1 text-xs"
            >
              {isEn ? 'Close' : '关闭模块窗口'}
            </button>
          </div>
          <iframe
            ref={iframeRef}
            key={`${activeModule.id}-${activeModule.version}`}
            title={activeModule.name}
            srcDoc={activeModule.srcDoc}
            sandbox="allow-scripts allow-forms"
            className="h-80 w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)]"
          />
        </div>
      )}
    </div>
  );
}
