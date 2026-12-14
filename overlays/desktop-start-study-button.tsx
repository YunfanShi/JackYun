'use client';
import { workspaceStorage } from '@/lib/sync/repository';


import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { prepareStudyFocus } from '@/actions/study';
import { useAuthMode } from '@/components/auth/auth-mode-provider';
import { useDesktopT } from '@/lib/desktop-i18next';

interface StartStudyButtonProps {
  taskId: string;
  durationMinutes: number;
  taskTitle: string;
}

export default function StartStudyButton({ taskId, durationMinutes, taskTitle }: StartStudyButtonProps) {
  const { userId } = useAuthMode();
  const { t } = useDesktopT('study');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleStart() {
    setError(null);
    startTransition(async () => {
      try {
        let launch;
        if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1' && navigator.onLine) {
          try { launch = await prepareStudyFocus(taskId, durationMinutes); }
          catch {
            if (!userId) throw new Error(t('loginRequired'));
          }
        }
        if (!launch) {
          if (!userId && process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') throw new Error(t('loginRequired'));
          launch = { focusTaskId: crypto.randomUUID(), studyTaskId: taskId, title: taskTitle, durationMinutes };
        }
        workspaceStorage.setItem('jackyun_pomodoro_launch', JSON.stringify({
          ...launch,
          autoStart: true,
          createdAt: new Date().toISOString(),
        }));
        await workspaceStorage.flush();
        router.push('/pomodoro');
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : t('startFailed'));
      }
    });
  }

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="button"
        onClick={handleStart}
        disabled={isPending}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1a73e8] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#185abc] disabled:cursor-wait disabled:opacity-60"
      >
        <span className="material-icons-round text-base">play_arrow</span>
        {isPending ? t('preparing') : t('startStudy')}
      </button>
      {error && <span className="max-w-40 text-right text-[10px] text-[#d93025]">{error}</span>}
    </div>
  );
}
