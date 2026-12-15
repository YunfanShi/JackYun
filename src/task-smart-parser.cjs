'use strict';

const { RRule, rrulestr } = require('rrule');

const RRULE_WEEKDAYS = [RRule.SU, RRule.MO, RRule.TU, RRule.WE, RRule.TH, RRule.FR, RRule.SA];
const DAY_TOKENS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

const SUBJECT_ALIAS_HINTS = [
  { canonical: 'Pure Math', keywords: ['pure math', 'al纯数', '纯数', 'p1', 'p2', 'p3', 'p4', 'pure mathematics'] },
  { canonical: 'Computer Science', keywords: ['computer science', '计算机', 'as计算机', 'al计算机', 'cs'] },
  { canonical: 'Physics', keywords: ['physics', '物理', 'as物理', 'al物理'] },
  { canonical: 'Mechanics', keywords: ['mechanics', '力学', 'al力学', 'm1'] },
  { canonical: 'Statistics', keywords: ['statistics', '统计', 'al统计', 's1'] },
  { canonical: 'English', keywords: ['english as a second language', 'igcse esl', 'esl', 'ielts', '雅思', '英语'] },
  { canonical: 'Mathematical Modeling', keywords: ['mathematical modeling', '数学建模', '数模'] },
  { canonical: 'IEPQ', keywords: ['extended project', 'iepq', 'epq', '独立研究项目', '研究方法'] },
  { canonical: 'Japanese', keywords: ['japanese', '日语'] },
  { canonical: 'Chinese', keywords: ['chinese', '语文'] },
  { canonical: 'Politics', keywords: ['politics', '政治'] },
];

const SELF_STUDY_RE = /(self[-\s]?study|自习|晚自习|早自习)/i;
const ACTIVITY_RE = /(fitness|健身|体育|篮球|足球|羽毛球|美术|音乐|班会|homeroom|guidance|升学指导)/i;

function parseYmdToNoon(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ''))) return null;
  const [y, m, d] = String(ymd).split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

function formatYmd(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDaysYmd(ymd, delta) {
  const dt = parseYmdToNoon(ymd);
  if (!dt) return ymd;
  dt.setDate(dt.getDate() + Number(delta || 0));
  return formatYmd(dt);
}

function hhmmToMin(hhmm) {
  const m = String(hhmm || '').trim().match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function minToHhmm(totalMin) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(Number(totalMin) || 0)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Matches a timetable course (e.g. "AL纯数 1-4 AL Pure Math 1-4", shortName "纯数")
 * to an existing CUE subject in learning.sqlite (e.g. "Pure Math").
 */
function resolveCueSubjectForCourse(courseName, shortName, knownCueSubjects = []) {
  const combined = `${courseName || ''} ${shortName || ''}`.toLowerCase();
  if (!combined.trim()) return '';

  // 1. Direct substring match against actual CUE subjects in DB (longest first to avoid partial collisions)
  const sortedKnown = [...knownCueSubjects]
    .map((s) => String(s || '').trim())
    .filter((s) => s && s !== '未分类')
    .sort((a, b) => b.length - a.length);

  for (const subj of sortedKnown) {
    if (combined.includes(subj.toLowerCase())) {
      return subj;
    }
  }

  // 2. Bilingual alias table mapped back to actual DB subject if present, else canonical
  for (const entry of SUBJECT_ALIAS_HINTS) {
    if (entry.keywords.some((kw) => {
      if (kw.length <= 2 && /^[a-z0-9]+$/i.test(kw)) {
        return new RegExp(`(^|[^a-z0-9])${kw}([^a-z0-9]|$)`, 'i').test(combined);
      }
      return combined.includes(kw);
    })) {
      const hitInDb = sortedKnown.find((s) => s.toLowerCase() === entry.canonical.toLowerCase());
      return hitInDb || (sortedKnown.length === 0 ? entry.canonical : '');
    }
  }

  return '';
}

function deriveShortCourseName(name, explicitShort) {
  const s = String(explicitShort || '').trim();
  if (s) return s;
  const raw = String(name || '').trim();
  if (!raw) return '';
  // Extract leading Chinese token if bilingual like "AS物理 AS Physics" -> "AS物理"
  const cjkPart = raw.match(/^([\u4e00-\u9fa5A-Za-z0-9-]{2,14})\s+[A-Za-z]/);
  if (cjkPart) return cjkPart[1];
  return raw.slice(0, 18);
}

/**
 * Builds unified timetable + course + free-slot context for a target date (YYYY-MM-DD),
 * combining learning.sqlite's rich `timetable.courses` (with shortName, teacher, dateOverrides)
 * and focus.sqlite's `timetable_entries` + `timetable_overrides`, plus CUE due/weak stats and units.
 */
function buildTimetableTaskContext({
  dateYmd,
  scheduleTimetable = null,
  focusEntries = [],
  focusOverrides = [],
  subjectInsights = [],
  learningCatalog = [],
} = {}) {
  const targetDate = parseYmdToNoon(dateYmd) || new Date();
  const ymd = formatYmd(targetDate);
  const jsDay = targetDate.getDay(); // 0=Sun..6=Sat
  const isoDay = jsDay === 0 ? 7 : jsDay; // 1=Mon..7=Sun

  const knownCueSubjects = [
    ...subjectInsights.map((s) => s.subject),
    ...learningCatalog.map((c) => c.name),
  ].filter(Boolean);

  const insightBySubj = new Map();
  for (const item of subjectInsights) {
    if (item && item.subject) {
      insightBySubj.set(String(item.subject).toLowerCase(), item);
    }
  }

  const unitsBySubj = new Map();
  for (const cat of Array.isArray(learningCatalog) ? learningCatalog : []) {
    const key = String(cat?.name || '').trim().toLowerCase();
    if (!key) continue;
    const units = (Array.isArray(cat?.units) ? cat.units : [])
      .map((u) => (typeof u === 'string' ? u : String(u?.name || u?.title || '')).trim())
      .filter(Boolean);
    unitsBySubj.set(key, units);
  }

  const courseMap = new Map();
  const daySessions = [];

  const rawCourses = Array.isArray(scheduleTimetable?.courses) ? scheduleTimetable.courses : [];
  if (rawCourses.length > 0) {
    const dateOverride = (Array.isArray(scheduleTimetable?.dateOverrides) ? scheduleTimetable.dateOverrides : [])
      .find((ov) => ov && ov.date === ymd);

    for (const c of rawCourses) {
      if (!c || typeof c !== 'object') continue;
      const name = String(c.name || c.shortName || '').trim();
      if (!name) continue;
      const courseId = String(c.id || name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')).trim();
      const shortName = deriveShortCourseName(name, c.shortName);
      const color = typeof c.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color : '#3b82f6';
      const cueSubject = resolveCueSubjectForCourse(name, shortName, knownCueSubjects);
      const ins = cueSubject ? insightBySubj.get(cueSubject.toLowerCase()) : null;
      const units = cueSubject ? (unitsBySubj.get(cueSubject.toLowerCase()) || []) : [];
      const sessions = Array.isArray(c.sessions) ? c.sessions : [];
      const weekdaySet = new Set();
      for (const s of sessions) {
        const d = Number(s?.day);
        if (Number.isInteger(d) && d >= 1 && d <= 7) {
          weekdaySet.add(d === 7 ? 0 : d);
        }
      }
      const isSelfStudy = SELF_STUDY_RE.test(`${name} ${shortName}`);
      const isActivity = !isSelfStudy && ACTIVITY_RE.test(`${name} ${shortName}`);

      const record = {
        courseId,
        name,
        shortName,
        color,
        cueSubject: cueSubject || '',
        dueCues: ins ? Number(ins.due || 0) : 0,
        weakCues: ins ? Number(ins.weak || 0) : 0,
        totalCues: ins ? Number(ins.total || 0) : 0,
        units: units.slice(0, 40),
        weekdays: [...weekdaySet].sort((a, b) => a - b),
        sessionsPerWeek: sessions.length,
        isSelfStudy,
        isActivity,
      };
      courseMap.set(courseId, record);

      if (!dateOverride) {
        sessions.forEach((s, idx) => {
          if (Number(s?.day) !== isoDay) return;
          const startTime = String(s?.start || '').trim();
          const endTime = String(s?.end || '').trim();
          const sMin = hhmmToMin(startTime);
          const eMin = hhmmToMin(endTime);
          if (sMin === null || eMin === null || eMin <= sMin) return;
          daySessions.push({
            sessionId: `${courseId}-${isoDay}-${startTime.replace(':', '')}-${idx}`,
            courseId,
            name,
            shortName,
            color,
            startTime,
            endTime,
            durationMinutes: eMin - sMin,
            room: String(s?.location || '').trim(),
            teacher: String(s?.teacher || '').trim(),
            cueSubject: record.cueSubject,
            dueCues: record.dueCues,
            isSelfStudy,
            isActivity,
          });
        });
      }
    }

    if (dateOverride && Array.isArray(dateOverride.sessions)) {
      dateOverride.sessions.forEach((ov, idx) => {
        const c = courseMap.get(String(ov?.courseId || ''));
        if (!c) return;
        const startTime = String(ov?.start || '').trim();
        const endTime = String(ov?.end || '').trim();
        const sMin = hhmmToMin(startTime);
        const eMin = hhmmToMin(endTime);
        if (sMin === null || eMin === null || eMin <= sMin) return;
        daySessions.push({
          sessionId: `ov-${c.courseId}-${startTime.replace(':', '')}-${idx}`,
          courseId: c.courseId,
          name: c.name,
          shortName: c.shortName,
          color: c.color,
          startTime,
          endTime,
          durationMinutes: eMin - sMin,
          room: String(ov?.location || '').trim(),
          teacher: '',
          cueSubject: c.cueSubject,
          dueCues: c.dueCues,
          isSelfStudy: c.isSelfStudy,
          isActivity: c.isActivity,
          isOverridden: true,
        });
      });
    }
  } else if (Array.isArray(focusEntries) && focusEntries.length > 0) {
    // Fallback to focus.sqlite timetable_entries when schedule.timetable is absent
    const ovMap = new Map((Array.isArray(focusOverrides) ? focusOverrides : []).map((o) => [o.entryId, o]));
    for (const entry of focusEntries) {
      if (!entry || typeof entry !== 'object') continue;
      const name = String(entry.subject || '').trim();
      if (!name) continue;
      const courseId = `focus-${name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')}`;
      if (!courseMap.has(courseId)) {
        const shortName = deriveShortCourseName(name, '');
        const cueSubject = resolveCueSubjectForCourse(name, shortName, knownCueSubjects);
        const ins = cueSubject ? insightBySubj.get(cueSubject.toLowerCase()) : null;
        const units = cueSubject ? (unitsBySubj.get(cueSubject.toLowerCase()) || []) : [];
        const isSelfStudy = entry.category === 'self_study' || SELF_STUDY_RE.test(name);
        const isActivity = !isSelfStudy && (entry.category === 'activity' || ACTIVITY_RE.test(name));
        courseMap.set(courseId, {
          courseId,
          name,
          shortName,
          color: entry.color || '#3b82f6',
          cueSubject: cueSubject || '',
          dueCues: ins ? Number(ins.due || 0) : 0,
          weakCues: ins ? Number(ins.weak || 0) : 0,
          totalCues: ins ? Number(ins.total || 0) : 0,
          units: units.slice(0, 40),
          weekdays: [],
          sessionsPerWeek: 0,
          isSelfStudy,
          isActivity,
        });
      }
      const c = courseMap.get(courseId);
      c.sessionsPerWeek += 1;
      if (!c.weekdays.includes(Number(entry.dayOfWeek))) {
        c.weekdays.push(Number(entry.dayOfWeek));
        c.weekdays.sort((a, b) => a - b);
      }

      if (Number(entry.dayOfWeek) === jsDay) {
        const ov = ovMap.get(entry.id);
        if (ov && ov.canceled) continue;
        const effName = (ov && ov.overrideSubject) ? ov.overrideSubject : name;
        const effShort = deriveShortCourseName(effName, '');
        const sMin = hhmmToMin(entry.startTime);
        const eMin = hhmmToMin(entry.endTime);
        if (sMin === null || eMin === null || eMin <= sMin) continue;
        daySessions.push({
          sessionId: entry.id,
          courseId,
          name: effName,
          shortName: effShort,
          color: entry.color || '#3b82f6',
          startTime: entry.startTime,
          endTime: entry.endTime,
          durationMinutes: eMin - sMin,
          room: (ov && ov.overrideRoom) ? ov.overrideRoom : (entry.room || ''),
          teacher: entry.teacher || '',
          cueSubject: c.cueSubject,
          dueCues: c.dueCues,
          isSelfStudy: c.isSelfStudy,
          isActivity: c.isActivity,
          isOverridden: Boolean(ov),
        });
      }
    }
  }

  daySessions.sort((a, b) => a.startTime.localeCompare(b.startTime));

  // Merge consecutive double-periods of the exact same course into grouped display blocks while keeping raw sessions
  const groupedDayCourses = [];
  const byCourseToday = new Map();
  for (const sess of daySessions) {
    if (!byCourseToday.has(sess.courseId)) {
      byCourseToday.set(sess.courseId, {
        courseId: sess.courseId,
        name: sess.name,
        shortName: sess.shortName,
        color: sess.color,
        cueSubject: sess.cueSubject,
        dueCues: sess.dueCues,
        isSelfStudy: sess.isSelfStudy,
        isActivity: sess.isActivity,
        room: sess.room,
        teacher: sess.teacher,
        periodCount: 0,
        totalMinutes: 0,
        slots: [],
      });
      groupedDayCourses.push(byCourseToday.get(sess.courseId));
    }
    const g = byCourseToday.get(sess.courseId);
    g.periodCount += 1;
    g.totalMinutes += sess.durationMinutes;
    g.slots.push(`${sess.startTime}-${sess.endTime}`);
  }

  // Compute studyable windows (Self-study periods + free gaps >= 30m between 08:00 and 22:00, skipping meal breaks)
  const studySlots = [];
  for (const sess of daySessions) {
    if (sess.isSelfStudy) {
      studySlots.push({
        id: `slot-self-${sess.sessionId}`,
        kind: 'self-study',
        label: `${sess.shortName}（${sess.startTime}–${sess.endTime}）`,
        startTime: sess.startTime,
        endTime: sess.endTime,
        durationMinutes: sess.durationMinutes,
      });
    }
  }

  const DAY_START = 8 * 60;
  const DAY_END = 23 * 60;
  let cursor = DAY_START;
  for (const sess of daySessions) {
    const sMin = hhmmToMin(sess.startTime);
    const eMin = hhmmToMin(sess.endTime);
    if (sMin !== null && sMin - cursor >= 35) {
      // Trim lunch (11:45-13:10) or dinner (17:00-18:00) overlap lightly so suggested study blocks feel realistic
      let gapStart = cursor;
      let gapEnd = sMin;
      if (gapStart >= 11 * 60 + 35 && gapEnd <= 13 * 60 + 20) {
        // Pure lunch break — skip
      } else {
        if (gapStart < 17 * 60 && gapEnd >= 18 * 60) {
          gapEnd = 17 * 60 + 15; // Afternoon after-school block before dinner
        }
        if (gapEnd - gapStart >= 30) {
          studySlots.push({
            id: `slot-gap-${minToHhmm(gapStart).replace(':', '')}`,
            kind: 'free-gap',
            label: `课间空档（${minToHhmm(gapStart)}–${minToHhmm(gapEnd)}）`,
            startTime: minToHhmm(gapStart),
            endTime: minToHhmm(gapEnd),
            durationMinutes: gapEnd - gapStart,
          });
        }
      }
    }
    if (eMin !== null && eMin > cursor) cursor = eMin;
  }
  // Built-in evening self-study blocks (21:00-21:45 and 22:00-23:00) even if not listed in school timetable
  const eveningPresets = [
    { id: 'slot-eve-2100', start: '21:00', end: '21:45', label: '晚自习二（21:00–21:45）', mins: 45 },
    { id: 'slot-eve-2200', start: '22:00', end: '23:00', label: '晚自习三（22:00–23:00）', mins: 60 },
  ];
  for (const ep of eveningPresets) {
    const overlapsExisting = studySlots.some((s) => s.startTime === ep.start && s.endTime === ep.end);
    if (!overlapsExisting) {
      studySlots.push({
        id: ep.id,
        kind: 'evening',
        label: ep.label,
        startTime: ep.start,
        endTime: ep.end,
        durationMinutes: ep.mins,
      });
    }
  }
  if (DAY_END - cursor >= 40 && cursor < 20 * 60 + 45) {
    const eveStart = Math.max(cursor + (cursor >= 19 * 60 ? 10 : 0), cursor === DAY_START ? 19 * 60 : cursor);
    const eveEnd = Math.min(21 * 60, DAY_END);
    if (eveEnd - eveStart >= 25) {
      studySlots.push({
        id: `slot-eve-${minToHhmm(eveStart).replace(':', '')}`,
        kind: 'evening',
        label: `晚间自习（${minToHhmm(eveStart)}–${minToHhmm(eveEnd)}）`,
        startTime: minToHhmm(eveStart),
        endTime: minToHhmm(eveEnd),
        durationMinutes: eveEnd - eveStart,
      });
    }
  }
  studySlots.sort((a, b) => a.startTime.localeCompare(b.startTime));

  // Sort courses: core academic courses with CUEs / most sessions first, activities last
  const courses = [...courseMap.values()].sort((a, b) => {
    if (a.isActivity !== b.isActivity) return a.isActivity ? 1 : -1;
    if (a.isSelfStudy !== b.isSelfStudy) return a.isSelfStudy ? 1 : -1;
    if ((b.dueCues > 0) !== (a.dueCues > 0)) return b.dueCues > 0 ? 1 : -1;
    return b.sessionsPerWeek - a.sessionsPerWeek || a.shortName.localeCompare(b.shortName);
  });

  return {
    date: ymd,
    dayOfWeek: jsDay,
    hasTimetable: courses.length > 0,
    courses,
    daySessions,
    groupedDayCourses,
    studySlots,
  };
}

/**
 * Builds an RFC 5545 RRULE string from preset keys or validates a custom RRULE string.
 */
function buildRecurrenceRule(presetOrRule, { dateYmd, courseWeekdays = [] } = {}) {
  const raw = String(presetOrRule || '').trim();
  if (!raw || raw === 'none') return { rule: '', label: '' };

  if (raw === 'daily') {
    return { rule: 'FREQ=DAILY', label: '每天' };
  }
  if (raw === 'weekdays') {
    return { rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', label: '每个工作日' };
  }
  if (raw === 'course_days') {
    const days = [...new Set(courseWeekdays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
    if (days.length > 0) {
      const byday = days.map((d) => DAY_TOKENS[d]).join(',');
      const zhNames = ['日', '一', '二', '三', '四', '五', '六'];
      return {
        rule: `FREQ=WEEKLY;BYDAY=${byday}`,
        label: `每周上课日（周${days.map((d) => zhNames[d]).join('/')}）`,
      };
    }
    return { rule: 'FREQ=WEEKLY', label: '每周' };
  }
  if (raw === 'weekly') {
    const dt = parseYmdToNoon(dateYmd);
    if (dt) {
      const token = DAY_TOKENS[dt.getDay()];
      const zhNames = ['日', '一', '二', '三', '四', '五', '六'];
      return { rule: `FREQ=WEEKLY;BYDAY=${token}`, label: `每周${zhNames[dt.getDay()]}` };
    }
    return { rule: 'FREQ=WEEKLY', label: '每周' };
  }
  if (raw === 'biweekly') {
    const dt = parseYmdToNoon(dateYmd);
    if (dt) {
      const token = DAY_TOKENS[dt.getDay()];
      return { rule: `FREQ=WEEKLY;INTERVAL=2;BYDAY=${token}`, label: '每两周' };
    }
    return { rule: 'FREQ=WEEKLY;INTERVAL=2', label: '每两周' };
  }

  // Validate raw RFC 5545 RRULE string (e.g. FREQ=WEEKLY;BYDAY=MO,WE,FR)
  if (/^FREQ=/i.test(raw)) {
    const upper = raw.toUpperCase();
    rrulestr(upper); // Throws if invalid
    return { rule: upper, label: describeRecurrenceRule(upper) };
  }

  return { rule: '', label: '' };
}

function describeRecurrenceRule(ruleStr) {
  const s = String(ruleStr || '').trim().toUpperCase();
  if (!s) return '';
  if (s === 'FREQ=DAILY') return '每天';
  if (s === 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR') return '每个工作日';
  const mByDay = s.match(/FREQ=WEEKLY(?:;INTERVAL=(\d+))?;BYDAY=([A-Z,]+)/);
  if (mByDay) {
    const interval = Number(mByDay[1] || 1);
    const map = { SU: '日', MO: '一', TU: '二', WE: '三', TH: '四', FR: '五', SA: '六' };
    const daysZh = mByDay[2].split(',').map((t) => map[t] || t).join('/');
    return interval === 2 ? `每两周（周${daysZh}）` : `每周${daysZh}`;
  }
  if (s.includes('INTERVAL=2') && s.includes('FREQ=WEEKLY')) return '每两周';
  if (s.startsWith('FREQ=WEEKLY')) return '每周';
  if (s.startsWith('FREQ=MONTHLY')) return '每月';
  return '循环任务';
}

/**
 * Computes the next YYYY-MM-DD occurrence strictly after `anchorDateYmd` using `rrule`.
 */
function computeNextRecurrenceDate(ruleStr, anchorDateYmd) {
  const clean = String(ruleStr || '').trim().toUpperCase();
  if (!clean) return null;
  const anchor = parseYmdToNoon(anchorDateYmd) || new Date();
  const dtstart = new Date(Date.UTC(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), 9, 0, 0));
  const after = new Date(Date.UTC(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), 23, 59, 59));
  try {
    const parsedOpts = RRule.parseString(clean);
    const rule = new RRule({
      ...parsedOpts,
      dtstart,
    });
    const nextDt = rule.after(after, false);
    if (!nextDt) return null;
    return `${nextDt.getUTCFullYear()}-${String(nextDt.getUTCMonth() + 1).padStart(2, '0')}-${String(nextDt.getUTCDate()).padStart(2, '0')}`;
  } catch {
    return null;
  }
}

/**
 * Bilingual (zh + en) TickTick-style smart quick-add input parser.
 * Extracts:
 *  - #tags and task category (#作业, #刷题, #错题, #模考, #笔记, #预习)
 *  - !priority (!1 / !必做 / !must, !2 / !尽量 / !should, !3 / !紧急杂项, !4 / !选做 / !could)
 *  - ~recurrence (~每天, ~工作日, ~每周, ~上课日, ~每两周)
 *  - Duration (45m, 45min, 45分钟, 1.5h, 1.5小时)
 *  - Time range or start time (19:00-20:30, 19:30)
 *  - Relative/explicit date & deadline (今天, 明天, 后天, 周五, 下周一, 12-15, DDL 12-20 / 周五截止)
 *  - Matched course from timetable courses list
 */
function parseSmartTaskInput(rawText, { baseDate, courses = [] } = {}) {
  let working = String(rawText || '').trim();
  const anchorYmd = /^\d{4}-\d{2}-\d{2}$/.test(String(baseDate || '')) ? String(baseDate) : formatYmd(new Date());
  const anchorDt = parseYmdToNoon(anchorYmd) || new Date();

  const tokens = [];
  const tags = [];
  let category = null;
  let priorityTier = null;
  let isUrgent = null;
  let durationMinutes = null;
  let date = null;
  let scopeBucket = null;
  let deadline = null;
  let startTime = null;
  let endTime = null;
  let location = '';
  let reminderMinutesBefore = null;
  let reminderAt = null;
  let recurrencePreset = null;
  let matchedCourse = null;
  let repeatCount = 1;

  // 1. Extract #tags
  working = working.replace(/(^|\s)#([\u4e00-\u9fa5A-Za-z0-9_-]{1,24})/g, (_m, lead, tag) => {
    const cleanTag = tag.trim();
    if (!tags.includes(cleanTag)) tags.push(cleanTag);
    const low = cleanTag.toLowerCase();
    if (/^(作业|hw|homework|worksheet)$/.test(low)) category = 'homework';
    else if (/^(刷题|练习|pastpaper|independent|专项)$/.test(low)) category = 'independent';
    else if (/^(错题|复习|cue|review)$/.test(low)) category = 'cue-review';
    else if (/^(模考|考试|quiz|mock|exam)$/.test(low)) category = 'exam';
    tokens.push({ kind: 'tag', label: `#${cleanTag}` });
    return lead;
  });

  // 2. Extract !priority
  working = working.replace(/(^|\s)[!！](p?[1-4]|必做|must|high|重要|尽量|should|med|medium|紧急|选做|could|low)(?=\s|$)/gi, (_m, lead, pRaw) => {
    const p = pRaw.toLowerCase();
    if (['1', 'p1', '必做', 'must', 'high', '紧急'].includes(p)) {
      priorityTier = 'must';
      isUrgent = true;
      scopeBucket = 'today';
      tokens.push({ kind: 'priority', label: 'P1 重要且紧急 · 必做' });
    } else if (['2', 'p2', '重要', '尽量', 'should', 'med', 'medium'].includes(p)) {
      priorityTier = 'should';
      isUrgent = false;
      tokens.push({ kind: 'priority', label: 'P2 重要不紧急 · 尽量' });
    } else if (['3', 'p3'].includes(p)) {
      priorityTier = 'could';
      isUrgent = true;
      tokens.push({ kind: 'priority', label: 'P3 紧急不重要' });
    } else {
      priorityTier = 'could';
      isUrgent = false;
      tokens.push({ kind: 'priority', label: 'P4 选做' });
    }
    return lead;
  });

  // 3. Extract ~recurrence
  working = working.replace(/(^|\s)[~～](每天|每日|daily|工作日|weekdays|上课日|每节课|每周|weekly|每两周|隔周|biweekly)(?=\s|$)/gi, (_m, lead, recRaw) => {
    const r = recRaw.toLowerCase();
    if (['每天', '每日', 'daily'].includes(r)) recurrencePreset = 'daily';
    else if (['工作日', 'weekdays'].includes(r)) recurrencePreset = 'weekdays';
    else if (['上课日', '每节课'].includes(r)) recurrencePreset = 'course_days';
    else if (['每两周', '隔周', 'biweekly'].includes(r)) recurrencePreset = 'biweekly';
    else recurrencePreset = 'weekly';
    tokens.push({ kind: 'recurrence', label: `↻ ${recRaw}` });
    return lead;
  });

  // 3b. Extract location (e.g. 位置：办公室302 / 位置 办公室302 / 地点:图书馆4F / @办公室302 / location: Room 204)
  working = working.replace(/(^|\s)(?:位置|地点|location)\s*[:：]?\s*([^\s,，。;；!！#]+(?:\s+[A-Za-z0-9#楼层室房间厅号-]{1,12})?)/i, (_m, lead, locRaw) => {
    const cleanLoc = String(locRaw || '').trim().slice(0, 80);
    if (cleanLoc) {
      location = cleanLoc;
      tokens.push({ kind: 'location', label: `📍 ${cleanLoc}` });
      return lead;
    }
    return _m;
  });
  if (!location) {
    working = working.replace(/(^|\s)@([\u4e00-\u9fa5A-Za-z0-9_.\-/]{1,40})(?=\s|$)/g, (_m, lead, locRaw) => {
      const cleanLoc = String(locRaw || '').trim();
      if (cleanLoc) {
        location = cleanLoc;
        tokens.push({ kind: 'location', label: `📍 ${cleanLoc}` });
        return lead;
      }
      return _m;
    });
  }

  // 3c. Extract reminder (e.g. 提前15分钟提醒 / 提前半小时提醒 / 提前1小时提醒 / 准时提醒 / 14:00提醒 / remind 15m)
  working = working.replace(/(^|\s)提前\s*(\d+(?:\.\d+)?|半)\s*(分钟|分|小时|h|m)\s*(?:提醒|通知)?(?=\s|$)/i, (_m, lead, numStr, unitStr) => {
    const isHalf = numStr === '半';
    const isHour = /^(小时|h)$/i.test(unitStr);
    const mins = isHalf ? 30 : Math.min(1440, Math.max(0, Math.round(Number(numStr) * (isHour ? 60 : 1))));
    if (Number.isFinite(mins)) {
      reminderMinutesBefore = mins;
      tokens.push({ kind: 'reminder', label: `🔔 提前 ${mins >= 60 && mins % 60 === 0 ? `${mins / 60}小时` : `${mins}分钟`}提醒` });
      return lead;
    }
    return _m;
  });
  if (reminderMinutesBefore === null) {
    working = working.replace(/(^|\s)(?:准时提醒|到点提醒|开始时提醒|remind\s+on\s+time)(?=\s|$)/i, (_m, lead) => {
      reminderMinutesBefore = 0;
      tokens.push({ kind: 'reminder', label: '🔔 准时提醒' });
      return lead;
    });
  }
  if (reminderMinutesBefore === null) {
    working = working.replace(/(^|\s)([01]?\d|2[0-3]):([0-5]\d)\s*(?:提醒|通知)(?=\s|$)/g, (_m, lead, h, m) => {
      reminderAt = `${String(h).padStart(2, '0')}:${m}`;
      tokens.push({ kind: 'reminder', label: `🔔 ${reminderAt} 提醒` });
      return lead;
    });
  }
  if (reminderMinutesBefore === null && !reminderAt) {
    working = working.replace(/(^|\s)remind\s+(\d+)\s*(m|min|h)(?=\s|$)/i, (_m, lead, numStr, unitStr) => {
      const mins = Math.min(1440, Math.max(0, Math.round(Number(numStr) * (unitStr.toLowerCase() === 'h' ? 60 : 1))));
      reminderMinutesBefore = mins;
      tokens.push({ kind: 'reminder', label: `🔔 提前 ${mins}m 提醒` });
      return lead;
    });
  }

  // 4. Extract time range HH:MM-HH:MM (supports 1-digit hour like 9:30-10:30)
  working = working.replace(/(^|\s)([01]?\d|2[0-3]):([0-5]\d)\s*[-–~至到]\s*([01]?\d|2[0-3]):([0-5]\d)(?=\s|$)/g, (_m, lead, h1, m1, h2, m2) => {
    const st = `${String(h1).padStart(2, '0')}:${m1}`;
    const et = `${String(h2).padStart(2, '0')}:${m2}`;
    const sMin = hhmmToMin(st);
    const eMin = hhmmToMin(et);
    if (sMin !== null && eMin !== null && eMin > sMin) {
      startTime = st;
      endTime = et;
      durationMinutes = eMin - sMin;
      scopeBucket = scopeBucket || 'today';
      tokens.push({ kind: 'time', label: `${st}–${et} (${durationMinutes}m)` });
      return lead;
    }
    return _m;
  });

  // 5. Extract standalone start time HH:MM or Chinese time like 下午3点半 / 15点20 / 上午9点
  if (!startTime) {
    working = working.replace(/(^|\s)([01]?\d|2[0-3]):([0-5]\d)(?=\s|$|[\u4e00-\u9fa5])/g, (_m, lead, h, m) => {
      startTime = `${String(h).padStart(2, '0')}:${m}`;
      scopeBucket = scopeBucket || 'today';
      tokens.push({ kind: 'time', label: `${startTime} 开始` });
      return lead;
    });
  }
  if (!startTime) {
    working = working.replace(/(^|\s)(上午|早上|中午|下午|晚上|今晚)?(\d{1,2})点(?:(\d{1,2})分?|半)?(?=\s|$|[\u4e00-\u9fa5])/g, (_m, lead, period, hStr, mStr) => {
      let h = Number(hStr);
      if (!Number.isInteger(h) || h < 0 || h > 23) return _m;
      if ((period === '下午' || period === '晚上' || period === '今晚') && h >= 1 && h <= 11) h += 12;
      if (period === '中午' && h >= 1 && h <= 3) h += 12;
      const m = _m.includes('半') ? 30 : (mStr ? Number(mStr) : 0);
      if (!Number.isInteger(m) || m < 0 || m > 59) return _m;
      startTime = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      scopeBucket = scopeBucket || 'today';
      tokens.push({ kind: 'time', label: `${startTime} 开始` });
      return lead;
    });
  }

  // 6. Extract duration (e.g. 45m, 45min, 45分钟, 1.5h, 1.5小时)
  if (durationMinutes === null) {
    working = working.replace(/(^|\s)(\d+(?:\.\d+)?)\s*(分钟|mins?|m|小时|hrs?|h)(?=\s|$)/i, (_m, lead, numStr, unitStr) => {
      const val = Number(numStr);
      if (!Number.isFinite(val) || val <= 0) return _m;
      const isHour = /^(小时|hrs?|h)$/i.test(unitStr);
      const mins = Math.min(360, Math.max(5, Math.round(isHour ? val * 60 : val)));
      durationMinutes = mins;
      tokens.push({ kind: 'duration', label: `预计 ${mins}m` });
      return lead;
    });
  }

  // 6b. Extract repeat/set count (e.g. ×2, *3, x2, 刷2套, 做两份, 3篇)
  working = working.replace(/(^|\s)[×x*]\s*([2-9]|10)(?=\s|$)/i, (_m, lead, numStr) => {
    const n = Number(numStr);
    if (Number.isInteger(n) && n >= 2 && n <= 10) {
      repeatCount = n;
      tokens.push({ kind: 'repeat', label: `×${n} 份` });
      return lead;
    }
    return _m;
  });
  if (repeatCount === 1) {
    const cnMap = { 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    const qtyMatch = working.match(/(?:刷|做|写|完成|背|复习)?\s*([2-9]|10|[两二三四五六七八九])\s*(套|份|篇|张|组|卷)/);
    if (qtyMatch) {
      const n = cnMap[qtyMatch[1]] || Number(qtyMatch[1]);
      if (Number.isInteger(n) && n >= 2 && n <= 10) {
        repeatCount = n;
        tokens.push({ kind: 'repeat', label: `×${n} ${qtyMatch[2]}` });
      }
    }
  }

  // Helper to resolve weekday token to YYYY-MM-DD
  const resolveWeekday = (dayChar, forceNextWeek = false) => {
    const map = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
    const targetDow = map[String(dayChar).toLowerCase()];
    if (targetDow === undefined) return null;
    const curDow = anchorDt.getDay();
    let diff = targetDow - curDow;
    if (forceNextWeek) {
      diff += diff <= 0 ? 7 + 7 : 7;
      // Standard Chinese "下周X": relative to Monday-based week
      const daysSinceMon = (curDow + 6) % 7;
      const targetFromMon = (targetDow + 6) % 7;
      diff = (7 - daysSinceMon) + targetFromMon;
    } else if (diff < 0) {
      diff += 7;
    }
    return addDaysYmd(anchorYmd, diff);
  };

  // 7. Extract deadline expressions (e.g., DDL 2026-12-12, DDL 12-12, 周五截止, 明天交)
  working = working.replace(/(?:^|\s)(?:ddl|due)\s*[:：]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[-/.]\d{1,2})/i, (_m, dRaw) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dRaw)) {
      deadline = dRaw;
    } else {
      const [mm, dd] = dRaw.split(/[-/.]/).map(Number);
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        deadline = `${anchorDt.getFullYear()}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      }
    }
    if (deadline) tokens.push({ kind: 'deadline', label: `DDL ${deadline}` });
    return ' ';
  });

  working = working.replace(/(^|\s)(明天|后天|(?:下)?(?:周|星期)[一二三四五六日天])(?:截止|前交|交)(?=\s|$)/g, (_m, lead, whenStr) => {
    let resolved = null;
    if (whenStr === '明天') resolved = addDaysYmd(anchorYmd, 1);
    else if (whenStr === '后天') resolved = addDaysYmd(anchorYmd, 2);
    else {
      const isNext = whenStr.startsWith('下');
      const ch = whenStr.slice(-1);
      resolved = resolveWeekday(ch, isNext);
    }
    if (resolved) {
      deadline = resolved;
      tokens.push({ kind: 'deadline', label: `DDL ${deadline}` });
      return lead;
    }
    return _m;
  });

  // 8. Extract scheduled date (今天/今晚/明天/后天/周X/下周X/YYYY-MM-DD/M月D日)
  working = working.replace(/(^|\s)(\d{4}-\d{2}-\d{2})(?=\s|$)/, (_m, lead, ymd) => {
    date = ymd;
    scopeBucket = 'today';
    tokens.push({ kind: 'date', label: `日期 ${ymd}` });
    return lead;
  });

  if (!date) {
    working = working.replace(/(^|\s)(\d{1,2})月(\d{1,2})[日号](?=\s|$)/, (_m, lead, mm, dd) => {
      const mNum = Number(mm);
      const dNum = Number(dd);
      if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
        date = `${anchorDt.getFullYear()}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
        scopeBucket = 'today';
        tokens.push({ kind: 'date', label: `日期 ${date}` });
        return lead;
      }
      return _m;
    });
  }

  if (!date) {
    working = working.replace(/(^|\s)(今天|今晚|今日|today|tonight|明天|明早|明晚|tomorrow|tmr|后天|(?:下)?(?:周|星期|礼拜)[一二三四五六日天])(?=\s|$)/i, (_m, lead, kw) => {
      const low = kw.toLowerCase();
      if (['今天', '今晚', '今日', 'today', 'tonight'].includes(low)) {
        date = anchorYmd;
      } else if (['明天', '明早', '明晚', 'tomorrow', 'tmr'].includes(low)) {
        date = addDaysYmd(anchorYmd, 1);
      } else if (low === '后天') {
        date = addDaysYmd(anchorYmd, 2);
      } else {
        const isNext = kw.startsWith('下');
        date = resolveWeekday(kw.slice(-1), isNext);
      }
      if (date) {
        scopeBucket = 'today';
        tokens.push({ kind: 'date', label: `${kw} (${date})` });
        return lead;
      }
      return _m;
    });
  }

  const cleanTitle = working.replace(/\s+/g, ' ').trim();

  // 9. Match against user's real courses (non-destructive: keeps course name in title so task stays readable!)
  const haystack = `${cleanTitle} ${rawText}`.toLowerCase();
  if (Array.isArray(courses) && courses.length > 0) {
    // Prefer exact shortName or full course name match first
    for (const c of courses) {
      if (c.isSelfStudy || c.isActivity) continue;
      const sn = String(c.shortName || '').trim().toLowerCase();
      const fn = String(c.name || '').trim().toLowerCase();
      const cs = String(c.cueSubject || '').trim().toLowerCase();
      if (
        (sn && sn.length >= 2 && haystack.includes(sn)) ||
        (fn && haystack.includes(fn)) ||
        (cs && cs.length >= 3 && haystack.includes(cs))
      ) {
        matchedCourse = c;
        break;
      }
    }
    if (!matchedCourse) {
      for (const entry of SUBJECT_ALIAS_HINTS) {
        const hitKw = entry.keywords.some((kw) => {
          if (kw.length <= 2 && /^[a-z0-9]+$/i.test(kw)) {
            return new RegExp(`(^|[^a-z0-9])${kw}([^a-z0-9]|$)`, 'i').test(haystack);
          }
          return haystack.includes(kw);
        });
        if (hitKw) {
          matchedCourse = courses.find(
            (c) =>
              c.cueSubject.toLowerCase() === entry.canonical.toLowerCase() ||
              c.name.toLowerCase().includes(entry.canonical.toLowerCase()),
          ) || null;
          if (matchedCourse) break;
        }
      }
    }
    if (matchedCourse) {
      tokens.push({ kind: 'course', label: `课程 · ${matchedCourse.shortName}`, color: matchedCourse.color });
    }
  }

  // Infer category from title keywords if not explicitly tagged
  if (!category) {
    if (/(作业|worksheet|homework|workbook|练习册)/i.test(cleanTitle)) category = 'homework';
    else if (/(错题|cue|间隔复习|复盘卡片)/i.test(cleanTitle)) category = 'cue-review';
    else if (/(模考|mock|past\s*paper\s*限时|测验|quiz)/i.test(cleanTitle)) category = 'exam';
    else if (/(刷题|past\s*paper|大题|专题|独立解题)/i.test(cleanTitle)) category = 'independent';
  }

  const rec = recurrencePreset
    ? buildRecurrenceRule(recurrencePreset, {
        dateYmd: date || anchorYmd,
        courseWeekdays: matchedCourse?.weekdays || [],
      })
    : { rule: '', label: '' };

  return {
    cleanTitle: cleanTitle || String(rawText || '').trim(),
    date,
    scopeBucket,
    priorityTier,
    isUrgent,
    category,
    durationMinutes,
    repeatCount,
    deadline,
    startTime,
    endTime,
    location: location || null,
    reminderMinutesBefore,
    reminderAt,
    tags,
    recurrenceRule: rec.rule,
    recurrenceLabel: rec.label,
    matchedCourse: matchedCourse
      ? {
          courseId: matchedCourse.courseId,
          courseName: matchedCourse.shortName,
          courseColor: matchedCourse.color,
          subject: matchedCourse.cueSubject || matchedCourse.shortName,
        }
      : null,
    tokens,
  };
}

module.exports = {
  resolveCueSubjectForCourse,
  deriveShortCourseName,
  buildTimetableTaskContext,
  buildRecurrenceRule,
  describeRecurrenceRule,
  computeNextRecurrenceDate,
  parseSmartTaskInput,
  hhmmToMin,
  minToHhmm,
  addDaysYmd,
};
