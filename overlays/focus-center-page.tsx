'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import DesktopDataTransfer from '@/components/desktop-data-transfer';
import DesktopFocusDialStudio from '@/components/focus/desktop-focus-dial-studio';
import { useLanguage } from '@/components/language-provider';
import { summonDesktopIsland } from '@/lib/desktop-live-activities';
import { jyProgress } from '@/components/ui/desktop-global-feedback';

interface BlocklistPackSummary {
  id: string;
  name: string;
  nameEn: string;
  source: string;
  description: string;
  descriptionEn: string;
  category: string;
  totalCount: number;
  urlCount: number;
  appCount: number;
  installedCount: number;
  enabledCount: number;
  active: boolean;
}

interface GithubRemotePreset {
  id: string;
  label: string;
  url: string;
  category: string;
}

interface TimetableEntry {
  id: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  subject: string;
  room: string;
  teacher: string;
  color: string;
  category: string;
  focusPolicy: 'auto' | 'exempt';
  notes: string;
}

interface LiveTimetable {
  dayOfWeek: number;
  dateYmd?: string;
  currentTime: string;
  current: (TimetableEntry & { remainingSec: number; remainingMin: number; progress: number }) | null;
  next: (TimetableEntry & { untilSec: number; untilMin: number }) | null;
  todayTotal: number;
  completedCount: number;
}

interface PrimaryTimetableMeta {
  source: 'auto' | 'seiue-week' | 'manual' | 'schedule' | 'import' | 'preset';
  accountId?: string;
  baselineWeek?: string;
  label: string;
  locked: boolean;
  lockedAt?: string;
}

interface FocusRule {
  id: string;
  ruleType: 'app_block' | 'url_block' | 'url_allow' | 'title_block';
  pattern: string;
  matchMode: 'exact' | 'contains' | 'domain' | 'prefix' | 'regex';
  action: string;
  label: string;
  category: string;
  enabled: boolean;
}

interface FocusSettings {
  setupCompleted: boolean;
  autoScheduleEnabled: boolean;
  autoKeepAwake: boolean;
  strictMode: boolean;
  showFloatingIslandOnFocus: boolean;
  popupGuardOnBlock: boolean;
  appBlockAction: 'hide' | 'quit';
  urlBlockAction: 'redirect' | 'close_tab';
  exemptSubjects: string[];
}

interface FocusStatus {
  active: boolean;
  source: 'manual' | 'schedule' | 'idle';
  label: string;
  strict: boolean;
  remainingSec: number | null;
  powerActive: boolean;
  lastFrontApp?: string;
  appMonitorConnected?: boolean;
  browserBridgeConnected?: boolean;
  todayStats: { appBlocks: number; urlBlocks: number; totalBlocks: number };
  settings: FocusSettings;
}

interface FocusLog {
  id: number;
  eventType: string;
  target: string;
  detail: string;
  actionTaken: string;
  createdAt: string;
}

const DAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const DAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

function fmtCountdown(sec: number | null | undefined) {
  if (sec === null || sec === undefined) return '--:--';
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export default function FocusCenterPage() {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const dayNames = isEn ? DAYS_EN : DAYS_ZH;

  const [tab, setTab] = useState<'timetable' | 'rules' | 'settings' | 'logs'>('timetable');
  const [selectedDay, setSelectedDay] = useState<number>(() => new Date().getDay());
  const [entries, setEntries] = useState<TimetableEntry[]>([]);
  const [live, setLive] = useState<LiveTimetable | null>(null);
  const [primaryTimetable, setPrimaryTimetable] = useState<PrimaryTimetableMeta | null>(null);
  const [cachedWeeks, setCachedWeeks] = useState<string[]>([]);
  const [primaryAccountId, setPrimaryAccountId] = useState<string>('');
  const [primaryChoice, setPrimaryChoice] = useState<string>('auto');
  const [primaryChoiceDirty, setPrimaryChoiceDirty] = useState(false);
  const [status, setStatus] = useState<FocusStatus | null>(null);
  const [rules, setRules] = useState<FocusRule[]>([]);
  const [logs, setLogs] = useState<FocusLog[]>([]);
  const [notice, setNotice] = useState<string>('');
  const [busy, setBusy] = useState(false);

  // Add timetable form
  const [newStart, setNewStart] = useState('08:10');
  const [newEnd, setNewEnd] = useState('08:50');
  const [newSubject, setNewSubject] = useState('');
  const [newRoom, setNewRoom] = useState('');
  const [newPolicy, setNewPolicy] = useState<'auto' | 'exempt'>('auto');

  // Import modal state
  const [importOpen, setImportOpen] = useState(false);
  const [importFormat, setImportFormat] = useState<'classisland' | 'schedule' | 'json'>('classisland');
  const [importText, setImportText] = useState('');
  const [swapEntryId, setSwapEntryId] = useState<string | null>(null);
  const [swapSubject, setSwapSubject] = useState('');

  // Add rule form
  const [ruleType, setRuleType] = useState<FocusRule['ruleType']>('url_block');
  const [rulePattern, setRulePattern] = useState('');
  const [ruleMode, setRuleMode] = useState<FocusRule['matchMode']>('domain');
  const [ruleLabel, setRuleLabel] = useState('');

  // Simulator
  const [simUrl, setSimUrl] = useState('https://www.youtube.com/shorts/demo');
  const [simApp, setSimApp] = useState('Steam');
  const [simResult, setSimResult] = useState<string>('');

  // GitHub / VPN entertainment blocklist packs & remote importer
  const [packs, setPacks] = useState<BlocklistPackSummary[]>([]);
  const [remotePresets, setRemotePresets] = useState<GithubRemotePreset[]>([]);
  const [packBusyId, setPackBusyId] = useState<string>('');
  const [ghOpen, setGhOpen] = useState(false);
  const [ghUrl, setGhUrl] = useState('');
  const [ghText, setGhText] = useState('');
  const [ghCategory, setGhCategory] = useState('entertainment');
  const [ghImporting, setGhImporting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [ttRes, focusRes, packsRes] = await Promise.all([
        fetch('/__desktop/v1/timetable', { cache: 'no-store' }),
        fetch('/__desktop/v1/focus', { cache: 'no-store' }),
        fetch('/__desktop/v1/focus', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'list-blocklist-packs' }),
        }),
      ]);
      if (ttRes.ok) {
        const j = await ttRes.json();
        if (Array.isArray(j?.result?.entries)) setEntries(j.result.entries);
        if (j?.result?.live) setLive(j.result.live);
        if (j?.result?.primaryTimetable) {
          const pt = j.result.primaryTimetable as PrimaryTimetableMeta;
          setPrimaryTimetable(pt);
          setPrimaryChoiceDirty((dirty) => {
            if (!dirty) {
              if (pt.source === 'seiue-week' && pt.baselineWeek) setPrimaryChoice(`seiue-week:${pt.baselineWeek}`);
              else if (pt.locked) setPrimaryChoice('manual');
              else setPrimaryChoice('auto');
            }
            return dirty;
          });
        }
        if (Array.isArray(j?.result?.cachedWeeks)) setCachedWeeks(j.result.cachedWeeks);
        if (typeof j?.result?.primaryAccountId === 'string') setPrimaryAccountId(j.result.primaryAccountId);
      }
      if (focusRes.ok) {
        const j = await focusRes.json();
        if (j?.result?.status) setStatus(j.result.status);
        if (Array.isArray(j?.result?.rules)) setRules(j.result.rules);
        if (Array.isArray(j?.result?.logs)) setLogs(j.result.logs);
      }
      if (packsRes.ok) {
        const j = await packsRes.json();
        if (Array.isArray(j?.result?.packs)) setPacks(j.result.packs);
        if (Array.isArray(j?.result?.remotePresets)) setRemotePresets(j.result.remotePresets);
      }
    } catch {
      // Quiet
    }
  }, []);

  async function toggleBlocklistPack(pack: BlocklistPackSummary) {
    const nextEnable = !pack.active;
    setPackBusyId(pack.id);
    const progId = jyProgress.start({
      title: nextEnable
        ? (isEn ? `Enabling ${pack.nameEn}` : `正在启用「${pack.name}」规则包`)
        : (isEn ? `Removing ${pack.nameEn}` : `正在移除「${pack.name}」规则包`),
      detail: `${pack.totalCount} ${isEn ? 'rules' : '条规则'}`,
      percent: 45,
    });
    try {
      const res = await fetch('/__desktop/v1/focus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'apply-blocklist-pack', packId: pack.id, enable: nextEnable }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || '操作失败');
      if (Array.isArray(j?.result?.rules)) setRules(j.result.rules);
      if (Array.isArray(j?.result?.packs)) setPacks(j.result.packs);
      jyProgress.done(progId, {
        title: nextEnable
          ? (isEn ? `Enabled ${pack.nameEn}` : `已启用「${pack.name}」`)
          : (isEn ? `Removed ${pack.nameEn}` : `已卸载「${pack.name}」`),
        detail: `${j?.result?.applied || pack.totalCount} ${isEn ? 'rules updated' : '条规则已更新'}`,
      });
    } catch (err) {
      jyProgress.fail(progId, {
        title: isEn ? 'Pack update failed' : '规则包更新失败',
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPackBusyId('');
    }
  }

  async function runGithubImport(opts?: { url?: string; text?: string; category?: string; labelPrefix?: string }) {
    const targetUrl = (opts?.url ?? ghUrl).trim();
    const targetText = (opts?.text ?? ghText).trim();
    if (!targetUrl && !targetText) return;
    setGhImporting(true);
    const progId = jyProgress.start({
      title: isEn ? 'Importing GitHub Blocklist' : '正在拉取并解析 GitHub / VPN 规则清单',
      detail: targetUrl || (isEn ? 'Parsing pasted rules…' : '正在解析粘贴的规则文本…'),
      percent: 30,
    });
    try {
      const res = await fetch('/__desktop/v1/focus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import-github-blocklist',
          url: targetUrl,
          text: targetText,
          category: opts?.category || ghCategory,
          labelPrefix: opts?.labelPrefix || undefined,
          maxRules: 200,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j?.error || '导入失败');
      if (Array.isArray(j?.result?.rules)) setRules(j.result.rules);
      if (Array.isArray(j?.result?.packs)) setPacks(j.result.packs);
      setGhUrl('');
      setGhText('');
      const imported = Number(j?.result?.imported || 0);
      const skipped = Number(j?.result?.skippedProtected || 0);
      jyProgress.done(progId, {
        title: isEn ? `Imported ${imported} domain rules` : `成功导入 ${imported} 条域名屏蔽规则`,
        detail: skipped > 0
          ? (isEn ? `Auto-protected ${skipped} study/system domains` : `已自动保护 ${skipped} 个学习/系统白名单域名`)
          : (isEn ? 'Active immediately in Focus Guard' : '已实时生效于专注管控'),
      });
    } catch (err) {
      jyProgress.fail(progId, {
        title: isEn ? 'GitHub import failed' : 'GitHub 规则导入失败',
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setGhImporting(false);
    }
  }

  useEffect(() => {
    void loadAll();
    const onVisible = () => {
      if (!document.hidden) void loadAll();
    };
    const timer = setInterval(() => {
      if (!document.hidden) void loadAll();
    }, 5000);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadAll]);

  const dayEntries = useMemo(
    () => entries.filter((e) => e.dayOfWeek === selectedDay).sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [entries, selectedDay],
  );

  async function postJson(endpoint: string, body: Record<string, unknown>, okMsg?: string) {
    setBusy(true);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice(j?.error || (isEn ? 'Action failed' : '操作失败'));
        return null;
      }
      if (okMsg) setNotice(okMsg);
      await loadAll();
      return j.result;
    } finally {
      setBusy(false);
    }
  }

  async function openNativeFloat(preset: 'timetable' | 'focus-guard' | 'pomodoro' | 'guide') {
    await postJson(
      '/__desktop/v1/windows',
      { action: 'open', preset },
      isEn ? 'Opened independent OS floating window.' : '已弹出独立系统级置顶悬浮窗。',
    );
  }

  async function completeFirstTimeSetup() {
    await postJson(
      '/__desktop/v1/focus',
      {
        action: 'update-settings',
        settings: {
          setupCompleted: true,
          autoScheduleEnabled: true,
          autoKeepAwake: true,
          showFloatingIslandOnFocus: true,
          popupGuardOnBlock: true,
        },
      },
      isEn ? 'Schedule-linked Focus Shield enabled!' : '已启用课表联动自动管控与防休眠！',
    );
    await openNativeFloat('timetable');
  }

  async function addTimetableItem(e: React.FormEvent) {
    e.preventDefault();
    if (!newSubject.trim()) return;
    await postJson(
      '/__desktop/v1/timetable',
      {
        action: 'upsert',
        entry: {
          dayOfWeek: selectedDay,
          startTime: newStart,
          endTime: newEnd,
          subject: newSubject.trim(),
          room: newRoom.trim(),
          focusPolicy: newPolicy,
        },
      },
      isEn ? 'Class period saved.' : '课程已保存并同步至 SQLite 与悬浮课表岛。',
    );
    setNewSubject('');
    setNewRoom('');
  }

  async function toggleEntryPolicy(entry: TimetableEntry) {
    await postJson('/__desktop/v1/timetable', {
      action: 'upsert',
      entry: { ...entry, focusPolicy: entry.focusPolicy === 'exempt' ? 'auto' : 'exempt' },
    });
  }

  async function deleteEntry(id: string) {
    await postJson('/__desktop/v1/timetable', { action: 'delete', id });
  }

  async function applyPrimaryTimetable() {
    const body: Record<string, unknown> = { action: 'set-primary-timetable' };
    if (primaryChoice === 'auto') {
      body.source = 'auto';
    } else if (primaryChoice.startsWith('seiue-week:')) {
      body.source = 'seiue-week';
      body.week = primaryChoice.slice('seiue-week:'.length);
      if (primaryAccountId) body.accountId = primaryAccountId;
    } else {
      body.source = 'manual';
    }
    const res = await postJson(
      '/__desktop/v1/timetable',
      body,
      isEn
        ? 'Primary timetable updated and change badges recalculated.'
        : '已更新主要课表，并重新校验本周调课/换老师标记。',
    );
    if (res) setPrimaryChoiceDirty(false);
  }

  async function handleImportSubmit(e: React.FormEvent) {
    e.preventDefault();
    const res = await postJson(
      '/__desktop/v1/timetable',
      { action: 'import', format: importFormat, data: importText },
      isEn ? 'Timetable imported successfully.' : '课表数据已成功导入并互通！',
    );
    if (res) {
      setImportOpen(false);
      setImportText('');
    }
  }

  async function addRule(e: React.FormEvent) {
    e.preventDefault();
    if (!rulePattern.trim()) return;
    await postJson(
      '/__desktop/v1/focus',
      {
        action: 'upsert-rule',
        rule: {
          ruleType,
          pattern: rulePattern.trim(),
          matchMode: ruleMode,
          label: ruleLabel.trim() || rulePattern.trim(),
          enabled: true,
        },
      },
      isEn ? 'Focus rule added.' : '管控规则已添加并实时生效。',
    );
    setRulePattern('');
    setRuleLabel('');
  }

  async function toggleRule(rule: FocusRule) {
    await postJson('/__desktop/v1/focus', {
      action: 'upsert-rule',
      rule: { ...rule, enabled: !rule.enabled },
    });
  }

  async function runRuleTest() {
    const res = await postJson('/__desktop/v1/focus', {
      action: 'test-match',
      url: simUrl,
      appName: simApp,
    });
    if (res) {
      const urlMsg = res.urlMatch
        ? (isEn ? `URL Blocked: "${res.urlMatch.label}" (${res.urlMatch.pattern})` : `URL 拦截命中：「${res.urlMatch.label}」(${res.urlMatch.pattern})`)
        : (isEn ? 'URL Allowed (no block rule matched)' : 'URL 放行（未命中或已加入学习白名单）');
      const appMsg = res.appMatch
        ? (isEn ? `App Blocked: "${res.appMatch.label}" (${res.appMatch.pattern})` : `软件拦截命中：「${res.appMatch.label}」(${res.appMatch.pattern})`)
        : (isEn ? 'App Allowed' : '软件放行');
      setSimResult(`${appMsg}  |  ${urlMsg}`);
    }
  }

  async function updateSetting(patch: Partial<FocusSettings>) {
    await postJson('/__desktop/v1/focus', { action: 'update-settings', settings: patch });
  }

  const settings = status?.settings;

  return (
    <div className="page-enter mx-auto max-w-[1440px] space-y-6 pb-12">
      {/* Header */}
      <section className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--card-border)] pb-6">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--card-border)] bg-[var(--card)] px-3 py-1 text-[11px] font-medium text-[var(--muted-foreground)]">
            <span className={`h-2 w-2 rounded-full ${status?.active ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-400'}`} />
            <span>{isEn ? 'TIMETABLE & SYSTEM FOCUS ENGINE · SQLITE' : '课表联动与系统专注管控引擎 · SQLite 互通'}</span>
          </div>
          <h1 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-[var(--foreground)]">
            {isEn ? 'Timetable & Focus Shield' : '课表与专注管控中心'}
          </h1>
          <p className="mt-1.5 max-w-2xl text-xs leading-6 text-[var(--muted-foreground)]">
            {isEn
              ? 'Native always-on-top floating timetable island, schedule-linked app & URL rules, automatic anti-sleep, and ClassIsland / ICS interoperability.'
              : '独立系统级置顶悬浮课表岛、上课自动联动软件与 URL 级网站管控、防休眠协同，并支持 ClassIsland JSON 与标准 .ics 数据互通。'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void openNativeFloat('timetable')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--foreground)] px-4 py-2.5 text-xs font-semibold text-[var(--background)] transition-opacity hover:opacity-90"
          >
            <span className="material-icons-round text-base">picture_in_picture_alt</span>
            <span>{isEn ? 'Dynamic Island' : '课表灵动岛'}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void openNativeFloat('focus-guard')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-2.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/25"
          >
            <span className="material-icons-round text-base">shield</span>
            <span>{isEn ? 'Float Focus Guard' : '弹出专注守护窗'}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void postJson('/__desktop/v1/focus', { action: 'toggle-power' })}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium transition-colors ${
              status?.powerActive
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                : 'border-[var(--card-border)] bg-[var(--card)] text-[var(--foreground)]'
            }`}
          >
            <span className="material-icons-round text-base">bolt</span>
            <span>{status?.powerActive ? (isEn ? 'Keep-Awake ON' : '防休眠运行中') : (isEn ? 'Keep-Awake' : '开启防休眠')}</span>
          </button>
        </div>
      </section>

      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-4 py-2.5 text-xs text-[var(--foreground)]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
            ×
          </button>
        </div>
      )}

      {/* First-Time Setup Wizard */}
      {settings && !settings.setupCompleted && (
        <section className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-emerald-500">
                {isEn ? 'FIRST-TIME SETUP · 1-CLICK ACTIVATION' : '首次使用快速配置 · 一键启用课表联动专注'}
              </div>
              <h2 className="mt-1 text-base font-semibold text-[var(--foreground)]">
                {isEn
                  ? 'Link your weekly timetable to automatic Focus Shield & Floating Island'
                  : '已预置完整周课表（周一至周五 + 周日晚自习）与学习白名单，是否立即启用上课自动管控？'}
              </h2>
              <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                {isEn
                  ? 'CS, PE, Art, Class Meeting, and Wed 16:10 Self-Study are pre-marked as exempt. You can edit any slot or rule anytime.'
                  : 'CS、体育、美术、班会与周三 16:10 自习已默认设为豁免时段；启用后将同步弹出独立置顶悬浮课表岛。'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void completeFirstTimeSetup()}
                className="rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 hover:opacity-90"
              >
                {isEn ? 'Enable & Launch Floating Island' : '一键启用并弹出悬浮课表岛'}
              </button>
              <button
                type="button"
                onClick={() => void updateSetting({ setupCompleted: true })}
                className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-2.5 text-xs text-[var(--muted-foreground)]"
              >
                {isEn ? 'Configure Manually' : '稍后手动配置'}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Interactive Rotary Focus Dial, Rolling Digits, N-Key Focus Jot & 5m Break Summary */}
      <DesktopFocusDialStudio
        isEn={isEn}
        active={Boolean(status?.active)}
        label={status?.label}
        remainingSec={status?.remainingSec ?? null}
        onStartFocus={async (mins, title, strict) => {
          await postJson(
            '/__desktop/v1/focus',
            { action: 'start-manual', durationMinutes: mins, label: title, strict },
            isEn ? `Focus started (${mins}m).` : `已开启 ${mins} 分钟深度专注。`,
          );
        }}
        onStopFocus={async () => {
          await postJson('/__desktop/v1/focus', { action: 'stop' }, isEn ? 'Focus session ended.' : '已结束本轮专注。');
        }}
      />

      {/* Real macOS System Monitor & Permission Status */}
      <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${
              status?.appMonitorConnected
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-500'
            }`}>
              <span className={`h-2 w-2 rounded-full ${status?.appMonitorConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
              <span>
                {status?.appMonitorConnected
                  ? (isEn ? `macOS Monitor Active (${status.lastFrontApp || 'OK'})` : `macOS 前台监测运行中（当前：${status.lastFrontApp || '已连接'}）`)
                  : (isEn ? 'macOS App Monitor Ready (Desktop App)' : 'macOS 前台监测待命（桌面端启动后自动上报）')}
              </span>
            </span>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${
              status?.browserBridgeConnected
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                : 'border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)]'
            }`}>
              <span className={`h-2 w-2 rounded-full ${status?.browserBridgeConnected ? 'bg-emerald-500' : 'bg-zinc-500'}`} />
              <span>
                {status?.browserBridgeConnected
                  ? (isEn ? 'Browser URL Shield Connected' : '浏览器 URL 拦截已连接')
                  : (isEn ? 'Browser URL Bridge: Ready on localhost:45817' : '浏览器 URL 接口就绪（127.0.0.1:45817）')}
              </span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void postJson('/__desktop/v1/focus', { action: 'open-privacy-settings', pane: 'accessibility' }, isEn ? 'Opened macOS Accessibility settings.' : '已打开 macOS 系统设置 → 隐私与安全性（辅助功能）。')}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
            >
              {isEn ? 'macOS Accessibility' : '打开系统权限设置'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void openNativeFloat('focus-guard')}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
            >
              {isEn ? 'Test Guard Window' : '测试拦截弹窗'}
            </button>
          </div>
        </div>
      </section>

      {/* Live Status Bento */}
      <div className="grid gap-4 md:grid-cols-3">
        <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5">
          <div className="text-[11px] font-medium text-[var(--muted-foreground)]">{isEn ? 'CURRENT PERIOD' : '当前课程 / 下一节'}</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <div className="truncate text-xl font-semibold text-[var(--foreground)]">
              {live?.current ? live.current.subject : live?.next ? `${isEn ? 'Next' : '下节'}：${live.next.subject}` : (isEn ? 'No active class' : '当前无排课')}
            </div>
            <div className="font-mono text-lg font-semibold text-[var(--foreground)] tabular-nums">
              {live?.current ? fmtCountdown(live.current.remainingSec) : live?.next ? `${live.next.untilMin}m` : live?.currentTime || '--:--'}
            </div>
          </div>
          <div className="mt-2 text-xs text-[var(--muted-foreground)]">
            {live?.current
              ? `${live.current.startTime}–${live.current.endTime} · ${live.current.focusPolicy === 'exempt' ? (isEn ? 'Exempt' : '豁免时段') : (isEn ? 'Auto-Focus' : '自动专注时段')}`
              : live?.next
                ? `${live.next.startTime}–${live.next.endTime}`
                : `${isEn ? 'Today total' : '今日总节数'}：${live?.todayTotal ?? 0}`}
          </div>
        </section>

        <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5">
          <div className="text-[11px] font-medium text-[var(--muted-foreground)]">{isEn ? 'FOCUS SHIELD STATUS' : '系统专注状态'}</div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="truncate text-xl font-semibold text-[var(--foreground)]">
              {status?.active ? (status.source === 'schedule' ? (isEn ? 'Class Focus' : '上课专注中') : (isEn ? 'Deep Focus' : '手动深度专注中')) : (isEn ? 'Standby' : '待机中')}
            </div>
            {status?.active && status.source === 'manual' ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void postJson('/__desktop/v1/focus', { action: 'stop', force: true }, isEn ? 'Focus stopped.' : '已结束手动专注。')}
                className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-500"
              >
                {isEn ? 'Stop' : '结束'}
              </button>
            ) : (
              <div className="flex gap-1.5">
                {[25, 45, 90].map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      void postJson('/__desktop/v1/focus', { action: 'start', minutes: m, label: isEn ? `${m}m Deep Focus` : `${m}m 深度专注` }, isEn ? `Started ${m}m deep focus` : `已开启 ${m} 分钟深度专注`).then((res) => {
                        if (res && settings?.showFloatingIslandOnFocus !== false) summonDesktopIsland();
                      });
                    }}
                    className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
                  >
                    {m}m
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="mt-2 text-xs text-[var(--muted-foreground)]">
            {status?.active ? status.label : (isEn ? 'Click 25m / 45m / 90m or enable auto-schedule.' : '点击 25m/45m/90m 立即专注，或等待课表自动触发。')}
          </div>
        </section>

        <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-5">
          <div className="text-[11px] font-medium text-[var(--muted-foreground)]">{isEn ? 'TODAY INTERCEPTIONS' : '今日拦截与规则'}</div>
          <div className="mt-2 flex items-baseline gap-4">
            <div className="text-2xl font-semibold tabular-nums text-[var(--foreground)]">{status?.todayStats?.totalBlocks ?? 0}</div>
            <div className="text-xs text-[var(--muted-foreground)]">
              App {status?.todayStats?.appBlocks ?? 0} · URL {status?.todayStats?.urlBlocks ?? 0}
            </div>
          </div>
          <div className="mt-2 text-xs text-[var(--muted-foreground)]">
            {isEn ? `${rules.filter((r) => r.enabled).length} active rules in SQLite` : `当前已启用 ${rules.filter((r) => r.enabled).length} 条软件与 URL 规则`}
          </div>
        </section>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--card-border)] pb-3">
        {[
          { id: 'timetable' as const, zh: '周课表与互通', en: 'Weekly Timetable' },
          { id: 'rules' as const, zh: '软件与 URL 管控规则', en: 'App & URL Rules' },
          { id: 'settings' as const, zh: '联动与严格设置', en: 'Automation & Strict' },
          { id: 'logs' as const, zh: '管控日志', en: 'Activity Logs' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
              tab === t.id
                ? 'bg-[var(--foreground)] text-[var(--background)]'
                : 'border border-[var(--card-border)] bg-[var(--card)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            {isEn ? t.en : t.zh}
          </button>
        ))}
      </div>

      {/* Tab 1: Timetable */}
      {tab === 'timetable' && (
        <section className="space-y-4 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {DAY_ORDER.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setSelectedDay(d)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    selectedDay === d
                      ? 'bg-[var(--foreground)] text-[var(--background)]'
                      : 'border border-[var(--card-border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {dayNames[d]}
                  {live?.dayOfWeek === d ? ' ·' : ''}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void postJson(
                    '/__desktop/v1/seiue',
                    { action: 'sync-timetable' },
                    isEn ? 'Synced weekly timetable from SEIUE!' : '已从 SEIUE 一键同步本周课表并更新灵动岛！',
                  )
                }
                className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-400 hover:bg-sky-500/20"
              >
                {isEn ? 'Sync from SEIUE' : '从 SEIUE 同步课表'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void postJson(
                    '/__desktop/v1/timetable',
                    { action: 'sync-from-schedule' },
                    isEn ? 'Synced timetable from Schedule!' : '已从「日程 (Schedule)」一键同步课表并更新悬浮课表岛！',
                  )
                }
                className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-500 hover:bg-emerald-500/20"
              >
                {isEn ? 'Sync from Schedule' : '从日程同步课表'}
              </button>
              <button
                type="button"
                onClick={() => setImportOpen((v) => !v)}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)]"
              >
                {isEn ? 'Import ClassIsland / JSON' : '导入 ClassIsland / JSON'}
              </button>
              <a
                href="/__desktop/v1/timetable?format=ics"
                download="jackyun-timetable.ics"
                className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)]"
              >
                {isEn ? 'Export .ics' : '导出 .ics 日历'}
              </a>
              <button
                type="button"
                disabled={busy}
                onClick={() => void postJson('/__desktop/v1/timetable', { action: 'seed-preset' }, isEn ? 'Restored default weekly timetable.' : '已恢复默认完整周课表。')}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                {isEn ? 'Load Default Preset' : '恢复内置周课表'}
              </button>
            </div>
          </div>

          {/* Primary Timetable (Baseline) Selector */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-[var(--foreground)]">
                  {isEn ? 'Primary Timetable (Baseline)' : '主要课表（基准课表）'}
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    primaryTimetable?.locked
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                      : 'border-sky-500/40 bg-sky-500/10 text-sky-400'
                  }`}
                >
                  {primaryTimetable?.locked
                    ? (isEn ? 'Locked' : '已锁定')
                    : (isEn ? 'Auto Multi-Week' : '自动多周推断')}
                </span>
                {primaryTimetable?.label && (
                  <span className="text-xs text-[var(--muted-foreground)]">{primaryTimetable.label}</span>
                )}
              </div>
              <p className="text-[11px] text-[var(--muted-foreground)]">
                {isEn
                  ? 'Teacher/room/subject changes are compared against this baseline. Locking prevents a substitute week from overwriting your regular teachers.'
                  : '灵动岛的「换老师 / 换课 / 换教室」均以主要课表为基准对比；锁定常规周或当前课表后，代课周刷新 SEIUE 不会污染你的常规课表。'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={isEn ? 'Select primary timetable' : '选择主要课表'}
                value={primaryChoice}
                onChange={(e) => {
                  setPrimaryChoice(e.target.value);
                  setPrimaryChoiceDirty(true);
                }}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2.5 py-1.5 text-xs text-[var(--foreground)]"
              >
                <option value="auto">{isEn ? 'Auto (Multi-week SEIUE majority)' : '自动推断（SEIUE 多周多数票）'}</option>
                <option value="manual">{isEn ? 'Lock Current Timetable (Manual / Schedule)' : '锁定当前课表（手动 / 日程 / 导入）'}</option>
                {cachedWeeks.map((w) => (
                  <option key={w} value={`seiue-week:${w}`}>
                    {isEn ? `Lock SEIUE Week (${w})` : `锁定 SEIUE 常规周（${w} 起）`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void applyPrimaryTimetable()}
                className="rounded-lg bg-[var(--foreground)] px-3 py-1.5 text-xs font-semibold text-[var(--background)] hover:opacity-90 disabled:opacity-50"
              >
                {isEn ? 'Set Primary' : '设为主要课表'}
              </button>
            </div>
          </div>

          {importOpen && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--foreground)]">
                  {isEn ? 'Timetable Format' : '课表格式识别'}
                </span>
                <select
                  value={importFormat}
                  onChange={(e) => setImportFormat(e.target.value as 'classisland' | 'schedule' | 'json')}
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-2.5 py-1 text-xs text-[var(--foreground)]"
                >
                  <option value="json">JackYun Timetable JSON</option>
                  <option value="classisland">ClassIsland Profile JSON</option>
                  <option value="schedule">JackYun Schedule JSON (courses)</option>
                </select>
              </div>
              <DesktopDataTransfer
                title={isEn ? 'Timetable Transfer' : '课表统一导入导出'}
                description={isEn ? 'Copy the AI prompt to convert any school timetable image/PDF into JSON, or export/import your weekly timetable.' : '复制 AI 提示词让大模型将学校课表图片/PDF 直接转为标准 JSON，或导出/粘贴导入当前周课表（支持 JackYun / ClassIsland）。'}
                prompt={isEn ? 'Convert my school timetable into a JSON array: [{"dayOfWeek": 1, "startTime": "08:10", "endTime": "08:50", "subject": "Math", "room": "B201", "focusPolicy": "auto"}] (dayOfWeek: 0=Sun..6=Sat)' : '请将我提供的课表整理为标准 JSON 数组（不要附加多余解释）：\n[{"dayOfWeek": 1, "startTime": "08:10", "endTime": "08:50", "subject": "Mathematics", "room": "A201", "focusPolicy": "auto"}]\n其中 dayOfWeek 为 0(周日)~6(周六)，focusPolicy 为 auto 或 exempt。'}
                filename="jackyun-timetable.json"
                promptFilename="jackyun-timetable-ai-prompt.txt"
                input={importText}
                onInput={setImportText}
                getExport={() => JSON.stringify(entries, null, 2)}
                onImport={async () => {
                  const detected = importText.includes('"TimeLayouts"') || importText.includes('"ClassPlans"') ? 'classisland' : importFormat;
                  const res = await postJson('/__desktop/v1/timetable', { action: 'import', format: detected, data: importText }, isEn ? 'Timetable imported successfully.' : '课表数据已成功导入！');
                  if (res) { setImportOpen(false); setImportText(''); }
                }}
                isEn={isEn}
              />
            </div>
          )}

          {/* Periods List */}
          <div className="space-y-2">
            {dayEntries.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--card-border)] p-8 text-center text-xs text-[var(--muted-foreground)]">
                {isEn ? 'No classes scheduled for this day.' : '这一天暂无课程安排，可在下方添加。'}
              </div>
            ) : (
              dayEntries.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                    <span className="font-mono text-xs font-medium text-[var(--muted-foreground)] tabular-nums">
                      {item.startTime} – {item.endTime}
                    </span>
                    <span className="text-sm font-semibold text-[var(--foreground)]">{item.subject}</span>
                    {item.room && <span className="text-xs text-[var(--muted-foreground)]">· {item.room}</span>}
                    {item.notes && <span className="text-[11px] text-[var(--muted-foreground)]">({item.notes})</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    {live?.dayOfWeek === selectedDay && (
                      swapEntryId === item.id ? (
                        <div className="flex items-center gap-1">
                          <input
                            autoFocus
                            type="text"
                            value={swapSubject}
                            onChange={(e) => setSwapSubject(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                const next = swapSubject.trim();
                                if (!next || next === item.subject) {
                                  void postJson('/__desktop/v1/timetable', { action: 'clear-override', entryId: item.id }, isEn ? 'Restored original class.' : '已恢复今日原课表。');
                                } else {
                                  void postJson('/__desktop/v1/timetable', { action: 'set-override', entryId: item.id, subject: next }, isEn ? `Swapped today to "${next}".` : `今日该节已临时调课为「${next}」（不影响基础周课表）。`);
                                }
                                setSwapEntryId(null);
                              } else if (e.key === 'Escape') {
                                setSwapEntryId(null);
                              }
                            }}
                            placeholder={isEn ? 'New subject…' : '新课程名…'}
                            className="w-28 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-2 py-1 text-[11px] text-[var(--foreground)] outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const next = swapSubject.trim();
                              if (!next || next === item.subject) {
                                void postJson('/__desktop/v1/timetable', { action: 'clear-override', entryId: item.id }, isEn ? 'Restored original class.' : '已恢复今日原课表。');
                              } else {
                                void postJson('/__desktop/v1/timetable', { action: 'set-override', entryId: item.id, subject: next }, isEn ? `Swapped today to "${next}".` : `今日该节已临时调课为「${next}」（不影响基础周课表）。`);
                              }
                              setSwapEntryId(null);
                            }}
                            className="rounded-lg bg-[var(--foreground)] px-2 py-1 text-[11px] font-semibold text-[var(--background)]"
                          >
                            {isEn ? 'OK' : '确定'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setSwapEntryId(null)}
                            className="rounded-lg border border-[var(--card-border)] px-1.5 py-1 text-[11px] text-[var(--muted-foreground)]"
                          >
                            ×
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setSwapEntryId(item.id);
                            setSwapSubject(item.subject);
                          }}
                          className="rounded-lg border border-[var(--card-border)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:border-[var(--foreground)]/30"
                        >
                          {isEn ? 'Swap Today' : '今日调课'}
                        </button>
                      )
                    )}
                    <button
                      type="button"
                      onClick={() => void toggleEntryPolicy(item)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                        item.focusPolicy === 'exempt'
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                          : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                      }`}
                    >
                      {item.focusPolicy === 'exempt' ? (isEn ? 'Exempt' : '豁免时段') : (isEn ? 'Auto-Focus' : '上课自动专注')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteEntry(item.id)}
                      className="rounded-lg border border-[var(--card-border)] px-2 py-1 text-xs text-[var(--muted-foreground)] hover:text-red-500"
                    >
                      {isEn ? 'Delete' : '删除'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Add Period Form */}
          <form onSubmit={addTimetableItem} className="grid gap-2.5 border-t border-[var(--card-border)] pt-4 sm:grid-cols-6">
            <input type="time" value={newStart} onChange={(e) => setNewStart(e.target.value)} className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs" required />
            <input type="time" value={newEnd} onChange={(e) => setNewEnd(e.target.value)} className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs" required />
            <input
              type="text"
              value={newSubject}
              onChange={(e) => setNewSubject(e.target.value)}
              placeholder={isEn ? 'Subject (e.g. Physics)' : '课程名（如 物理 / 晚自习）'}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs sm:col-span-2"
              required
            />
            <select
              value={newPolicy}
              onChange={(e) => setNewPolicy(e.target.value as 'auto' | 'exempt')}
              className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs"
            >
              <option value="auto">{isEn ? 'Auto-Focus' : '自动专注'}</option>
              <option value="exempt">{isEn ? 'Exempt' : '豁免时段'}</option>
            </select>
            <button type="submit" disabled={busy} className="rounded-lg bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)]">
              {isEn ? '+ Add Period' : '+ 添加课程'}
            </button>
          </form>
        </section>
      )}

      {/* Tab 2: App & URL Rules */}
      {tab === 'rules' && (
        <div className="space-y-5">
          {/* Curated GitHub / VPN Entertainment & App Blocklist Packs */}
          <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[var(--foreground)]">
                  {isEn ? 'GitHub / VPN Entertainment Blocklist Packs' : 'GitHub / VPN 社区娱乐与软件屏蔽库'}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                  {isEn
                    ? 'Curated from v2fly/domain-list-community, blackmatrix7/ios_rule_script & StevenBlack/hosts. Study sites are always protected.'
                    : '整合自 v2fly/domain-list-community、blackmatrix7（GlobalMedia / ChinaMedia / Game）与 StevenBlack/hosts，一键按类别启用，且自动保护学习与 AI 站点。'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGhOpen((v) => !v)}
                className="rounded-full border border-[var(--card-border)] bg-[var(--foreground)]/[0.05] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.1]"
              >
                {ghOpen
                  ? (isEn ? 'Hide Remote Import' : '收起远程导入')
                  : (isEn ? '+ Import GitHub / Clash / v2fly List' : '+ 导入 GitHub / Clash / v2fly 规则')}
              </button>
            </div>

            {packs.length > 0 && (
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {packs.map((pack) => (
                  <div
                    key={pack.id}
                    className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 transition-colors ${
                      pack.active
                        ? 'border-[var(--foreground)]/30 bg-[var(--foreground)]/[0.05]'
                        : 'border-[var(--card-border)] bg-[var(--background)]/60'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-semibold text-[var(--foreground)]">
                          {isEn ? pack.nameEn : pack.name}
                        </div>
                        <span className="shrink-0 rounded-full bg-[var(--foreground)]/[0.07] px-2 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]">
                          {pack.urlCount > 0 ? `${pack.urlCount} 域名` : ''}
                          {pack.urlCount > 0 && pack.appCount > 0 ? ' · ' : ''}
                          {pack.appCount > 0 ? `${pack.appCount} 软件` : ''}
                        </span>
                      </div>
                      <div className="mt-1 text-[10.5px] font-mono text-[var(--muted-foreground)]/80">
                        {pack.source}
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--muted-foreground)]">
                        {isEn ? pack.descriptionEn : pack.description}
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[10.5px] text-[var(--muted-foreground)]">
                        {pack.active
                          ? (isEn ? `Active (${pack.enabledCount}/${pack.totalCount})` : `已启用 (${pack.enabledCount}/${pack.totalCount})`)
                          : (isEn ? 'Not enabled' : '未启用')}
                      </span>
                      <button
                        type="button"
                        disabled={packBusyId === pack.id}
                        onClick={() => void toggleBlocklistPack(pack)}
                        className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-all disabled:opacity-45 ${
                          pack.active
                            ? 'border border-[var(--card-border)] bg-transparent text-[var(--muted-foreground)] hover:text-rose-400'
                            : 'bg-[var(--foreground)] text-[var(--background)] hover:opacity-90'
                        }`}
                      >
                        {packBusyId === pack.id
                          ? '…'
                          : pack.active
                            ? (isEn ? 'Remove' : '移除规则包')
                            : (isEn ? 'Enable Pack' : '一键启用')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {ghOpen && (
              <div className="space-y-3 rounded-2xl border border-[var(--card-border)] bg-[var(--background)]/75 p-4">
                <div className="text-xs font-semibold text-[var(--foreground)]">
                  {isEn ? 'One-Click GitHub VPN Rule Subscriptions (Clash / Surge / v2fly / Hosts)' : '一键拉取 GitHub VPN / 代理规则清单（自动兼容 Clash / Surge / v2fly / AdGuard / Hosts）'}
                </div>
                {remotePresets.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {remotePresets.map((rp) => (
                      <button
                        key={rp.id}
                        type="button"
                        disabled={ghImporting}
                        onClick={() => void runGithubImport({ url: rp.url, category: rp.category, labelPrefix: rp.id })}
                        className="rounded-full border border-[var(--card-border)] bg-[var(--foreground)]/[0.04] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--foreground)]/[0.1] disabled:opacity-45"
                      >
                        {rp.label}
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <input
                    type="url"
                    value={ghUrl}
                    onChange={(e) => setGhUrl(e.target.value)}
                    placeholder="https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/GlobalMedia/GlobalMedia.list"
                    className="min-w-[260px] flex-1 rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs"
                  />
                  <select
                    value={ghCategory}
                    onChange={(e) => setGhCategory(e.target.value)}
                    className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 text-xs"
                  >
                    <option value="video">{isEn ? 'Video' : '视频/直播'}</option>
                    <option value="games">{isEn ? 'Games' : '游戏'}</option>
                    <option value="social">{isEn ? 'Social' : '社交'}</option>
                    <option value="entertainment">{isEn ? 'Entertainment' : '综合娱乐'}</option>
                    <option value="shopping">{isEn ? 'Shopping' : '购物'}</option>
                  </select>
                  <button
                    type="button"
                    disabled={ghImporting || (!ghUrl.trim() && !ghText.trim())}
                    onClick={() => void runGithubImport()}
                    className="rounded-xl bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)] disabled:opacity-40"
                  >
                    {ghImporting ? (isEn ? 'Importing…' : '导入中…') : (isEn ? 'Import Rules' : '拉取并导入')}
                  </button>
                </div>
                <textarea
                  value={ghText}
                  onChange={(e) => setGhText(e.target.value)}
                  rows={3}
                  placeholder={
                    isEn
                      ? 'Or paste Clash / v2fly / hosts lines directly (e.g. DOMAIN-SUFFIX,tiktok.com / 0.0.0.0 reddit.com)…'
                      : '或直接粘贴任意 Clash / Surge / v2fly / Hosts 规则文本（如 DOMAIN-SUFFIX,tiktok.com 或 0.0.0.0 reddit.com）…'
                  }
                  className="w-full rounded-xl border border-[var(--card-border)] bg-[var(--card)] px-3 py-2 font-mono text-[11px]"
                />
              </div>
            )}
          </section>

          {/* Add Rule + Live Simulator */}
          <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6 space-y-4">
            <h2 className="text-sm font-semibold text-[var(--foreground)]">
              {isEn ? 'Add App Block, URL Block, or Study Whitelist Rule' : '新增软件禁用 / URL 级网站禁用 / 学习白名单规则'}
            </h2>
            <form onSubmit={addRule} className="grid gap-2.5 sm:grid-cols-6">
              <select
                value={ruleType}
                onChange={(e) => setRuleType(e.target.value as FocusRule['ruleType'])}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs"
              >
                <option value="url_block">{isEn ? 'Block URL' : '禁用网站/URL'}</option>
                <option value="url_allow">{isEn ? 'Allow URL (Whitelist)' : '学习白名单 URL'}</option>
                <option value="app_block">{isEn ? 'Block macOS App' : '禁用 macOS 软件'}</option>
                <option value="title_block">{isEn ? 'Block Page Title' : '禁用网页标题词'}</option>
              </select>
              <select
                value={ruleMode}
                onChange={(e) => setRuleMode(e.target.value as FocusRule['matchMode'])}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs"
              >
                <option value="domain">{isEn ? 'Domain' : '域名匹配'}</option>
                <option value="contains">{isEn ? 'URL/Text Contains' : '包含匹配'}</option>
                <option value="prefix">{isEn ? 'Prefix' : '前缀匹配'}</option>
                <option value="regex">{isEn ? 'Regex' : '正则匹配'}</option>
                <option value="exact">{isEn ? 'Exact' : '精确匹配'}</option>
              </select>
              <input
                type="text"
                value={rulePattern}
                onChange={(e) => setRulePattern(e.target.value)}
                placeholder={ruleType === 'app_block' ? (isEn ? 'Steam / Discord / WeChat' : 'Steam / 鸣潮 / Discord') : (isEn ? 'youtube.com/shorts or bilibili.com' : 'youtube.com/shorts 或 bilibili.com')}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs sm:col-span-2"
                required
              />
              <input
                type="text"
                value={ruleLabel}
                onChange={(e) => setRuleLabel(e.target.value)}
                placeholder={isEn ? 'Label (optional)' : '备注名称（可选）'}
                className="rounded-lg border border-[var(--card-border)] bg-[var(--background)] px-3 py-2 text-xs"
              />
              <button type="submit" disabled={busy} className="rounded-lg bg-[var(--foreground)] px-4 py-2 text-xs font-semibold text-[var(--background)]">
                {isEn ? '+ Save Rule' : '+ 添加规则'}
              </button>
            </form>

            {/* Live Simulator */}
            <div className="rounded-xl border border-[var(--card-border)] bg-[var(--background)] p-4">
              <div className="text-xs font-semibold text-[var(--foreground)]">{isEn ? 'Live Rule Tester' : '实时规则匹配测试器'}</div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <input
                  type="text"
                  value={simApp}
                  onChange={(e) => setSimApp(e.target.value)}
                  placeholder={isEn ? 'App name (e.g. Steam)' : 'App 名称（如 Steam）'}
                  className="w-44 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={simUrl}
                  onChange={(e) => setSimUrl(e.target.value)}
                  placeholder={isEn ? 'Enter any full URL to test (e.g. https://youtube.com/shorts/123)' : '输入任意完整 URL 测试（如 https://www.youtube.com/shorts/123）'}
                  className="min-w-[240px] flex-1 rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void runRuleTest()}
                  className="rounded-lg border border-[var(--card-border)] bg-[var(--card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--foreground)]"
                >
                  {isEn ? 'Test Match' : '测试匹配'}
                </button>
              </div>
              {simResult && <div className="mt-2 text-xs text-emerald-500">{simResult}</div>}
            </div>
          </section>

          {/* Rules List */}
          <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
            <div className="grid gap-2.5 md:grid-cols-2">
              {rules.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          r.ruleType === 'url_allow'
                            ? 'bg-emerald-500/20 text-emerald-500'
                            : r.ruleType === 'app_block'
                              ? 'bg-purple-500/20 text-purple-400'
                              : 'bg-rose-500/20 text-rose-400'
                        }`}
                      >
                        {r.ruleType === 'url_allow' ? (isEn ? 'Allow' : '白名单') : r.ruleType === 'app_block' ? (isEn ? 'App' : '软件') : 'URL'}
                      </span>
                      <span className="truncate text-xs font-semibold text-[var(--foreground)]">{r.label || r.pattern}</span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--muted-foreground)]">
                      [{r.matchMode}] {r.pattern}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={r.enabled}
                      onClick={() => void toggleRule(r)}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                        r.enabled ? 'bg-[var(--foreground)]' : 'bg-[var(--muted-foreground)]/30'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                          r.enabled ? 'translate-x-[18px] bg-[var(--background)]' : 'translate-x-1 bg-white'
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void postJson('/__desktop/v1/focus', { action: 'delete-rule', id: r.id })}
                      className="text-xs text-[var(--muted-foreground)] hover:text-red-500"
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Tab 3: Automation & Strict Settings */}
      {tab === 'settings' && settings && (
        <section className="space-y-3 rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
          {[
            {
              key: 'autoScheduleEnabled' as const,
              title: isEn ? 'Schedule-Linked Auto-Focus' : '课表联动自动开启管控',
              desc: isEn ? 'Automatically enable Focus Shield during non-exempt class and self-study periods.' : '在非豁免课程与晚自习期间，自动开启软件与 URL 专注管控。',
            },
            {
              key: 'autoKeepAwake' as const,
              title: isEn ? 'Auto Keep-Awake (Amphetamine Mode)' : '专注/上课期间自动防休眠',
              desc: isEn ? 'Automatically invoke macOS caffeinate during active focus sessions and release afterwards.' : '进入上课或手动专注时自动调用 macOS caffeinate 防止息屏休眠，结束后自动释放。',
            },
            {
              key: 'showFloatingIslandOnFocus' as const,
              title: isEn ? 'Auto-Launch Floating Timetable Island' : '进入专注时自动弹出独立悬浮课表岛',
              desc: isEn ? 'Automatically open the independent always-on-top timetable window when a period starts.' : '上课或开始深度专注时，自动弹出系统级置顶悬浮课表窗。',
            },
            {
              key: 'popupGuardOnBlock' as const,
              title: isEn ? 'Pop Up Focus Guard Window on Interception' : '命中拦截时弹出原生专注守护悬浮窗',
              desc: isEn ? 'Bring up the always-on-top Focus Guard HUD whenever a blocked app or URL is detected.' : '检测到被禁软件或网址时，自动弹出独立置顶守护窗提醒回到学习。',
            },
            {
              key: 'strictMode' as const,
              title: isEn ? 'Strict Mode' : '严格模式（防冲动关闭）',
              desc: isEn ? 'Prevent accidental stopping of manual focus sessions without emergency override.' : '专注期间锁定结束按钮，防止学习中途随手关掉管控。',
            },
          ].map((item) => (
            <div key={item.key} className="flex items-center justify-between gap-4 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-3.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--foreground)]">{item.title}</div>
                <div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">{item.desc}</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings[item.key]}
                onClick={() => void updateSetting({ [item.key]: !settings[item.key] })}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                  settings[item.key] ? 'bg-[var(--foreground)]' : 'bg-[var(--muted-foreground)]/30'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                    settings[item.key] ? 'translate-x-[18px] bg-[var(--background)]' : 'translate-x-1 bg-white'
                  }`}
                />
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Tab 4: Logs */}
      {tab === 'logs' && (
        <section className="rounded-2xl border border-[var(--card-border)] bg-[var(--card)] p-6">
          {logs.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--muted-foreground)]">
              {isEn ? 'No focus events recorded yet.' : '暂无管控日志记录。'}
            </div>
          ) : (
            <div className="space-y-2">
              {logs.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--background)] px-4 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-[var(--foreground)]">{log.target}</span>
                    <span className="ml-2 text-[var(--muted-foreground)]">{log.detail}</span>
                  </div>
                  <div className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground)]">
                    {log.actionTaken} · {new Date(log.createdAt).toLocaleTimeString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
