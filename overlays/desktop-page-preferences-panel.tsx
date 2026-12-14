'use client';

import { useState } from 'react';
import { sanitizePagePreferences } from '@/lib/page-preferences';
import CloudPreferencesPanel from './cloud-preferences-panel';
import { useLanguage } from '@/components/language-provider';

// Only include pages that have genuine, meaningful page-specific settings (no filler pages)
const REAL_CONFIGURABLE_PAGES = [
  { id: 'dashboard', labelZh: '首页工作台（每日学习目标）', labelEn: 'Dashboard (Daily Goal)' },
  { id: 'schedule', labelZh: '日程与 CUE 学习（乱序与星空动效）', labelEn: 'Schedule & CUE (Shuffle & FX)' },
  { id: 'quizwise', labelZh: 'QuizWise 刷题（AI 讲解语言与详细度）', labelEn: 'QuizWise (AI Explanation)' },
  { id: 'review', labelZh: '错题复习（AI 讲解语言与详细度）', labelEn: 'Mistake Review (AI Explanation)' },
] as const;

export default function PagePreferencesPanel({
  initialValue,
  learning = {},
  companion = {},
}: {
  initialValue: Record<string, unknown>;
  learning?: Record<string, unknown>;
  companion?: Record<string, unknown>;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [page, setPage] = useState<(typeof REAL_CONFIGURABLE_PAGES)[number]['id']>('dashboard');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        {REAL_CONFIGURABLE_PAGES.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setPage(item.id)}
            className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
              page === item.id
                ? 'bg-[var(--foreground)] text-[var(--background)]'
                : 'border border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            {isEn ? item.labelEn : item.labelZh}
          </button>
        ))}
      </div>

      {page === 'dashboard' && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--foreground)]">
            {isEn ? 'Dashboard Study Goal' : '首页学习目标'}
          </h3>
          <CloudPreferencesPanel
            sectionKey="companion_preferences"
            initialValue={{ goalMinutes: 120, ...companion }}
            fields={[
              {
                key: 'goalMinutes',
                label: isEn ? 'Daily study goal (minutes)' : '每日学习目标（分钟）',
                description: isEn ? 'Used for dashboard progress and focus stats, saved locally.' : '用于首页进度与专注统计，立即保存在本机。',
                type: 'number',
                min: 10,
                max: 1440,
              },
            ]}
          />
        </section>
      )}

      {page === 'schedule' && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--foreground)]">
            {isEn ? 'Schedule & CUE Study' : '日程与 CUE 学习'}
          </h3>
          <CloudPreferencesPanel
            sectionKey="learning_preferences"
            initialValue={{ cueShuffle: true, cueGameEnabled: true, ...learning }}
            fields={[
              {
                key: 'cueShuffle',
                label: isEn ? 'Shuffle new study sessions' : '新学习默认乱序',
                description: isEn ? 'Applies only to new CUE sessions; existing progress keeps its order.' : '只影响新开始的 CUE 学习，已保存进度保留原顺序。',
                type: 'boolean',
              },
              {
                key: 'cueGameEnabled',
                label: isEn ? 'Cosmic starlight rewards' : '桌面宇宙与星空收藏',
                description: isEn ? 'Show starlight visual feedback and collectibles during desktop CUE reviews.' : '开启后在桌面端 CUE 学习时显示星空反馈与收藏。',
                type: 'boolean',
              },
            ]}
          />
        </section>
      )}

      {(page === 'quizwise' || page === 'review') && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--foreground)]">
            {isEn ? 'AI Explanation Preferences' : '答题与复习 AI 讲解偏好'}
          </h3>
          <CloudPreferencesPanel
            sectionKey="learning_preferences"
            initialValue={{ quizAnswerLanguage: 'zh_kw_en', quizFeedbackLevel: 'normal', ...learning }}
            fields={[
              {
                key: 'quizAnswerLanguage',
                label: isEn ? 'Explanation language' : '讲解语言',
                description: isEn ? 'Shared AI explanation language for practice and mistake reviews.' : '刷题和复习共用的 AI 讲解语言。',
                type: 'select',
                options: [
                  { value: 'zh_kw_en', label: isEn ? 'Chinese + English Keywords' : '中文 / 英文关键词' },
                  { value: 'zh', label: isEn ? 'Chinese' : '中文' },
                  { value: 'en', label: 'English' },
                  { value: 'bilingual', label: isEn ? 'Bilingual' : '中英双语' },
                ],
              },
              {
                key: 'quizFeedbackLevel',
                label: isEn ? 'Detail level' : '讲解详细程度',
                description: isEn ? 'Controls how detailed newly generated explanations are.' : '控制新生成的题目讲解详略。',
                type: 'select',
                options: [
                  { value: 'brief', label: isEn ? 'Brief' : '简洁' },
                  { value: 'normal', label: isEn ? 'Standard' : '标准' },
                  { value: 'detailed', label: isEn ? 'Detailed' : '详细' },
                ],
              },
            ]}
          />
        </section>
      )}

      <details className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-3">
        <summary className="cursor-pointer text-xs font-medium text-[var(--muted-foreground)]">
          {isEn ? 'Typography & Width (Selected Page)' : '高级排版微调（当前页阅读字号与宽度）'}
        </summary>
        <div className="mt-3">
          <CloudPreferencesPanel
            key={page}
            sectionKey="page_preferences"
            initialValue={sanitizePagePreferences(initialValue)}
            fields={[
              {
                key: `${page}:size`,
                label: isEn ? 'Font size' : '阅读字号',
                description: isEn ? 'Adjusts text size only for the selected page.' : '仅调整当前选定页面的文字大小。',
                type: 'select',
                options: [
                  { value: 'normal', label: isEn ? 'Standard' : '标准' },
                  { value: 'large', label: isEn ? 'Large' : '大字' },
                ],
              },
              {
                key: `${page}:width`,
                label: isEn ? 'Content width' : '内容宽度',
                description: isEn ? 'Choose full workspace width or centered reading width.' : '选择完整工作区或居中阅读宽度。',
                type: 'select',
                options: [
                  { value: 'full', label: isEn ? 'Full Width' : '完整工作区' },
                  { value: 'reading', label: isEn ? 'Reading Width' : '居中阅读' },
                ],
              },
            ]}
          />
        </div>
      </details>
    </div>
  );
}
