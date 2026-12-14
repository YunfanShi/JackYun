'use client';

import Link from 'next/link';
import { useDesktopT } from '@/lib/desktop-i18next';

export default function DesktopReviewPage() {
  const { t } = useDesktopT('review');
  return (
    <main className="page-enter jy-fade-up mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-semibold text-[var(--foreground)]">{t('title')}</h1>
      <p className="mt-3 text-sm leading-6 text-[var(--muted-foreground)]">{t('description')}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link href="/schedule?view=cue" className="rounded-xl bg-[var(--foreground)] px-4 py-3 text-sm font-semibold text-[var(--background)] transition-opacity hover:opacity-90">
          {t('openCue')}
        </Link>
        <Link href="/quiz" className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-4 py-3 text-sm font-semibold text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]/30">
          {t('openQuiz')}
        </Link>
      </div>
    </main>
  );
}
