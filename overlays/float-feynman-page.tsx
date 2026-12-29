'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

interface BatchItem {
  slot: number;
  code?: string;
  cueId: string;
  subjectName?: string;
  unit?: string;
  prompt?: string;
  subtitle?: string;
  answer?: string;
  markingPoints?: string[];
  pointRecall?: {total:number;independent:number[];hinted:number[];missed:number[]};
  hitPoints?: number[];
  missedPoints?: number[];
  ratedGrade?: number;
  skipped?: boolean;
  isRetry?: boolean;
}

interface SessionMeta {
  active: boolean;
  sessionMode: string;
  batchNumber: number;
  subjectName: string;
  unit: string;
  total: number;
  batchItems: BatchItem[];
  activeCodes: string[];
  remainingCount: number;
  updatedAt: number;
}

const GRADE_META: Record<number, { letter: string; label: string; cls: string }> = {
  4: { letter: 'A', label: '秒过', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/35' },
  3: { letter: 'B', label: '想起', cls: 'bg-sky-500/20 text-sky-300 border-sky-400/35' },
  2: { letter: 'C', label: '模糊', cls: 'bg-amber-500/20 text-amber-300 border-amber-400/35' },
  1: { letter: 'D', label: '忘了', cls: 'bg-rose-500/20 text-rose-300 border-rose-400/35' },
};

export default function FloatFeynmanPage() {
  const [meta, setMeta] = useState<SessionMeta | null>(null);
  const [companionOnline, setCompanionOnline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [spoilerMask, setSpoilerMask] = useState(true);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [pinnedCode, setPinnedCode] = useState<string | null>(null);
  const [toast, setToast] = useState<string>('');

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2600);
  }, []);

  const pollStatus = useCallback(async () => {
    try {
      const res = await fetch('/__desktop/v1/companion/cue-quiz/status', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok) {
        setCompanionOnline(Boolean(data.companionOnline));
        if (data.sessionMeta) setMeta(data.sessionMeta);
      }
    } catch {}
  }, []);

  useEffect(() => {
    void pollStatus();
    const timer = window.setInterval(() => void pollStatus(), 1500);
    return () => window.clearInterval(timer);
  }, [pollStatus]);

  const items = meta?.batchItems || [];
  const ratedCount = useMemo(() => items.filter((it) => it.ratedGrade && it.ratedGrade >= 1 && it.ratedGrade <= 4).length, [items]);
  const unratedItems = useMemo(() => items.filter((it) => !it.skipped && !(it.ratedGrade && it.ratedGrade >= 1 && it.ratedGrade <= 4)), [items]);

  // Automatically follow ChatGPT's active multi-question wave (or user-pinned card)
  const activeItems = useMemo(() => {
    if (items.length === 0) return [];
    if (pinnedCode) {
      const found = items.find((it) => (it.code || `#${it.slot}`).toUpperCase() === pinnedCode.toUpperCase());
      if (found) return [found];
    }
    const codes = (meta?.activeCodes || []).map((c) => c.toUpperCase());
    if (codes.length > 0) {
      const matched = codes
        .map((code) => items.find((it) => (it.code || `#${it.slot}`).toUpperCase() === code))
        .filter((x): x is BatchItem => Boolean(x && !x.skipped));
      if (matched.length > 0) return matched;
    }
    if (unratedItems.length > 0) return unratedItems.slice(0, 2);
    return items.filter(it => !it.skipped).slice(0, 2);
  }, [items, meta?.activeCodes, pinnedCode, unratedItems]);

  const handleLaunchSplit = async (opts: { nextBatch?: boolean; newChat?: boolean } = {}) => {
    if (busy) return;
    setBusy(true);
    try {
      const excludeIds = opts.nextBatch ? items.map((i) => i.cueId) : [];
      const res = await fetch('/__desktop/v1/companion/cue-quiz/launch-split', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          limit: 10,
          excludeIds,
          openChrome: true,
          forceFocusChrome: !companionOnline,
          openWindow: false,
          newChat: Boolean(opts.newChat),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) throw new Error(data?.error || '启动失败');
      setPinnedCode(null);
      setRevealedIds({});
      if (data.sessionMeta) setMeta(data.sessionMeta);
      if (data.emptyDue) {
        flash('暂无其他到期 CUE；暂缓卡不计完成');
      } else {
        flash(`已投喂 ${data.count} 题到 ChatGPT${companionOnline ? '' : '，正在唤起 Chrome'}`);
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : '启动失败');
    } finally {
      setBusy(false);
    }
  };

  const handleDirectRate = async (item: BatchItem, grade: number) => {
    try {
      const res = await fetch('/__desktop/v1/companion/cue-direct-rate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cueId: item.cueId,
          grade,
          hitPoints: item.hitPoints || [],
          missedPoints: item.missedPoints || [],
        }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.acknowledged?.includes(item.cueId)) throw new Error('写入评分未确认');
      setMeta((prev) =>
        prev
          ? {
              ...prev,
              batchItems: prev.batchItems.map((b) => (b.cueId === item.cueId ? { ...b, ratedGrade: grade } : b)),
            }
          : prev,
      );
      flash(`${item.code || `#${item.slot}`} 已记为 ${GRADE_META[grade]?.letter} · ${GRADE_META[grade]?.label}`);
    } catch (err) {
      flash(err instanceof Error ? err.message : '评分失败');
    }
  };

  const handleSkip = async (item: BatchItem) => {
    if (busy || item.ratedGrade) return;
    setBusy(true);
    try {
      const res = await fetch('/__desktop/v1/companion/cue-quiz/command', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({type:item.skipped?'batch-unskip':'batch-skip',cueId:item.cueId,code:item.code})
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '暂缓操作未确认');
      setMeta(data.sessionMeta);
      flash(item.skipped ? '已恢复待复习' : '今日暂缓，不计评分');
      if (!item.skipped) await handleSendToChatGpt('请跳过 '+item.code+'，不评分不讲解，继续其他未评卡。', '已通知 ChatGPT 暂缓');
    } catch (err) { flash(err instanceof Error ? err.message : '暂缓失败'); }
    finally {setBusy(false);}
  };

  const handleSendToChatGpt = async (promptText: string, feedback: string) => {
    try {
      const res = await fetch('/__desktop/v1/companion/cue-quiz/send-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ promptText, openChrome: true }),
      });
      if (!res.ok) throw new Error('发送失败');
      flash(feedback);
    } catch (err) {
      flash(err instanceof Error ? err.message : '发送失败');
    }
  };

  const handleContinueWave = () => {
    if (unratedItems.length === 0) {
      void handleLaunchSplit({ nextBatch: true });
      return;
    }
    const sampleCode = unratedItems[0].code || `#${unratedItems[0].slot}`;
    const listText = unratedItems
      .map((it) => `[${it.code || `#${it.slot}`}] [${it.subjectName || '未分类'}${it.unit ? ' · ' + it.unit : ''}] ${it.prompt || ''}`)
      .join('\n');
    const prompt = [
      `【JackYun 继续本批剩余 ${unratedItems.length} 题】`,
      `请把题问清楚（给出具体场景与 1–2 个明确问题点），拒绝八股文按 OWTE 意译得分；有错漏时对照我原话讲透并停住等我确认再进下一题；末尾同步三类采分点：M+ 独立答出、M~ 提示后答出、M- 最终仍未答出；空类写0，如 [[JY: ${sampleCode}=C|M+1|M~2|M-0]]：`,
      listText,
    ].join('\n');
    void handleSendToChatGpt(prompt, `已通知 ChatGPT 继续剩余 ${unratedItems.length} 题`);
  };

  const handleFinishSession = async () => {
    await fetch('/__desktop/v1/companion/cue-quiz/session-end', { method: 'POST' }).catch(() => {});
    setMeta((prev) => (prev ? { ...prev, active: false, activeCodes: [] } : null));
    flash('本轮复习已结束并保存');
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#07080d] text-[#f3f4f8] selection:bg-indigo-500/30">
      {/* Sticky Obsidian Glass Top Bar */}
      <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-white/10 bg-[#0d0f18]/85 px-4 py-3 backdrop-blur-2xl">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${companionOnline ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]' : 'bg-amber-400'}`} />
            <h1 className="truncate text-[14px] font-semibold tracking-tight text-white">
              ChatGPT 分屏费曼复习
            </h1>
            {items.length > 0 && (
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white/80">
                {ratedCount}/{items.length}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-[11px] text-white/50">
            {companionOnline ? '已与左侧 Chrome ChatGPT 实时联动 · 自动跟随换题' : '点击下方按钮自动拉起 Chrome ChatGPT 开始'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSpoilerMask((v) => !v)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
              spoilerMask ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/30' : 'bg-white/10 text-white/75'
            }`}
          >
            {spoilerMask ? '防剧透 开' : '防剧透 关'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleLaunchSplit({ newChat: false })}
            className="rounded-full bg-white px-3 py-1 text-[11.5px] font-semibold text-black transition hover:opacity-90 disabled:opacity-50"
          >
            {busy ? '启动中…' : items.length > 0 ? '重发/唤起' : '一键开刷'}
          </button>
        </div>
      </header>

      {/* Live Toast */}
      {toast && (
        <div className="mx-3 mt-2.5 rounded-xl border border-indigo-400/30 bg-indigo-500/15 px-3 py-2 text-[12px] text-indigo-100">
          {toast}
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 space-y-4 overflow-y-auto p-3.5 pb-24">
        {!meta?.active || items.length === 0 ? (
          <section className="mt-8 rounded-3xl border border-white/10 bg-[#121521]/90 p-6 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/20 text-indigo-300">
              <span className="material-icons-round text-[26px]">splitscreen</span>
            </div>
            <h2 className="text-[16px] font-semibold text-white">无需打开 Schedule，随时开启分屏复习</h2>
            <p className="mt-2 text-[12.5px] leading-relaxed text-white/60">
              左侧放 Chrome ChatGPT 口述回答，右侧同步展示当前正在考的 1–4 道题目、参考答案防剧透遮罩与实时 Mark Scheme 采分点；ChatGPT 换题时右侧自动切换。
            </p>
            <div className="mt-5 flex flex-col gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLaunchSplit({ newChat: true })}
                className="w-full rounded-2xl bg-white py-3 text-[13.5px] font-semibold text-black transition hover:opacity-90 disabled:opacity-50"
              >
                {busy ? '正在拉取 CUE 并唤起 Chrome…' : '一键开启分屏复习（自动打开 Chrome ChatGPT）'}
              </button>
            </div>
          </section>
        ) : (
          <>
            {/* Batch Overview Pill Strip */}
            <section className="rounded-2xl border border-white/10 bg-[#111420]/85 p-3">
              <div className="mb-2 flex items-center justify-between text-[11.5px] text-white/60">
                <span>
                  第 {meta.batchNumber || 1} 批 · {items.length} 题
                  {meta.remainingCount > 0 ? `（队列剩余 ${meta.remainingCount}）` : ''}
                </span>
                {pinnedCode && (
                  <button
                    type="button"
                    onClick={() => setPinnedCode(null)}
                    className="text-indigo-300 hover:underline"
                  >
                    恢复自动跟随 ChatGPT
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {items.map((it) => {
                  const code = it.code || `#${it.slot}`;
                  const isActive = activeItems.some((a) => a.cueId === it.cueId);
                  const g = it.ratedGrade ? GRADE_META[it.ratedGrade] : null;
                  return (
                    <button
                      key={it.cueId}
                      type="button"
                      onClick={() => setPinnedCode((cur) => (cur === code ? null : code))}
                      className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11.5px] font-medium transition ${
                        isActive
                          ? 'border-indigo-400 bg-indigo-500/25 text-white shadow-[0_0_0_1px_rgba(129,140,248,0.4)]'
                          : g
                          ? g.cls
                          : 'border-white/10 bg-white/5 text-white/70 hover:bg-white/10'
                      }`}
                    >
                      <span>{code}</span>
                      {it.skipped ? <span>暂缓</span> : g && <span className="font-bold">{g.letter}</span>}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Active Multi-Question Wave Cards */}
            <section className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11.5px] font-semibold uppercase tracking-wider text-indigo-300/90">
                  {pinnedCode ? `正在查看 ${pinnedCode}` : `ChatGPT 当前提问（${activeItems.length} 题同步显示）`}
                </span>
              </div>

              {activeItems.map((item) => {
                const code = item.code || `#${item.slot}`;
                const g = item.ratedGrade ? GRADE_META[item.ratedGrade] : null;
                const isRevealed = !spoilerMask || Boolean(item.ratedGrade) || Boolean(revealedIds[item.cueId]);
                const hitSet = new Set(item.pointRecall?.independent || item.hitPoints || []);
                const hintSet = new Set(item.pointRecall?.hinted || []);
                const missSet = new Set(item.pointRecall?.missed || []);

                return (
                  <article
                    key={item.cueId}
                    className="rounded-2xl border border-white/12 bg-[#131725]/95 p-4 shadow-[0_10px_30px_rgba(0,0,0,0.35)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-lg bg-indigo-500/25 px-2 py-0.5 font-mono text-[11.5px] font-bold text-indigo-200">
                          {code}
                        </span>
                        <span className="text-[11.5px] font-medium text-white/60">
                          {item.subjectName || '未分类'}
                          {item.unit ? ` · ${item.unit}` : ''}
                        </span>
                      </div>
                      {g && (
                        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${g.cls}`}>
                          {g.letter} · {g.label}
                        </span>
                      )}
                    </div>

                    <h3 className="mt-2.5 text-[14.5px] font-semibold leading-snug text-white">
                      {item.prompt || '（无题干）'}
                    </h3>
                    {item.subtitle && (
                      <p className="mt-1 text-[12px] text-white/55">{item.subtitle}</p>
                    )}

                    {/* Reference Answer & Marking Points (Spoiler-Protected) */}
                    {(item.answer || (item.markingPoints && item.markingPoints.length > 0)) && (
                      <div className="mt-3 rounded-xl border border-white/8 bg-black/30 p-3">
                        <div className="mb-1.5 flex items-center justify-between text-[11px] text-white/50">
                          <span>参考答案与 Mark Scheme</span>
                          <button
                            type="button"
                            onClick={() =>
                              setRevealedIds((prev) => ({ ...prev, [item.cueId]: !prev[item.cueId] }))
                            }
                            className="text-indigo-300 hover:underline"
                          >
                            {isRevealed ? '隐藏答案' : '点击揭开'}
                          </button>
                        </div>
                        <div className={isRevealed ? 'space-y-2' : 'space-y-2 select-none blur-md opacity-45 transition'}>
                          {item.answer && (
                            <p className="text-[12.5px] leading-relaxed text-white/85 whitespace-pre-wrap">
                              {item.answer}
                            </p>
                          )}
                          {item.markingPoints && item.markingPoints.length > 0 && (
                            <ul className="space-y-1">
                              {item.markingPoints.map((mp, idx) => {
                                const num = idx + 1;
                                const isHit = hitSet.has(num);
                                const isHint = hintSet.has(num);
                                const isMiss = missSet.has(num);
                                return (
                                  <li
                                    key={num}
                                    className={`flex items-start gap-1.5 rounded-lg px-2 py-1 text-[12px] ${
                                      isHit
                                        ? 'bg-emerald-500/15 text-emerald-200'
                                        : isHint
                                        ? 'bg-amber-500/15 text-amber-200'
                                        : isMiss
                                        ? 'bg-rose-500/15 text-rose-200'
                                        : 'bg-white/5 text-white/75'
                                    }`}
                                  >
                                    <span className="shrink-0 font-mono text-[11px] opacity-80">
                                      {isHit ? '✓' : isHint ? '△' : isMiss ? '✗' : `M${num}`}
                                    </span>
                                    <span>{mp}</span>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Direct A/B/C/D Rating + Ask AI */}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-1.5">
                        {!item.ratedGrade && <button type="button" disabled={busy} className="rounded-lg border border-amber-400/30 px-2 py-1 text-[11px] text-amber-200" onClick={() => void handleSkip(item)}>{item.skipped ? '恢复' : '今日暂缓'}</button>}
                        {!item.skipped && [4, 3, 2, 1].map((gradeVal) => {
                          const gm = GRADE_META[gradeVal];
                          const selected = item.ratedGrade === gradeVal;
                          return (
                            <button
                              key={gradeVal}
                              type="button"
                              onClick={() => void handleDirectRate(item, gradeVal)}
                              className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                                selected
                                  ? gm.cls
                                  : 'border-white/10 bg-white/5 text-white/70 hover:bg-white/12'
                              }`}
                            >
                              {gm.letter} {gm.label}
                            </button>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleSendToChatGpt(
                            `请针对 ${code}（${item.prompt || ''}）再给我细讲一下底层原理和 1 个具体例子，先别跳下一题。`,
                            `已让 ChatGPT 细讲 ${code}`,
                          )
                        }
                        className="rounded-lg bg-white/8 px-2.5 py-1 text-[11px] font-medium text-white/80 hover:bg-white/15"
                      >
                        让 AI 细讲
                      </button>
                    </div>
                  </article>
                );
              })}
            </section>
          </>
        )}
      </main>

      {/* Bottom Sticky Action Dock */}
      {meta?.active && items.length > 0 && (
        <footer className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between gap-2 border-t border-white/10 bg-[#0d0f18]/92 px-3.5 py-2.5 backdrop-blur-2xl">
          <button
            type="button"
            onClick={handleContinueWave}
            className="flex-1 rounded-xl bg-indigo-500 py-2 text-[12.5px] font-semibold text-white transition hover:bg-indigo-400"
          >
            {unratedItems.length > 0 ? `继续剩余 (${unratedItems.length})` : '下一批 (10 题)'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleLaunchSplit({ nextBatch: true })}
            className="rounded-xl bg-white/10 px-3 py-2 text-[12px] font-medium text-white/85 hover:bg-white/15"
          >
            换一批
          </button>
          <button
            type="button"
            onClick={() => void handleFinishSession()}
            className="rounded-xl bg-white/8 px-3 py-2 text-[12px] font-medium text-white/70 hover:bg-rose-500/20 hover:text-rose-200"
          >
            打卡结束
          </button>
        </footer>
      )}
    </div>
  );
}
