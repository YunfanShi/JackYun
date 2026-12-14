'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '@/components/language-provider';

export interface FreeTimeBlock {
  id: string;
  start: string;
  end: string;
  durationMinutes: number;
  label: string;
  overridesClass?: boolean;
}

export interface ModalDaySession {
  sessionId: string;
  courseId: string;
  name: string;
  shortName: string;
  color: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  room: string;
  isSelfStudy: boolean;
  isActivity: boolean;
}

export interface CompletionTargetTask {
  id: string;
  title: string;
  courseName?: string;
  courseColor?: string;
  durationMinutes: number;
  actualMinutes?: number;
}

const START_HOUR = 7.5; // 07:30
const END_HOUR = 23.5; // 23:30
const TOTAL_MINUTES = (END_HOUR - START_HOUR) * 60; // 960 min
const PX_PER_HOUR = 46;
const TIMELINE_HEIGHT = (END_HOUR - START_HOUR) * PX_PER_HOUR;

function hhmmToMin(hhmm: string): number {
  const m = String(hhmm || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) return 8 * 60;
  return Number(m[1]) * 60 + Number(m[2]);
}

function minToHhmm(totalMin: number): string {
  const clamped = Math.min(23 * 60 + 55, Math.max(0, Math.round(totalMin)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function snapTo15(minVal: number): number {
  return Math.round(minVal / 15) * 15;
}

function minToTopPx(totalMin: number): number {
  return Math.max(0, Math.min(TIMELINE_HEIGHT, ((totalMin - START_HOUR * 60) / TOTAL_MINUTES) * TIMELINE_HEIGHT));
}

function pxToMin(yPx: number): number {
  const raw = START_HOUR * 60 + (yPx / TIMELINE_HEIGHT) * TOTAL_MINUTES;
  return Math.min(23 * 60 + 30, Math.max(7 * 60 + 30, snapTo15(raw)));
}

function overlapsAnyClass(startMin: number, endMin: number, sessions: ModalDaySession[]): ModalDaySession | null {
  for (const s of sessions) {
    if (s.isSelfStudy) continue;
    const cs = hhmmToMin(s.startTime);
    const ce = hhmmToMin(s.endTime);
    if (startMin < ce && endMin > cs) return s;
  }
  return null;
}

export function FreeTimeSchedulerModal({
  open,
  dateStr,
  weekdayText,
  daySessions,
  initialBlocks,
  source,
  hasWeekdayDefault,
  autoPopupEnabled,
  onToggleAutoPopup,
  onClose,
  onSave,
}: {
  open: boolean;
  dateStr: string;
  weekdayText: string;
  daySessions: ModalDaySession[];
  initialBlocks: FreeTimeBlock[];
  source: 'today' | 'weekday-default' | 'preset';
  hasWeekdayDefault: boolean;
  autoPopupEnabled: boolean;
  onToggleAutoPopup: (next: boolean) => void;
  onClose: () => void;
  onSave: (blocks: FreeTimeBlock[], saveAsWeekdayDefault: boolean) => Promise<void>;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [blocks, setBlocks] = useState<FreeTimeBlock[]>(initialBlocks);
  const [saveAsDefault, setSaveAsDefault] = useState<boolean>(!hasWeekdayDefault);
  const [saving, setSaving] = useState(false);
  const [dragState, setDragState] = useState<{ anchorMin: number; currentMin: number } | null>(null);
  const timelineRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setBlocks(initialBlocks);
      setSaveAsDefault(!hasWeekdayDefault);
      setDragState(null);
    }
  }, [open, initialBlocks, hasWeekdayDefault]);

  const totalMinutes = useMemo(
    () => blocks.reduce((sum, b) => sum + Math.max(0, hhmmToMin(b.end) - hhmmToMin(b.start)), 0),
    [blocks],
  );

  const quickPresets = useMemo(() => {
    const list: Array<{ id: string; start: string; end: string; label: string }> = [];
    for (const s of daySessions) {
      if (s.isSelfStudy) {
        list.push({
          id: `qp-self-${s.startTime.replace(':', '')}`,
          start: s.startTime,
          end: s.endTime,
          label: `${s.shortName || (isEn ? 'Evening Study 1' : '晚自习一')}`,
        });
      }
    }
    list.push(
      { id: 'qp-2035', start: '20:35', end: '21:00', label: isEn ? 'Post-20:30 Study' : '8:30后自习' },
      { id: 'qp-2100', start: '21:00', end: '21:45', label: isEn ? 'Evening Study 2' : '晚自习二' },
      { id: 'qp-2200', start: '22:00', end: '23:00', label: isEn ? 'Evening Study 3' : '晚自习三' },
    );
    return list;
  }, [daySessions, isEn]);

  if (!open) return null;

  const isPresetActive = (start: string, end: string) =>
    blocks.some((b) => b.start === start && b.end === end);

  const togglePreset = (p: { id: string; start: string; end: string; label: string }) => {
    if (isPresetActive(p.start, p.end)) {
      setBlocks((prev) => prev.filter((b) => !(b.start === p.start && b.end === p.end)));
    } else {
      const sMin = hhmmToMin(p.start);
      const eMin = hhmmToMin(p.end);
      const hitClass = overlapsAnyClass(sMin, eMin, daySessions);
      const nextBlock: FreeTimeBlock = {
        id: `fb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        start: p.start,
        end: p.end,
        durationMinutes: eMin - sMin,
        label: p.label,
        ...(hitClass ? { overridesClass: true } : {}),
      };
      setBlocks((prev) => [...prev, nextBlock].sort((a, b) => a.start.localeCompare(b.start)));
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input')) return;
    const rect = timelineRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const minVal = pxToMin(e.clientY - rect.top);
    setDragState({ anchorMin: minVal, currentMin: Math.min(23 * 60 + 30, minVal + 30) });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragState) return;
    const rect = timelineRef.current?.getBoundingClientRect();
    if (!rect) return;
    const minVal = pxToMin(e.clientY - rect.top);
    setDragState((prev) => (prev ? { ...prev, currentMin: minVal } : null));
  };

  const handlePointerUp = () => {
    if (!dragState) return;
    const startMin = Math.min(dragState.anchorMin, dragState.currentMin);
    const endMin = Math.max(dragState.anchorMin, dragState.currentMin);
    setDragState(null);
    if (endMin - startMin < 15) return;

    const hitClass = overlapsAnyClass(startMin, endMin, daySessions);
    const newBlock: FreeTimeBlock = {
      id: `fb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      start: minToHhmm(startMin),
      end: minToHhmm(endMin),
      durationMinutes: endMin - startMin,
      label: hitClass
        ? (isEn ? `Leave / Free (${hitClass.shortName})` : `请假/空档（原${hitClass.shortName}）`)
        : startMin >= 20 * 60 + 30
          ? (isEn ? 'Evening Study' : '晚间自习')
          : (isEn ? 'Free Study' : '自主空余'),
      ...(hitClass ? { overridesClass: true } : {}),
    };
    setBlocks((prev) => [...prev, newBlock].sort((a, b) => a.start.localeCompare(b.start)));
  };

  const handleConfirm = async () => {
    setSaving(true);
    try {
      await onSave(blocks, saveAsDefault);
    } finally {
      setSaving(false);
    }
  };

  const hourTicks = Array.from({ length: 16 }, (_v, i) => 8 + i); // 08:00..23:00
  const dragTop = dragState ? minToTopPx(Math.min(dragState.anchorMin, dragState.currentMin)) : 0;
  const dragBottom = dragState ? minToTopPx(Math.max(dragState.anchorMin, dragState.currentMin)) : 0;
  const dragStartStr = dragState ? minToHhmm(Math.min(dragState.anchorMin, dragState.currentMin)) : '';
  const dragEndStr = dragState ? minToHhmm(Math.max(dragState.anchorMin, dragState.currentMin)) : '';
  const dragDur = dragState ? Math.abs(dragState.currentMin - dragState.anchorMin) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-5">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-[var(--card-border)] bg-[var(--card)] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--card-border)] bg-[var(--background)] px-5 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-emerald-500/15 text-emerald-500">
                <span className="material-icons-round text-lg">event_available</span>
              </span>
              <h2 className="text-base font-semibold text-[var(--foreground)]">
                {isEn ? 'Visual Timetable · Pick Free Study Blocks' : '可视化课表 · 圈选今日空余时间'}
              </h2>
              <span className="rounded-full border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground)]">
                {dateStr} {weekdayText}
              </span>
              {source === 'weekday-default' && (
                <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-sky-500">
                  {isEn ? `Loaded ${weekdayText} default` : `已加载${weekdayText}默认配置`}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              {isEn
                ? <><strong>Click and drag down</strong> on the timeline to select free study blocks, or drag over a class card to override it.</>
                : <>在左侧课表时间轴上<strong>按住鼠标往下拖动</strong>即可圈选空余自习块；如某节课请假，可直接拖在课程卡片上覆盖。</>}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isEn ? 'Close free time picker' : '关闭空余时间选择'}
            className="grid h-8 w-8 place-items-center rounded-xl text-[var(--muted-foreground)] hover:bg-[var(--card)] hover:text-[var(--foreground)]"
          >
            ×
          </button>
        </div>

        {/* Body: Left Visual Timetable + Right Controls */}
        <div className="grid min-h-0 flex-1 overflow-hidden lg:grid-cols-12">
          {/* Left Drag-Selectable Timetable Canvas */}
          <div className="min-h-0 overflow-y-auto border-b border-[var(--card-border)] bg-[var(--background)] p-4 lg:col-span-7 lg:border-b-0 lg:border-r">
            <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
              <span>{isEn ? '07:30 – 23:30 Timeline (15m snap · drag over class to override)' : '07:30 – 23:30 时间轴（15 分钟对齐 · 支持直接拖拽覆盖请假课）'}</span>
              <span className="font-mono text-emerald-500">{isEn ? 'Drag to add block' : '拖拽添加自由块'}</span>
            </div>

            <div className="relative flex select-none rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-2">
              {/* Hour Labels Column */}
              <div className="relative w-12 shrink-0" style={{ height: TIMELINE_HEIGHT }}>
                {hourTicks.map((hr) => (
                  <div
                    key={hr}
                    className="absolute right-2 -translate-y-1/2 font-mono text-[10px] text-[var(--muted-foreground)]"
                    style={{ top: minToTopPx(hr * 60) }}
                  >
                    {String(hr).padStart(2, '0')}:00
                  </div>
                ))}
              </div>

              {/* Interactive Timeline Track */}
              <div
                ref={timelineRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                className="relative flex-1 cursor-crosshair touch-none rounded-xl bg-[var(--background)]"
                style={{ height: TIMELINE_HEIGHT }}
              >
                {/* Hour & Half-hour Gridlines */}
                {hourTicks.map((hr) => (
                  <React.Fragment key={hr}>
                    <div
                      className="pointer-events-none absolute inset-x-0 border-t border-[var(--card-border)]/80"
                      style={{ top: minToTopPx(hr * 60) }}
                    />
                    <div
                      className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[var(--card-border)]/40"
                      style={{ top: minToTopPx(hr * 60 + 30) }}
                    />
                  </React.Fragment>
                ))}

                {/* Background Layer: Real School Timetable Courses (pointer-events-none so user can drag over them if on leave) */}
                {daySessions.map((sess) => {
                  const sMin = hhmmToMin(sess.startTime);
                  const eMin = hhmmToMin(sess.endTime);
                  const top = minToTopPx(sMin);
                  const height = Math.max(22, minToTopPx(eMin) - top);
                  return (
                    <div
                      key={sess.sessionId}
                      className="pointer-events-none absolute inset-x-1.5 overflow-hidden rounded-lg border px-2.5 py-1 text-[11px] backdrop-blur-[1px]"
                      style={{
                        top,
                        height,
                        borderColor: `${sess.color || '#6366f1'}40`,
                        backgroundColor: sess.isSelfStudy ? 'rgba(16,185,129,0.08)' : `${sess.color || '#6366f1'}16`,
                        borderLeftWidth: 3,
                        borderLeftColor: sess.isSelfStudy ? '#10b981' : sess.color || '#6366f1',
                      }}
                    >
                      <div className="flex items-center justify-between gap-1 font-semibold text-[var(--foreground)]/85">
                        <span className="truncate">{sess.shortName}</span>
                        <span className="shrink-0 font-mono text-[10px] text-[var(--muted-foreground)]">
                          {sess.startTime}–{sess.endTime}
                        </span>
                      </div>
                      {height >= 34 && sess.room && (
                        <div className="truncate text-[10px] text-[var(--muted-foreground)]">{sess.room}</div>
                      )}
                    </div>
                  );
                })}

                {/* Foreground Layer: User's Drawn Free-Time Blocks */}
                {blocks.map((block) => {
                  const sMin = hhmmToMin(block.start);
                  const eMin = hhmmToMin(block.end);
                  const top = minToTopPx(sMin);
                  const height = Math.max(26, minToTopPx(eMin) - top);
                  return (
                    <div
                      key={block.id}
                      className={`absolute inset-x-1.5 z-10 flex items-start justify-between gap-1.5 overflow-hidden rounded-xl border px-2.5 py-1 text-[11px] shadow-sm transition-all ${
                        block.overridesClass
                          ? 'border-amber-500/70 bg-gradient-to-r from-amber-500/25 via-emerald-500/20 to-teal-500/20 text-[var(--foreground)]'
                          : 'border-emerald-500/70 bg-gradient-to-r from-emerald-500/25 to-teal-500/20 text-[var(--foreground)]'
                      }`}
                      style={{ top, height }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                          <span className="truncate">{block.label}</span>
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.2 font-mono text-[10px] text-emerald-600 dark:text-emerald-300">
                            {block.start}–{block.end} · {block.durationMinutes}m
                          </span>
                          {block.overridesClass && (
                            <span className="rounded bg-amber-500/25 px-1.5 text-[9px] font-semibold text-amber-600 dark:text-amber-300">
                              {isEn ? 'Override' : '请假覆盖'}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={isEn ? `Remove block ${block.start}-${block.end}` : `删除空余时段 ${block.start}-${block.end}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setBlocks((prev) => prev.filter((b) => b.id !== block.id));
                        }}
                        className="shrink-0 rounded-md px-1 text-xs font-bold text-[var(--muted-foreground)] hover:bg-rose-500/20 hover:text-rose-500"
                      >
                        ×
                      </button>
                    </div>
                  );
                })}

                {/* Active Drag Selection Preview */}
                {dragState && dragDur >= 15 && (
                  <div
                    className="pointer-events-none absolute inset-x-1.5 z-20 rounded-xl border-2 border-dashed border-emerald-400 bg-emerald-500/25 px-2.5 py-1 shadow-md"
                    style={{ top: dragTop, height: Math.max(20, dragBottom - dragTop) }}
                  >
                    <span className="rounded-md bg-emerald-600 px-2 py-0.5 font-mono text-[11px] font-semibold text-white shadow">
                      {dragStartStr} – {dragEndStr} · {dragDur}m
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right Panel: Quick Evening Self-Study Toggles, Selected List & Save */}
          <div className="flex min-h-0 flex-col justify-between overflow-y-auto p-4 lg:col-span-5">
            <div className="space-y-4">
              {/* Total Summary Card */}
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    {isEn ? 'Selected Free Time Today' : '已选今日空余总时长'}
                  </span>
                  <span className="font-mono text-2xl font-bold text-[var(--foreground)]">
                    {totalMinutes} <span className="text-xs font-normal text-[var(--muted-foreground)]">{isEn ? 'min' : '分钟'}</span>
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--muted-foreground)]">
                  <span>{isEn ? `~${(totalMinutes / 60).toFixed(1)}h · ${blocks.length} block(s)` : `约 ${(totalMinutes / 60).toFixed(1)} 小时 · ${blocks.length} 个学习块`}</span>
                  <span>
                    {isEn ? 'Recommended load (70–80%): ' : '建议排任务（70–80%）：'}<strong>{Math.round(totalMinutes * 0.7)}–{Math.round(totalMinutes * 0.8)}m</strong>
                  </span>
                </div>
              </div>

              {/* Quick Evening Self-Study Chips (including 21:00-21:45 & 22:00-23:00!) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--foreground)]">{isEn ? 'Evening & Preset Blocks' : '晚自习与常用时段（一键开关）'}</span>
                  {blocks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setBlocks([])}
                      className="text-[11px] text-rose-500 hover:underline"
                    >
                      {isEn ? 'Clear All' : '清空重选'}
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {quickPresets.map((p) => {
                    const active = isPresetActive(p.start, p.end);
                    const mins = hhmmToMin(p.end) - hhmmToMin(p.start);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => togglePreset(p)}
                        className={`flex flex-col rounded-xl border px-3 py-2 text-left text-xs transition-all ${
                          active
                            ? 'border-emerald-500 bg-emerald-500/15 text-[var(--foreground)] ring-1 ring-emerald-500/30'
                            : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:border-[var(--foreground)]/30'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 font-semibold">
                          <span className="truncate">{p.label}</span>
                          <span className="text-[10px]">{active ? '✓' : '+'}</span>
                        </div>
                        <span className="mt-0.5 font-mono text-[10px] opacity-80">
                          {p.start}–{p.end} · {mins}m
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Selected Free Blocks Editable List */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[var(--foreground)]">
                  {isEn ? 'Selected Blocks (Editable Labels)' : '已圈选时段清单（可改备注）'}
                </div>
                {blocks.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--card-border)] p-4 text-center text-xs text-[var(--muted-foreground)]">
                    {isEn ? 'No blocks selected yet. Drag on the timeline or toggle presets above.' : '尚未选择空余时段。可在左侧时间轴按住往下拖动，或点击上方晚自习预设一键勾选。'}
                  </div>
                ) : (
                  <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                    {blocks.map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1.5 text-xs"
                      >
                        <span className="shrink-0 font-mono text-[11px] font-semibold text-emerald-500">
                          {b.start}–{b.end}
                        </span>
                        <input
                          value={b.label}
                          onChange={(e) =>
                            setBlocks((prev) =>
                              prev.map((x) => (x.id === b.id ? { ...x, label: e.target.value } : x)),
                            )
                          }
                          className="min-w-0 flex-1 bg-transparent text-xs text-[var(--foreground)] outline-none"
                        />
                        <span className="shrink-0 text-[10px] text-[var(--muted-foreground)]">{b.durationMinutes}m</span>
                        <button
                          type="button"
                          onClick={() => setBlocks((prev) => prev.filter((x) => x.id !== b.id))}
                          className="text-xs text-[var(--muted-foreground)] hover:text-rose-500"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Footer Checkboxes & Confirm Buttons */}
            <div className="mt-4 space-y-3 border-t border-[var(--card-border)] pt-3">
              <div className="space-y-1.5 text-xs">
                <label className="flex cursor-pointer items-center gap-2 text-[var(--foreground)]">
                  <input
                    type="checkbox"
                    checked={saveAsDefault}
                    onChange={(e) => setSaveAsDefault(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-emerald-500"
                  />
                  <span>{isEn ? `Save as weekly ${weekdayText} default` : `同时保存为每周${weekdayText}的默认空余时间（下次自动预选）`}</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-[var(--muted-foreground)]">
                  <input
                    type="checkbox"
                    checked={autoPopupEnabled}
                    onChange={(e) => onToggleAutoPopup(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-emerald-500"
                  />
                  <span>{isEn ? 'Auto-prompt to confirm free time on a new day' : '新一天开始计划前自动弹出课表确认空余时间'}</span>
                </label>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl border border-[var(--card-border)] px-3.5 py-2 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  {isEn ? 'Later' : '稍后调整'}
                </button>
                <button
                  type="button"
                  disabled={saving || blocks.length === 0}
                  onClick={() => void handleConfirm()}
                  className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 shadow-sm hover:opacity-95 disabled:opacity-40"
                >
                  {saving ? (isEn ? 'Saving…' : '保存中…') : (isEn ? `Confirm Free Time (${totalMinutes}m)` : `确认今日空余时间 (${totalMinutes}m)`)}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CompletionLogModal({
  task,
  onCancel,
  onSkipAndComplete,
  onConfirm,
}: {
  task: CompletionTargetTask | null;
  onCancel: () => void;
  onSkipAndComplete: () => Promise<void>;
  onConfirm: (data: { actualMinutes: number; efficiencyRating: 'faster' | 'on_time' | 'overtime'; completionNote: string }) => Promise<void>;
}) {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const [minutes, setMinutes] = useState<string>('30');
  const [rating, setRating] = useState<'faster' | 'on_time' | 'overtime'>('on_time');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (task) {
      const initial = task.actualMinutes && task.actualMinutes > 0 ? task.actualMinutes : task.durationMinutes;
      setMinutes(String(initial));
      setRating('on_time');
      setNote('');
    }
  }, [task]);

  if (!task) return null;

  const numMin = Math.max(1, Math.min(480, Math.round(Number(minutes) || task.durationMinutes)));
  const diff = numMin - task.durationMinutes;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await onConfirm({
        actualMinutes: numMin,
        efficiencyRating: rating,
        completionNote: note.trim(),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md space-y-4 rounded-3xl border border-[var(--card-border)] bg-[var(--card)] p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-500">
              <span>{isEn ? '✓ Task Completion Log' : '✓ 任务完成打卡'}</span>
            </div>
            <h3 className="mt-2 text-sm font-semibold text-[var(--foreground)]">{task.title}</h3>
            <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
              {task.courseName ? `${task.courseName} · ` : ''}
              {isEn ? `Planned ${task.durationMinutes} min · Logging actual time improves future estimates` : `原计划预计 ${task.durationMinutes} 分钟 · 记录真实耗时有助于系统后续精准估算`}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-base text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            ×
          </button>
        </div>

        {/* Actual Minutes Input + Delta Quick Chips */}
        <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--background)] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <label htmlFor="actual-min-input" className="text-xs font-semibold text-[var(--foreground)]">
              {isEn ? 'Actual Time Spent (min)' : '本次实际用时（分钟）'}
            </label>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                diff < 0
                  ? 'bg-emerald-500/15 text-emerald-500'
                  : diff > 0
                    ? 'bg-amber-500/15 text-amber-500'
                    : 'bg-sky-500/15 text-sky-500'
              }`}
            >
              {diff < 0 ? (isEn ? `${Math.abs(diff)}m faster` : `提前 ${Math.abs(diff)}m`) : diff > 0 ? (isEn ? `+${diff}m over` : `多花 ${diff}m`) : (isEn ? 'Right on time' : '刚好准时')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              id="actual-min-input"
              type="number"
              min={1}
              max={480}
              autoFocus
              value={minutes}
              onChange={(e) => {
                setMinutes(e.target.value);
                const v = Number(e.target.value);
                if (v > 0) {
                  if (v < task.durationMinutes - 3) setRating('faster');
                  else if (v > task.durationMinutes + 5) setRating('overtime');
                  else setRating('on_time');
                }
              }}
              className="w-24 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-center font-mono text-lg font-bold text-[var(--foreground)] outline-none focus:border-emerald-500"
            />
            <div className="flex flex-wrap gap-1">
              {[-10, -5, 5, 10, 15].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  onClick={() => setMinutes(String(Math.max(1, numMin + delta)))}
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-[11px] font-medium hover:border-[var(--foreground)]/30"
                >
                  {delta > 0 ? `+${delta}m` : `${delta}m`}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Efficiency Rating */}
        <div className="grid grid-cols-3 gap-1.5 text-xs">
          {(
            [
              { id: 'faster', label: isEn ? '⚡ Faster' : '⚡ 轻松提前' },
              { id: 'on_time', label: isEn ? '🎯 On Time' : '🎯 刚好准时' },
              { id: 'overtime', label: isEn ? '🔥 Overtime' : '🔥 偏难超时' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setRating(item.id)}
              className={`rounded-xl border py-2 font-medium transition-colors ${
                rating === item.id
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Optional Note */}
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={isEn ? 'Optional note (e.g. Q7 integration took 10m)…' : '可选：一句话记录卡壳点或收获（如：第7题积分卡壳10m）…'}
          className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] outline-none focus:border-emerald-500"
        />

        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void onSkipAndComplete()}
            className="text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            {isEn ? 'Skip log & complete' : '跳过记录直接完成'}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border border-[var(--card-border)] px-3 py-2 text-xs text-[var(--muted-foreground)]"
            >
              {isEn ? 'Cancel' : '取消'}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:opacity-95 disabled:opacity-40"
            >
              {submitting ? (isEn ? 'Saving…' : '保存中…') : (isEn ? 'Confirm & Log' : '确认完成并记录')}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
