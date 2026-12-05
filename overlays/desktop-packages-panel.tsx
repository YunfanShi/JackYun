'use client';
import { useCallback, useEffect, useState } from 'react';

type InstalledPackage = {
  id: string;
  name: string;
  description?: string;
  kind: 'portal' | 'module';
  active: string;
  previous: string | null;
  enabled: boolean;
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
  packages: InstalledPackage[];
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

export default function DesktopPackagesPanel() {
  const [overview, setOverview] = useState<PackageOverview | null>(null);
  const [sourcePath, setSourcePath] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [restartPending, setRestartPending] = useState(false);
  const [activeModule, setActiveModule] = useState<{ id: string; name: string; version: string; mountUrl: string } | null>(null);

  const refresh = useCallback(async () => {
    const data = await callPackages<PackageOverview>({ action: 'list' });
    setOverview(data);
    setActiveModule((current) => {
      if (!current) return null;
      const matched = data.packages.find((pkg) => pkg.id === current.id && pkg.enabled && pkg.mountUrl);
      return matched && matched.mountUrl
        ? { id: matched.id, name: matched.name, version: matched.active, mountUrl: matched.mountUrl }
        : null;
    });
  }, []);

  useEffect(() => {
    void refresh().catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : '读取软件包信息失败');
    });
  }, [refresh]);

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
      <h3 className="font-semibold">软件安装、独立更新与模块扩展</h3>
      <p className="mt-1 text-sm text-[var(--muted-foreground)]">
        支持从受信任本地目录安装网页主包与功能模块。网页主包支持无感热重启与故障自动回退；功能模块拥有独立挂载入口与隔离 SQLite 存储。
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
          onClick={() => void handleInstall()}
          className="rounded-lg border border-[var(--card-border)] px-3 py-2 text-sm"
        >
          安装 / 更新本地包
        </button>
      </div>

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
                  {pkg.capabilities && pkg.capabilities.length > 0 ? ` · 能力: ${pkg.capabilities.join('/')}` : ''}
                  {pkg.previous ? ` · 可回退至 v${pkg.previous}` : ''}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                {pkg.mountUrl && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setActiveModule({
                        id: pkg.id,
                        name: pkg.name,
                        version: pkg.active,
                        mountUrl: pkg.mountUrl!,
                      })
                    }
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
              运行中模块：{activeModule.name} (v{activeModule.version})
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
            key={`${activeModule.id}-${activeModule.version}`}
            title={activeModule.name}
            src={activeModule.mountUrl}
            sandbox="allow-scripts allow-same-origin allow-forms"
            className="h-80 w-full rounded-lg border border-[var(--card-border)] bg-[var(--background)]"
          />
        </div>
      )}
    </div>
  );
}
