'use client';
import DesktopCueImageBackup from './desktop-cue-image-backup';
import DesktopDiagnosticsPanel from './desktop-diagnostics-panel';
import DesktopPackagesPanel from './desktop-packages-panel';
import DesktopSqlPanel from './desktop-sql-panel';
import DesktopWorkspacePanel from './desktop-workspace-panel';

export default function DesktopPlatformPanel() {
  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return null;
  return (
    <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5 sm:p-6">
      <h2 className="text-lg font-semibold text-[var(--foreground)]">JackYun 桌面版</h2>
      <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground)]">当前为桌面开发预览版。网页由本机服务运行；部分功能仍依赖网络或云端。</p>
      <dl className="mt-4 space-y-2 text-sm">
        <div className="flex justify-between gap-4"><dt>桌面版本</dt><dd>0.1.0 预览版</dd></div>
        <div className="flex justify-between gap-4"><dt>内置网站版本</dt><dd>__WEBSITE_VERSION__</dd></div>
        <div className="flex justify-between gap-4"><dt>平台能力</dt><dd>规范化 SQL 引擎、Ed25519 验签包管理、扩展 SDK 与日志诊断</dd></div>
      </dl>
      <DesktopSqlPanel />
      <DesktopPackagesPanel />
      <DesktopWorkspacePanel />
      <DesktopCueImageBackup />
      <DesktopDiagnosticsPanel />
    </section>
  );
}
