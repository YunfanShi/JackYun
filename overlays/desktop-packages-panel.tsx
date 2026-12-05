'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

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

export default function DesktopPackagesPanel() {
  const [overview, setOverview] = useState<PackageOverview | null>(null);
  const [sourcePath, setSourcePath] = useState('');
  const [pkgPreview, setPkgPreview] = useState<PackagePreview | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [restartPending, setRestartPending] = useState(false);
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
      setMessage(error instanceof Error ? error.message : '读取软件包信息失败');
    });
  }, [refresh]);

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
      if (!htmlRes.ok) throw new Error('无法加载模块界面资源');
      if (!sdkRes.ok) throw new Error('无法加载桌面扩展 SDK');
      const [rawHtml, sdkScript] = await Promise.all([htmlRes.text(), sdkRes.text()]);
      setActiveModule({
        id: pkg.id,
        name: pkg.name,
        version: pkg.active,
        srcDoc: buildSandboxedSrcDoc(rawHtml, sdkScript),
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '打开模块失败');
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
      setMessage(next ? '已开启严格签名模式：未通过 Ed25519 验签的软件包将被拒绝安装。' : '已切换为开发预览模式：允许安装本地未签名包。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '更新安全策略失败');
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview() {
    if (!sourcePath.trim()) {
      setMessage('请输入本地软件包目录路径（包含 manifest.json）。');
      return;
    }
    setBusy(true);
    setMessage('');
    setPkgPreview(null);
    try {
      const res = await callPackages<PackagePreview>({ action: 'preview', sourcePath: sourcePath.trim() });
      setPkgPreview(res);
      setMessage(res.canInstall ? '预校验通过，请核对权限与签名状态后确认安装。' : '该软件包未通过兼容性、完整性或签名检查，已阻止安装。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '预览失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckRemote() {
    setBusy(true);
    setMessage('');
    try {
      const res = await callPackages<{
        ok: boolean;
        offline?: boolean;
        hasRelease?: boolean;
        tagName?: string;
        coreUpdateAvailable?: boolean;
        portalAssets?: Array<{ name: string }>;
        moduleAssets?: Array<{ name: string }>;
        message?: string;
        error?: string;
      }>({ action: 'check-remote-updates' });
      if (!res.ok) {
        setMessage(res.error || (res.offline ? '当前处于离线状态，无法检查远程更新。' : '检查远程更新失败'));
      } else if (!res.hasRelease) {
        setMessage(res.message || '远程仓库尚未发布正式 Release。');
      } else {
        setMessage(
          `发现远端版本 ${res.tagName}：` +
            `${res.coreUpdateAvailable ? '桌面核心有更新（需重启应用）' : '桌面核心已是最新'}；` +
            `网页包资产 ${res.portalAssets?.length ?? 0} 个，模块资产 ${res.moduleAssets?.length ?? 0} 个。`,
        );
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '检查远程更新失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleInstall() {
    if (!sourcePath.trim()) {
      setMessage('请输入本地软件包目录路径（包含 manifest.json）。');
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
        setMessage(`已安装网页更新包 ${res.id} v${res.version}，点击“重启网页服务”生效（桌面窗口保持运行，用户数据不受影响）。`);
      } else {
        setMessage(`已安装本地模块 ${res.id} v${res.version}${res.previous ? `（原版本 v${res.previous} 已保留）` : ''}。`);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '安装失败');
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
      setMessage(`${pkg.id} 已${pkg.enabled ? '停用' : '启用'}。`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '状态切换失败');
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
        setMessage(`已回退网页包至 v${res.active}，点击“重启网页服务”立即生效。`);
      } else {
        setMessage(`已将 ${pkg.id} 回退到 v${res.active}。`);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '回退失败');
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
        setMessage('已重置为随应用内置的网页版本，点击“重启网页服务”生效。');
      } else {
        await callPackages({ action: 'uninstall', id: pkg.id });
        setMessage(`已卸载 ${pkg.id}（个人学习数据与图片未受影响）。`);
      }
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '卸载失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleRestartPortal() {
    setBusy(true);
    setMessage('正在重启本地网页服务，桌面窗口将自动刷新...');
    try {
      await callPackages({ action: 'restart-portal' });
    } catch (error) {
      setBusy(false);
      setMessage(error instanceof Error ? error.message : '重启请求失败');
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-[var(--card-border)] p-4">
      <h3 className="font-semibold">软件安装、独立更新与沙箱扩展</h3>
      <p className="mt-1 text-sm text-[var(--muted-foreground)]">
        支持安装前清单/权限预览、Ed25519 验签策略、GitHub Releases 远程检查与空源沙箱模块运行；更新、回退与卸载均不触碰个人数据。
      </p>

      {overview && (
        <dl className="mt-3 space-y-1 text-xs text-[var(--muted-foreground)]">
          <div className="flex justify-between gap-4">
            <dt>当前运行网页来源</dt>
            <dd>{overview.portalSource === 'bundled' ? '内置网页构建' : overview.portalSource}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>桌面核心版本</dt>
            <dd>v{overview.desktopVersion}</dd>
          </div>
          {overview.securityPolicy && (
            <div className="flex items-center justify-between gap-4">
              <dt>Ed25519 签名策略（可信公钥 {overview.securityPolicy.trustedKeyIds.length} 个）</dt>
              <dd className="flex items-center gap-2">
                <span>{overview.securityPolicy.requireSignature ? '严格验签' : '开发模式（允许未签名）'}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggleSignaturePolicy()}
                  className="rounded border border-[var(--card-border)] px-2 py-0.5 text-xs"
                >
                  {overview.securityPolicy.requireSignature ? '切回开发模式' : '开启严格验签'}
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
          placeholder="输入本地软件包目录路径（含 manifest.json）"
          className="flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)]"
          disabled={busy}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void handlePreview()}
          className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm"
        >
          预览清单与权限
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleCheckRemote()}
          className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm"
        >
          检查远程更新
        </button>
      </div>

      {pkgPreview && (
        <div className="mt-3 rounded-lg border border-[var(--card-border)] p-3 text-xs">
          <div className="font-semibold text-[var(--foreground)]">
            安装前预览：{pkgPreview.name} ({pkgPreview.id} · v{pkgPreview.version})
          </div>
          <ul className="mt-1 space-y-1 text-[var(--muted-foreground)]">
            <li>类型：{pkgPreview.kind === 'portal' ? '网页主包' : '功能模块'} · 文件数：{pkgPreview.fileCount}{pkgPreview.installedVersion ? ` · 当前已装 v${pkgPreview.installedVersion}` : ' · 全新安装'}</li>
            <li>声明权限：{pkgPreview.permissions.length > 0 ? pkgPreview.permissions.join(', ') : '无特殊权限'}</li>
            <li>兼容性与校验：{pkgPreview.compatible ? '兼容' : `不兼容(${pkgPreview.compatibilityError})`} · {pkgPreview.filesValid ? 'SHA-256 通过' : `文件校验失败(${pkgPreview.fileError})`}</li>
            <li>签名状态：{pkgPreview.signature.verified ? `已通过 Ed25519 验签 (${pkgPreview.signature.keyId})` : `${pkgPreview.signature.reason}${pkgPreview.signatureAllowed ? '（开发模式允许）' : '（当前安全策略拒绝安装）'}`}</li>
          </ul>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={busy || !pkgPreview.canInstall}
              onClick={() => void handleInstall()}
              className="rounded-lg bg-[#4285F4] px-3 py-1.5 text-white disabled:opacity-50"
            >
              确认安装 / 更新
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setPkgPreview(null)}
              className="rounded-lg border border-[var(--card-border)] px-3 py-1.5"
            >
              取消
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
            重启网页服务并刷新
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
                  {pkg.kind === 'portal' ? '网页主包' : '功能模块'} · {pkg.enabled ? '已启用' : '已停用'}
                  {pkg.trust === 'verified' ? ` · 已验签(${pkg.signerKeyId || 'trusted'})` : ' · 开发未签名'}
                  {pkg.capabilities && pkg.capabilities.length > 0 ? ` · 能力: ${pkg.capabilities.join('/')}` : ''}
                  {pkg.permissions && pkg.permissions.length > 0 ? ` · 权限: ${pkg.permissions.join(',')}` : ''}
                  {pkg.previous ? ` · 可回退至 v${pkg.previous}` : ''}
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
                    打开模块
                  </button>
                )}
                {pkg.id !== 'jackyun-portal' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggle(pkg)}
                    className="rounded-lg border border-[var(--card-border)] px-2.5 py-1"
                  >
                    {pkg.enabled ? '停用' : '启用'}
                  </button>
                )}
                {pkg.previous && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRollback(pkg)}
                    className="rounded-lg border border-[var(--card-border)] px-2.5 py-1"
                  >
                    回退 v{pkg.previous}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUninstall(pkg)}
                  className="rounded-lg border border-[var(--card-border)] px-2.5 py-1"
                >
                  {pkg.id === 'jackyun-portal' ? '恢复内置版' : '卸载'}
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
              运行中沙箱模块：{activeModule.name} (v{activeModule.version})
            </span>
            <button
              type="button"
              onClick={() => setActiveModule(null)}
              className="rounded-lg border border-[var(--card-border)] px-2.5 py-1 text-xs"
            >
              关闭模块窗口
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
