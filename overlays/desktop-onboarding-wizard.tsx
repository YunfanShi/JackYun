'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getStoredLanguage, storeLanguage, STORAGE_KEY } from '@/lib/i18n';

type WizardLang = 'zh' | 'en';

interface RecommendedModel {
  id: string;
  lmsId: string;
  ollamaId: string;
  name: string;
  tier?: '8gb' | '16gb' | '24gb' | '32gb';
  size: string;
  minRamGb: number;
  badge: string;
  tag: string;
  speed?: string;
  intelligence?: string;
  thinkingType?: string;
  vision?: boolean;
  note: string;
}

interface EnvInfo {
  hardware: {
    platform: string;
    arch: string;
    memoryGb: number;
    isAppleSilicon: boolean;
    recommendedModel: string;
  };
  core: {
    ready: boolean;
    nodeVersion: string;
    sqliteReady: boolean;
    builtinWhisperReady: boolean;
  };
  brew: { installed: boolean; path: string | null };
  lmStudio: { installed: boolean; appPath: string | null; cliPath: string | null; running: boolean; modelCount: number };
  ollama: { installed: boolean; path: string | null; version: string | null; running: boolean; modelCount: number };
  python3: { installed: boolean; path: string | null; version: string | null };
  aiReady: boolean;
  loadedModels: string[];
  recommendedModels?: RecommendedModel[];
}

interface OnboardingState {
  completed: boolean;
  termsAccepted: boolean;
  termsVersion: string;
  preferredLang?: WizardLang;
  acceptedAt: string | null;
  completedAt: string | null;
}

interface InstallJob {
  id: string;
  target: string;
  status: 'running' | 'done' | 'error';
  log: string;
}

/** Render plain legal text cleanly as structured typography (no ASCII lines, no raw markdown). */
function LegalDocumentView({ text }: { text: string }) {
  const blocks = useMemo(() => {
    const lines = text.split('\n');
    const out: Array<{ kind: 'title' | 'chapter' | 'meta' | 'item' | 'para'; text: string }> = [];
    let buffer = '';

    const flush = () => {
      const clean = buffer.trim();
      if (clean) out.push({ kind: 'para', text: clean });
      buffer = '';
    };

    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (!trimmed) {
        flush();
        continue;
      }
      if (/^={5,}$/.test(trimmed) || /^-{5,}$/.test(trimmed)) {
        flush();
        continue;
      }
      if (i <= 2 && (trimmed.includes('最终用户许可协议') || trimmed.includes('End User License Agreement'))) {
        flush();
        out.push({ kind: 'title', text: trimmed });
        continue;
      }
      if (
        /^(第[一二三四五六七八九十百]+章|附则|确认声明|重要提示|Chapter\s+\d+|Notice Before Use)/.test(trimmed)
      ) {
        flush();
        out.push({ kind: 'chapter', text: trimmed });
        continue;
      }
      if (/^(文档编号|生效日期|最后修订|适用软件|运营\/开发方|Document ID|Effective Date|Last Updated|Applies To|Developer)[:：]/.test(trimmed)) {
        flush();
        out.push({ kind: 'meta', text: trimmed });
        continue;
      }
      if (/^(\([a-z0-9]+\)|[0-9]+\.\s|-\s|\[\s\])/.test(trimmed)) {
        flush();
        out.push({ kind: 'item', text: trimmed });
        continue;
      }
      // Join wrapped lines within the same paragraph cleanly
      buffer = buffer ? `${buffer}${/[\u4e00-\u9fff]$/.test(buffer) ? '' : ' '}${trimmed}` : trimmed;
    }
    flush();
    return out;
  }, [text]);

  return (
    <div className="space-y-2.5 text-xs leading-relaxed text-[var(--foreground)]/90">
      {blocks.map((b, idx) => {
        if (b.kind === 'title') {
          return (
            <h2 key={idx} className="text-base font-bold tracking-tight text-[var(--foreground)]">
              {b.text}
            </h2>
          );
        }
        if (b.kind === 'meta') {
          return (
            <p key={idx} className="text-[11px] text-[var(--muted-foreground)]">
              {b.text}
            </p>
          );
        }
        if (b.kind === 'chapter') {
          return (
            <h3
              key={idx}
              className="mt-4 border-t border-[var(--card-border)] pt-3 text-sm font-bold text-[var(--foreground)]"
            >
              {b.text}
            </h3>
          );
        }
        if (b.kind === 'item') {
          return (
            <p key={idx} className="pl-4 text-[var(--foreground)]/85">
              {b.text}
            </p>
          );
        }
        return (
          <p key={idx} className="text-[var(--foreground)]/85">
            {b.text}
          </p>
        );
      })}
    </div>
  );
}

export default function DesktopOnboardingWizard() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [lang, setLang] = useState<WizardLang>('zh');
  const [loading, setLoading] = useState(false);
  const [env, setEnv] = useState<EnvInfo | null>(null);
  const [state, setState] = useState<OnboardingState | null>(null);
  const [termsChecked, setTermsChecked] = useState(false);
  const [termsText, setTermsText] = useState('');
  const [termsVersion, setTermsVersion] = useState('JYD-TOP-2026-12-ZH');
  const [activeJob, setActiveJob] = useState<InstallJob | null>(null);
  const [modelTierFilter, setModelTierFilter] = useState<'fit' | 'all' | '8gb' | '16gb' | '24gb' | '32gb'>('fit');
  const [micStatus, setMicStatus] = useState<'idle' | 'granted' | 'denied'>('idle');
  const [error, setError] = useState('');
  const pollTimerRef = useRef<number | null>(null);

  const isEn = lang === 'en';

  const applyLanguage = useCallback((nextLang: WizardLang) => {
    setLang(nextLang);
    try {
      storeLanguage(nextLang);
      document.documentElement.lang = nextLang === 'en' ? 'en' : 'zh-CN';
      window.dispatchEvent(new CustomEvent('jackyun-language-change', { detail: { language: nextLang } }));
      window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY, newValue: nextLang }));
    } catch {
      // ignore
    }
  }, []);

  const loadTerms = useCallback(async (targetLang: WizardLang) => {
    try {
      const res = await fetch(`/__desktop/v1/onboarding/terms?lang=${targetLang}`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const data = await res.json();
      if (data?.text) setTermsText(String(data.text));
      if (data?.termsVersion) setTermsVersion(String(data.termsVersion));
    } catch {
      // ignore
    }
  }, []);

  const fetchStatus = useCallback(async (forceOpen = false) => {
    if (typeof window === 'undefined') return;
    const isLocalDesktop = window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
    if (!forceOpen && (window.location.pathname.startsWith('/float/') || window.location.pathname.startsWith('/m') || !isLocalDesktop)) return;
    setLoading(true);
    try {
      const res = await fetch('/__desktop/v1/onboarding/status', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) return;
      setEnv(data.env);
      setState(data.state);
      if (data.state?.termsAccepted) setTermsChecked(true);
      if (forceOpen) {
        setStep(0);
        setOpen(true);
      } else if (data.needsOnboarding) {
        setStep(0);
        setOpen(true);
      }
    } catch {
      // Ignore if running outside desktop backend
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_JACKYUN_DESKTOP !== '1') return;
    try {
      const stored = getStoredLanguage();
      if (stored === 'en' || stored === 'zh') setLang(stored);
    } catch {
      // ignore
    }
    void fetchStatus(false);

    const onReopen = () => {
      setError('');
      try {
        const stored = getStoredLanguage();
        if (stored === 'en' || stored === 'zh') setLang(stored);
      } catch {
        // ignore
      }
      void fetchStatus(true);
    };
    const onLangChange = (e: Event) => {
      const next = (e as CustomEvent<{ language?: string }>).detail?.language;
      if (next === 'en' || next === 'zh') setLang(next);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && (e.newValue === 'en' || e.newValue === 'zh')) {
        setLang(e.newValue);
      }
    };
    window.addEventListener('jackyun-open-onboarding', onReopen);
    window.addEventListener('jackyun-language-change', onLangChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('jackyun-open-onboarding', onReopen);
      window.removeEventListener('jackyun-language-change', onLangChange);
      window.removeEventListener('storage', onStorage);
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, [fetchStatus]);

  useEffect(() => {
    if (!open) return;
    void loadTerms(lang);
  }, [open, lang, loadTerms]);

  // Ensure env is loaded whenever entering step 2
  useEffect(() => {
    if (open && step === 2 && !env && !loading) {
      void fetchStatus(false);
    }
  }, [open, step, env, loading, fetchStatus]);

  async function acceptTermsAndNext() {
    if (!termsChecked) return;
    setError('');
    try {
      const res = await fetch('/__desktop/v1/onboarding/accept-terms', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data?.error || (isEn ? 'Failed to save agreement' : '保存协议状态失败'));
      setState(data.state);
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : isEn ? 'Failed to save agreement' : '保存协议状态失败');
    }
  }

  async function triggerInstall(target: string, modelId?: string) {
    setError('');
    try {
      const res = await fetch('/__desktop/v1/onboarding/install', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, ...(modelId ? { modelId } : {}) }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data?.error || (isEn ? 'Failed to start installer' : '启动安装失败'));
      setActiveJob(data.job);

      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
      if (data.job.status === 'running') {
        let inFlight = false;
        pollTimerRef.current = window.setInterval(async () => {
          if (document.hidden || inFlight) return;
          inFlight = true;
          try {
            const pRes = await fetch(`/__desktop/v1/onboarding/install-status?jobId=${encodeURIComponent(data.job.id)}`, {
              cache: 'no-store',
              credentials: 'same-origin',
            });
            const pData = await pRes.json();
            if (pData?.job) {
              setActiveJob(pData.job);
              if (pData.job.status !== 'running') {
                if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
                pollTimerRef.current = null;
                void fetchStatus(false);
              }
            }
          } catch {
            // ignore transient poll error
          } finally {
            inFlight = false;
          }
        }, 1200);
      } else {
        window.setTimeout(() => void fetchStatus(false), 1200);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : isEn ? 'Failed to start install task' : '安装任务启动失败');
    }
  }

  async function testMicrophone() {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setMicStatus('granted');
    } catch {
      setMicStatus('denied');
      setError(
        isEn
          ? 'Microphone access denied. Enable JackYun Desktop in System Settings → Privacy & Security → Microphone.'
          : '未能获取麦克风权限，请在「系统设置 → 隐私与安全性 → 麦克风」中允许 JackYun Desktop。',
      );
    }
  }

  async function finishOnboarding() {
    setError('');
    try {
      const res = await fetch('/__desktop/v1/onboarding/complete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data?.error || (isEn ? 'Could not complete setup' : '无法完成引导'));
      setState(data.state);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : isEn ? 'Failed to complete setup' : '完成引导失败');
    }
  }

  if (!open) return null;

  const stepsMeta = [
    { num: 0 as const, label: isEn ? 'Language' : '语言' },
    { num: 1 as const, label: isEn ? 'Terms & Privacy' : '协议与隐私' },
    { num: 2 as const, label: isEn ? 'Environment & AI' : '环境与模型' },
    { num: 3 as const, label: isEn ? 'Voice & Mic' : '语音与权限' },
    { num: 4 as const, label: isEn ? 'Ready' : '完成就绪' },
  ];

  const stepTitles: Record<0 | 1 | 2 | 3 | 4, string> = isEn
    ? {
        0: 'Welcome to JackYun Desktop — Choose Your Language',
        1: 'Terms of Service, Privacy & AI Policy',
        2: 'Environment Check & Local AI Setup',
        3: 'Microphone & Built-in Whisper Voice Tutor',
        4: 'You Are All Set!',
      }
    : {
        0: '欢迎使用 JackYun Desktop — 请选择界面语言',
        1: '最终用户协议、隐私保护与人工智能使用政策',
        2: '自动检测本机环境与本地大模型配置',
        3: '麦克风与内置 Whisper 语音私教预检',
        4: '一切就绪，开启高效学习',
      };

  return (
    <div
      className="fixed inset-0 z-[260] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="JackYun Desktop Setup Wizard"
    >
      <div className="jy-modal-in jy-glass flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-[var(--card-border)] text-[var(--foreground)] shadow-2xl">
        {/* Top Progress Header */}
        <header className="border-b border-[var(--card-border)] px-6 py-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[var(--muted-foreground)]">
                {isEn ? 'JackYun · First-Run Setup' : 'JackYun · 首次启动向导'}
              </p>
              <h1 className="mt-1 text-xl font-bold tracking-tight">{stepTitles[step]}</h1>
            </div>
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => applyLanguage('zh')}
                  className={`rounded-lg px-2.5 py-1 font-semibold ${lang === 'zh' ? 'bg-[var(--foreground)] text-[var(--background)]' : 'text-[var(--muted-foreground)]'}`}
                >
                  中文
                </button>
                <button
                  type="button"
                  onClick={() => applyLanguage('en')}
                  className={`rounded-lg px-2.5 py-1 font-semibold ${lang === 'en' ? 'bg-[var(--foreground)] text-[var(--background)]' : 'text-[var(--muted-foreground)]'}`}
                >
                  EN
                </button>
              </div>
              {state?.completed && (
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-xl border border-[var(--card-border)] px-3 py-1.5 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/10"
                >
                  {isEn ? 'Close' : '关闭'}
                </button>
              )}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-5 gap-2">
            {stepsMeta.map((s) => (
              <div key={s.num} className="space-y-1">
                <div
                  className={`h-1.5 rounded-full transition-all ${
                    step >= s.num ? 'bg-[var(--brand)]' : 'bg-black/10 dark:bg-white/10'
                  }`}
                />
                <p
                  className={`text-[11px] font-semibold ${
                    step === s.num ? 'text-[var(--brand)]' : 'text-[var(--muted-foreground)]'
                  }`}
                >
                  {s.num + 1}. {s.label}
                </p>
              </div>
            ))}
          </div>
        </header>

        {/* Step Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {error && (
            <div role="alert" className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-semibold text-rose-600 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* STEP 0: Language Picker */}
          {step === 0 && (
            <div className="space-y-5 py-4">
              <p className="text-center text-sm text-[var(--muted-foreground)]">
                {isEn
                  ? 'Select your preferred interface language. You can change it anytime in Settings.'
                  : '请选择你偏好的界面与协议语言，后续可随时在「设置」中切换。'}
              </p>
              <div className="mx-auto grid max-w-xl gap-4 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => applyLanguage('zh')}
                  className={`rounded-2xl border p-6 text-left transition-all ${
                    lang === 'zh'
                      ? 'border-[var(--brand)] bg-[var(--brand)]/10 ring-2 ring-[var(--brand)]/25'
                      : 'border-[var(--card-border)] bg-[var(--background)] hover:border-[var(--brand)]/50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-lg font-bold">简体中文</span>
                    {lang === 'zh' && <span className="rounded-full bg-[var(--brand)] px-2 py-0.5 text-[10px] font-bold text-white dark:text-[#202124]">已选</span>}
                  </div>
                  <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                    中文界面、中文服务条款与隐私政策、中英双语 CUE 复习与 AI 陪练。
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => applyLanguage('en')}
                  className={`rounded-2xl border p-6 text-left transition-all ${
                    lang === 'en'
                      ? 'border-[var(--brand)] bg-[var(--brand)]/10 ring-2 ring-[var(--brand)]/25'
                      : 'border-[var(--card-border)] bg-[var(--background)] hover:border-[var(--brand)]/50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-lg font-bold">English</span>
                    {lang === 'en' && <span className="rounded-full bg-[var(--brand)] px-2 py-0.5 text-[10px] font-bold text-white dark:text-[#202124]">Selected</span>}
                  </div>
                  <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                    English interface, English Terms & Privacy Policy, local AI & Whisper voice tutoring.
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* STEP 1: Clean Formatted Legal Reader */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted-foreground)]">
                <span>
                  {isEn ? 'Document ID: ' : '文档编号：'}
                  <code className="rounded bg-black/5 px-1.5 py-0.5 font-mono dark:bg-white/10">{termsVersion}</code>
                </span>
                <span>{isEn ? 'Scroll to read the full policy' : '向下滚动阅读完整协议'}</span>
              </div>
              <div className="max-h-80 overflow-y-auto rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-5">
                {termsText ? (
                  <LegalDocumentView text={termsText} />
                ) : (
                  <p className="text-xs text-[var(--muted-foreground)]">
                    {isEn ? 'Loading Terms of Policy…' : '正在加载正式协议文本…'}
                  </p>
                )}
              </div>

              <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[var(--brand)]/35 bg-[var(--brand)]/5 p-4 text-sm">
                <input
                  type="checkbox"
                  checked={termsChecked}
                  onChange={(e) => setTermsChecked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand)]"
                />
                <span className="text-xs font-medium leading-relaxed sm:text-sm">
                  {isEn
                    ? 'I have read, understood, and agree to the JackYun Desktop EULA, Terms of Service, Privacy & AI Policy. I understand data is stored locally on my device (requiring my own backups) and AI/speech outputs are study aids only.'
                    : '我已完整阅读、充分理解并同意《JackYun Desktop 最终用户许可协议、服务条款、隐私保护与人工智能使用政策（2026-12）》，知悉本软件采用本地优先存储架构并需自行定期备份本机数据，同时明确了解人工智能及离线语音识别输出仅供学习辅助参考，重要考试与学术评估均以官方教材及 Mark Scheme 为准。'}
                </span>
              </label>
            </div>
          )}

          {/* STEP 2: Auto Environment Detection & 1-Click Dependency Installer */}
          {step === 2 && (
            <div className="space-y-4">
              {env && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-3 text-xs">
                  <span>
                    {isEn ? 'Hardware: ' : '本机配置：'}
                    <strong>{env.hardware.isAppleSilicon ? 'Apple Silicon (arm64)' : `${env.hardware.platform} ${env.hardware.arch}`}</strong> ·{' '}
                    <strong>{env.hardware.memoryGb} GB RAM</strong> · {isEn ? 'Recommended: ' : '推荐极速模型：'}
                    <code className="ml-1 rounded bg-[var(--brand)]/10 px-1.5 py-0.5 font-semibold text-[var(--brand)]">
                      {env.hardware.recommendedModel}
                    </code>
                  </span>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void fetchStatus(false)}
                    className="rounded-lg border border-[var(--card-border)] px-2.5 py-1 font-semibold hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    {loading ? (isEn ? 'Checking…' : '检测中…') : isEn ? '🔄 Re-check' : '🔄 重新检测'}
                  </button>
                </div>
              )}

              <div className="space-y-2.5">
                {/* 1. Core Runtime */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/35 bg-emerald-500/5 p-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                        {isEn ? '✓ Built-in' : '✓ 已内置'}
                      </span>
                      <strong className="text-sm">
                        {isEn
                          ? 'JackYun Core (Node.js + SQLite + Built-in Open-Source Whisper STT)'
                          : 'JackYun 核心引擎（Node.js + SQLite + 内置开源 Whisper 语音）'}
                      </strong>
                    </div>
                    <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                      {isEn
                        ? 'Bundled out of the box. FSRS flashcards, task workbench, notes vault, and offline Whisper work with zero extra install.'
                        : '随安装包自带，无需额外配置即可使用 CUE 遗忘曲线、任务工作台、笔记库与本地语音识别。'}
                    </p>
                  </div>
                </div>

                {/* 2. Local LLM Engine */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          env?.aiReady
                            ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                            : env?.lmStudio.installed || env?.ollama.installed
                              ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {env?.aiReady
                          ? isEn
                            ? `✓ Running (${env.loadedModels.length} loaded)`
                            : `✓ 已运行（${env.loadedModels.length} 个模型就绪）`
                          : env?.lmStudio.installed || env?.ollama.installed
                            ? isEn
                              ? 'Installed · Server Stopped'
                              : '已安装 · 服务未启动'
                            : isEn
                              ? 'Not Installed (Recommended)'
                              : '未安装（强烈推荐）'}
                      </span>
                      <strong className="text-sm">
                        {isEn ? 'Local LLM Runtime (LM Studio / Ollama)' : '本地大模型引擎（LM Studio / Ollama）'}
                      </strong>
                    </div>
                    <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                      {isEn
                        ? 'Powers semantic answer diffing, Feynman voice tutoring, AI exam quizzes, and JackYun AI. LM Studio + MLX is fastest on Apple Silicon.'
                        : '用于 CUE 自动语义批改高亮、AI 语音费曼私教、考前 AI 组卷小测与 JackYun AI 对话（Apple Silicon 强烈推荐 LM Studio + MLX）。'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!env?.lmStudio.installed && (
                      <button
                        type="button"
                        disabled={activeJob?.status === 'running'}
                        onClick={() => void triggerInstall('lm-studio')}
                        className="rounded-xl bg-[var(--brand)] px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50 dark:text-[#202124]"
                      >
                        {isEn ? 'Install LM Studio' : '一键安装 LM Studio'}
                      </button>
                    )}
                    {!env?.ollama.installed && (
                      <button
                        type="button"
                        disabled={activeJob?.status === 'running'}
                        onClick={() => void triggerInstall('ollama')}
                        className="rounded-xl border border-[var(--card-border)] px-3 py-1.5 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        {isEn ? 'Install Ollama' : '安装 Ollama'}
                      </button>
                    )}
                    {env?.lmStudio.installed && !env.lmStudio.running && (
                      <button
                        type="button"
                        disabled={activeJob?.status === 'running'}
                        onClick={() => void triggerInstall('start-lm-studio')}
                        className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white"
                      >
                        {isEn ? 'Start LM Studio' : '一键启动 LM Studio'}
                      </button>
                    )}
                  </div>
                </div>

                {/* 3. Hardware-Tiered Recommended Models Catalog */}
                {env?.recommendedModels && env.recommendedModels.length > 0 && (
                  <div className="space-y-2.5 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong className="text-sm">
                          {isEn
                            ? `Recommended Local Models (${env.recommendedModels.length} curated by RAM)`
                            : `推荐本地大模型库（按电脑内存配置分档 · 共 ${env.recommendedModels.length} 款）`}
                        </strong>
                        <p className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">
                          {env.hardware.memoryGb} GB RAM ·{' '}
                          {env.lmStudio.cliPath
                            ? isEn
                              ? 'Pulls MLX models via LM Studio CLI (lms get)'
                              : '将通过 LM Studio CLI (lms get) 拉取 MLX 加速版'
                            : env.ollama.installed
                              ? isEn
                                ? 'Pulls via Ollama (ollama pull)'
                                : '将通过 Ollama (ollama pull) 拉取'
                              : isEn
                                ? 'Install LM Studio or Ollama above first'
                                : '请先安装上方 LM Studio 或 Ollama'}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1 text-[11px]">
                        {(
                          [
                            ['fit', isEn ? `Fits ${env.hardware.memoryGb}GB` : `适配本机 (${env.hardware.memoryGb}GB)`],
                            ['8gb', '8GB'],
                            ['16gb', '16GB'],
                            ['24gb', '24GB'],
                            ['32gb', '32GB+'],
                            ['all', isEn ? 'All' : '全部'],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setModelTierFilter(key)}
                            className={`rounded-lg px-2 py-1 font-semibold transition ${
                              modelTierFilter === key
                                ? 'bg-[var(--brand)] text-white dark:text-[#202124]'
                                : 'bg-black/5 text-[var(--muted-foreground)] hover:text-[var(--foreground)] dark:bg-white/10'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-2.5 text-[11px] text-[var(--muted-foreground)] sm:grid-cols-3">
                      <p>
                        <strong className="text-[var(--foreground)]">{isEn ? '⚡ Speed vs Depth: ' : '⚡ 速度 vs 智商：'}</strong>
                        {isEn
                          ? '3B–4B replies in 1–2s for daily grading; 9B–14B excels at STEM & essays; 32B is deepest but slower.'
                          : '3B–4B 秒回适合日常批改/语音；9B–14B 理科与英文更强；32B 最博学但较慢。'}
                      </p>
                      <p>
                        <strong className="text-[var(--foreground)]">{isEn ? '💭 Fast vs Reasoning: ' : '💭 非思考 vs 思考：'}</strong>
                        {isEn
                          ? 'Use Non-Thinking / Fast models for CUE & voice; switch to DeepSeek-R1 only for hard math proofs.'
                          : '日常 CUE 选「纯非思考/支持关思考」零等待；啃数理难题再切 DeepSeek-R1。'}
                      </p>
                      <p>
                        <strong className="text-[var(--foreground)]">{isEn ? '🚀 MoE & Vision: ' : '🚀 MoE 与识图：'}</strong>
                        {isEn
                          ? 'MoE (30B-A3B) gives 30B knowledge at 3B speed; 👁️ models can read screenshots & slides.'
                          : 'MoE (30B-A3B) 兼得高智商与 3B 速度；带 👁️ 标识可识别错题截图与 PPT。'}
                      </p>
                    </div>

                    <div className="grid max-h-80 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                      {env.recommendedModels
                        .filter((m) =>
                          modelTierFilter === 'all'
                            ? true
                            : modelTierFilter === 'fit'
                              ? env.hardware.memoryGb >= m.minRamGb
                              : m.tier === modelTierFilter,
                        )
                        .map((m) => {
                          const ramOk = env.hardware.memoryGb >= m.minRamGb;
                          const alreadyLoaded = (env.loadedModels ?? []).some(
                            (lm) =>
                              typeof lm === 'string' &&
                              lm.toLowerCase().includes(String(m.id || '').toLowerCase().replace('-instruct', '')),
                          );
                          return (
                            <div
                              key={m.id}
                              className={`flex flex-col justify-between gap-2 rounded-xl border p-3 text-xs ${
                                alreadyLoaded
                                  ? 'border-emerald-500/40 bg-emerald-500/5'
                                  : 'border-[var(--card-border)] bg-[var(--card)]'
                              }`}
                            >
                              <div className="space-y-1.5">
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <strong className="text-xs">{m.name}</strong>
                                  <span className="rounded bg-[var(--brand)]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--brand)]">
                                    {m.badge}
                                  </span>
                                </div>
                                <p className="text-[10px] text-[var(--muted-foreground)]">
                                  {m.size} · {m.minRamGb}GB+ RAM · {m.tag}
                                </p>
                                <div className="flex flex-wrap gap-1 text-[10px]">
                                  {m.speed && <span className="rounded bg-black/5 px-1.5 py-0.5 dark:bg-white/10">{m.speed}</span>}
                                  {m.intelligence && <span className="rounded bg-black/5 px-1.5 py-0.5 dark:bg-white/10">{m.intelligence}</span>}
                                  {m.thinkingType && (
                                    <span className={`rounded px-1.5 py-0.5 font-semibold ${m.thinkingType.includes('强制') ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'}`}>
                                      {m.thinkingType}
                                    </span>
                                  )}
                                  {m.vision && (
                                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-semibold text-sky-700 dark:text-sky-300">
                                      👁️ {isEn ? 'Vision' : '支持识图'}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] leading-snug text-[var(--muted-foreground)]">{m.note}</p>
                              </div>
                              <div className="flex items-center justify-between gap-2 pt-1">
                                <span className={`text-[10px] font-semibold ${alreadyLoaded ? 'text-emerald-600 dark:text-emerald-300' : ramOk ? 'text-[var(--muted-foreground)]' : 'text-amber-600 dark:text-amber-300'}`}>
                                  {alreadyLoaded
                                    ? isEn ? '✓ Loaded' : '✓ 已加载就绪'
                                    : ramOk
                                      ? isEn ? '✓ Fits RAM' : '✓ 本机内存充裕'
                                      : isEn ? '⚠ Tight RAM' : '⚠ 内存可能偏紧'}
                                </span>
                                <button
                                  type="button"
                                  disabled={activeJob?.status === 'running' || (!env.lmStudio.cliPath && !env.ollama.installed)}
                                  onClick={() => void triggerInstall('pull-model', m.id)}
                                  className="rounded-lg border border-[var(--brand)]/40 bg-[var(--brand)]/10 px-2.5 py-1 text-[11px] font-bold text-[var(--brand)] hover:bg-[var(--brand)]/20 disabled:opacity-40"
                                >
                                  {isEn ? 'Pull Model' : '一键拉取'}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                )}

                {/* 4. Python 3 (Optional) */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          env?.python3.installed
                            ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                            : 'bg-black/10 text-[var(--muted-foreground)] dark:bg-white/10'
                        }`}
                      >
                        {env?.python3.installed ? `✓ ${env.python3.version || 'Installed'}` : isEn ? 'Optional' : '可选 · 未安装'}
                      </span>
                      <strong className="text-sm">{isEn ? 'Python 3 Scientific Runtime' : 'Python 3 科学计算环境'}</strong>
                    </div>
                    <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                      {isEn
                        ? 'Used by the AI exact math/physics calculator tool and optional MCP plugins.'
                        : '用于 AI 数学/物理精确验算工具（run_python_calc）与部分 MCP 扩展插件。'}
                    </p>
                  </div>
                  {!env?.python3.installed && (
                    <button
                      type="button"
                      disabled={activeJob?.status === 'running'}
                      onClick={() => void triggerInstall('python3')}
                      className="rounded-xl border border-[var(--card-border)] px-3 py-1.5 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      {isEn ? 'Install Python 3' : '一键安装 Python 3'}
                    </button>
                  )}
                </div>
              </div>

              {activeJob && (
                <div className="rounded-2xl border border-[var(--card-border)] bg-black/90 p-3.5 text-xs text-emerald-300">
                  <div className="mb-1.5 flex items-center justify-between font-semibold">
                    <span>
                      {isEn ? 'Installer Job' : '安装任务'} ({activeJob.target}) ·{' '}
                      {activeJob.status === 'running'
                        ? isEn ? 'Running…' : '正在执行…'
                        : activeJob.status === 'done'
                          ? isEn ? '✓ Done' : '✓ 已完成'
                          : isEn ? 'Finished (see log)' : '执行结束（请查看日志）'}
                    </span>
                    <button type="button" onClick={() => setActiveJob(null)} className="text-white/60 hover:text-white">
                      {isEn ? 'Hide' : '隐藏日志'}
                    </button>
                  </div>
                  <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-white/85">
                    {activeJob.log || 'Starting…'}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* STEP 3: Microphone & Voice Check */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold">
                      {isEn ? '🎙️ Microphone & Built-in Whisper Voice Tutor' : '🎙️ 麦克风权限与内置 Whisper 语音私教'}
                    </h3>
                    <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                      {isEn
                        ? 'Grant microphone access to enable hands-free full-duplex Feynman voice tutoring powered by built-in offline Whisper.'
                        : '授权麦克风后，你可以在 CUE 复习中开启「免动手全双工语音私教」，直接口述讲解并由内置开源 Whisper 离线识别。'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void testMicrophone()}
                    className={`rounded-xl px-4 py-2 text-xs font-bold ${
                      micStatus === 'granted'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-[var(--brand)] text-white dark:text-[#202124]'
                    }`}
                  >
                    {micStatus === 'granted'
                      ? isEn ? '✓ Microphone Ready' : '✓ 麦克风已授权就绪'
                      : isEn ? 'Authorize & Test Mic' : '授权并测试麦克风'}
                  </button>
                </div>
                {micStatus === 'granted' && (
                  <p className="mt-3 rounded-xl bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    {isEn
                      ? '✓ Microphone is ready! Built-in Whisper weights (~75MB) will cache locally on first use for 100% offline speech recognition.'
                      : '✓ 麦克风权限正常！首次使用内置 Whisper 时将自动缓存 ~75MB 权重，随后完全离线运行。'}
                  </p>
                )}
              </div>
              <p className="text-xs text-[var(--muted-foreground)]">
                {isEn
                  ? 'You can re-open this setup wizard anytime in Settings → About → Setup & Diagnostics.'
                  : '提示：即使暂时跳过麦克风或本地大模型安装，你也可以随时在「设置 → 关于 → 安装引导与环境检测」中再次配置。'}
              </p>
            </div>
          )}

          {/* STEP 4: All Ready */}
          {step === 4 && (
            <div className="space-y-4 py-4 text-center">
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                <span className="material-icons-round text-3xl">verified</span>
              </div>
              <h2 className="text-xl font-bold">
                {isEn ? 'Setup Complete — Welcome to JackYun Desktop!' : '配置完成，欢迎进入 JackYun Desktop！'}
              </h2>
              <p className="mx-auto max-w-lg text-sm text-[var(--muted-foreground)]">
                {isEn
                  ? 'Start reviewing with FSRS forgetting curves, hands-free voice tutoring, AI exam quizzes, and your local-first study workspace.'
                  : '你可以立即开始使用 FSRS 遗忘曲线 CUE 复习工作室、免动手全双工语音私教、考前 AI 组卷小测、任务工作台与本地 AI 助手。'}
              </p>
              <div className="mx-auto grid max-w-xl grid-cols-2 gap-2.5 pt-2 text-left text-xs sm:grid-cols-4">
                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3">
                  <strong className="block text-emerald-600 dark:text-emerald-300">{isEn ? '✓ Policy' : '✓ 隐私协议'}</strong>
                  <span className="text-[var(--muted-foreground)]">{isEn ? 'Accepted' : '已确认同意'}</span>
                </div>
                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3">
                  <strong className="block text-emerald-600 dark:text-emerald-300">{isEn ? '✓ Local DB' : '✓ 本地数据'}</strong>
                  <span className="text-[var(--muted-foreground)]">SQLite</span>
                </div>
                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3">
                  <strong className={`block ${env?.aiReady ? 'text-emerald-600 dark:text-emerald-300' : 'text-amber-600 dark:text-amber-300'}`}>
                    {env?.aiReady ? (isEn ? '✓ Local AI' : '✓ 本机 AI') : isEn ? '○ Local AI' : '○ 本机 AI'}
                  </strong>
                  <span className="text-[var(--muted-foreground)]">
                    {env?.aiReady ? (isEn ? 'Online' : '服务在线') : isEn ? 'Optional' : '可稍后开启'}
                  </span>
                </div>
                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-3">
                  <strong className="block text-emerald-600 dark:text-emerald-300">✓ Whisper</strong>
                  <span className="text-[var(--muted-foreground)]">{isEn ? 'Built-in' : '已内置就绪'}</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Navigation */}
        <footer className="flex items-center justify-between gap-3 border-t border-[var(--card-border)] px-6 py-4">
          <div>
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s > 0 ? ((s - 1) as 0 | 1 | 2 | 3 | 4) : s))}
                className="rounded-xl border border-[var(--card-border)] px-4 py-2 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/10"
              >
                {isEn ? '← Back' : '← 上一步'}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {step === 0 && (
              <button
                type="button"
                onClick={() => setStep(1)}
                className="rounded-xl bg-[var(--brand)] px-5 py-2.5 text-sm font-bold text-white dark:text-[#202124]"
              >
                {isEn ? 'Continue →' : '继续：阅读协议 →'}
              </button>
            )}
            {step === 1 && (
              <button
                type="button"
                disabled={!termsChecked}
                onClick={() => void acceptTermsAndNext()}
                className="rounded-xl bg-[var(--brand)] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-40 dark:text-[#202124]"
              >
                {isEn ? 'Agree & Check Environment →' : '同意协议并检测环境 →'}
              </button>
            )}
            {step === 2 && (
              <button
                type="button"
                onClick={() => setStep(3)}
                className="rounded-xl bg-[var(--brand)] px-5 py-2.5 text-sm font-bold text-white dark:text-[#202124]"
              >
                {isEn ? 'Next: Voice & Mic →' : '下一步：语音权限 →'}
              </button>
            )}
            {step === 3 && (
              <button
                type="button"
                onClick={() => setStep(4)}
                className="rounded-xl bg-[var(--brand)] px-5 py-2.5 text-sm font-bold text-white dark:text-[#202124]"
              >
                {isEn ? 'Next: Finish →' : '下一步：完成配置 →'}
              </button>
            )}
            {step === 4 && (
              <button
                type="button"
                onClick={() => void finishOnboarding()}
                className="rounded-xl bg-[var(--brand)] px-6 py-2.5 text-sm font-bold text-white shadow-sm dark:text-[#202124]"
              >
                {isEn ? 'Enter JackYun →' : '立即进入 JackYun →'}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
