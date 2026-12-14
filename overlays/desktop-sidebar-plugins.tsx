'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLanguage } from '@/components/language-provider';

/**
 * 侧边栏顶部仅保留「开放平台」入口，专门承载轻量级小插件与桌面悬浮挂件；
 * 大功能（如 JackYun AI、课表与专注等）直接作为原生内建模块归入主导航栏。
 */
export default function DesktopSidebarPlugins({ collapsed }: { collapsed: boolean }) {
  const pathname = usePathname();
  const { lang } = useLanguage();
  const isEn = lang === 'en';

  if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return null;

  const pluginsActive = pathname === '/plugins' || pathname.startsWith('/plugins/');

  return (
    <section className="mb-3 border-b border-[var(--sidebar-border)] pb-3">
      <Link
        href="/plugins"
        prefetch={false}
        aria-current={pluginsActive ? 'page' : undefined}
        title={collapsed ? (isEn ? 'Open Platform' : '开放平台') : undefined}
        className="jy-nav-link group"
      >
        <span aria-hidden="true" className="material-icons-round shrink-0 text-[19px] text-[var(--foreground)]">
          extension
        </span>
        {!collapsed && (
          <span className="min-w-0 flex-1 truncate font-medium">
            {isEn ? 'Open Platform' : '开放平台'}
          </span>
        )}
      </Link>
    </section>
  );
}
