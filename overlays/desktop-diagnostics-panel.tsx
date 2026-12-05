'use client';
import { useCallback, useEffect, useState } from 'react';

type Diagnostics = {
  desktopVersion: string;
  nodeVersion: string;
  platform: string;
  arch: string;
  portalSource: string;
  rollbackNotice: string;
  dataDir: string;
  uptimeSeconds: number;
  memoryRssMb: number;
  databases: {
    cueImagesBytes: number;
    workspaceBytes: number;
  };
  installedPackagesCount: number;
  recentLogs: string[];
};

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function DesktopDiagnosticsPanel() {
  const [info, setInfo] = useState<Diagnostics | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/__desktop/v1/diagnostics');
      const data = (await response.json()) as { result?: Diagnostics; error?: string };
      if (!response.ok || !data.result) throw new Error(data.error || '读取诊断信息失败');
      setInfo(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取诊断信息失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <details className="mt-4 rounded-xl border border-[var(--card-border)] p-4 text-sm">
      <summary className="cursor-pointer font-semibold text-[var(--foreground)]">系统诊断与运行日志</summary>
      <div className="mt-3">
        <button
          type="button"
          disabled={loading}
          onClick={() => void load()}
          className="rounded-lg border border-[var(--card-border)] px-3 py-1.5 text-xs"
        >
          {loading ? '刷新中...' : '刷新诊断信息'}
        </button>
        {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
        {info && (
          <>
            <dl className="mt-3 space-y-1 text-xs text-[var(--muted-foreground)]">
              <div className="flex justify-between gap-4"><dt>运行环境</dt><dd>Node {info.nodeVersion} · {info.platform}/{info.arch}</dd></div>
              <div className="flex justify-between gap-4"><dt>运行时长 / 内存</dt><dd>{info.uptimeSeconds} s · {info.memoryRssMb} MB RSS</dd></div>
              <div className="flex justify-between gap-4"><dt>CUE 图片库 / 学习快照库</dt><dd>{formatBytes(info.databases.cueImagesBytes)} / {formatBytes(info.databases.workspaceBytes)}</dd></div>
              <div className="flex justify-between gap-4"><dt>已安装软件包</dt><dd>{info.installedPackagesCount} 个</dd></div>
              <div className="flex justify-between gap-4"><dt>数据目录</dt><dd className="truncate">{info.dataDir}</dd></div>
            </dl>
            {info.recentLogs.length > 0 && (
              <pre className="mt-3 max-h-48 overflow-auto rounded-lg border border-[var(--card-border)] bg-[var(--background)] p-2 text-xs text-[var(--muted-foreground)]">
                {info.recentLogs.join('\n')}
              </pre>
            )}
          </>
        )}
      </div>
    </details>
  );
}
