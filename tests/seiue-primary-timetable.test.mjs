import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { openFocusDb } = require('../src/focus-db.cjs');
const {
  convertSeiueLessonsToTimetableEntries,
  buildCanonicalBaselineLessons,
  getPrimaryTimetableMeta,
  setPrimaryTimetable,
  confirmLessonAsBaseline,
  syncSeiueToTimetable,
  handleSeiueApi,
} = require('../src/seiue-api.cjs');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'jackyun-primary-tt-'));
}

function makeLesson({ id, date, start = '14:00', end = '14:40', subject = 'AS计算机科学 AS Computer Science', teacher = 'Mr. Regular', location = 'B302', adjustment, originalTeacher, originalSubject, originalRoom }) {
  return {
    id,
    title: subject,
    subject,
    date,
    start,
    end,
    location,
    teacher,
    adjustment,
    originalTeacher,
    originalSubject,
    originalRoom,
  };
}

function currentMondayYmd() {
  const shanghai = new Date(Date.now() + 8 * 3600 * 1000);
  const day = new Date(Date.UTC(shanghai.getUTCFullYear(), shanghai.getUTCMonth(), shanghai.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

function addDaysYmd(ymd, days) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

test('convertSeiueLessonsToTimetableEntries prefers originalTeacher/originalRoom/originalSubject when lesson is adjusted', () => {
  const existing = [
    {
      id: 'tt-1',
      dayOfWeek: 1,
      startTime: '14:00',
      endTime: '14:40',
      subject: 'AS计算机科学 AS Computer Science',
      teacher: 'Mr. Regular',
      room: 'B302',
      color: '#3b82f6',
      focusPolicy: 'exempt',
      notes: 'synced-from-seiue',
    },
  ];
  const entries = convertSeiueLessonsToTimetableEntries(
    [
      makeLesson({
        id: 'l-adj-1',
        date: '2026-12-14', // Monday
        teacher: 'Ms. Sub',
        location: 'C105',
        adjustment: '临时换老师',
        originalTeacher: 'Mr. Regular',
        originalRoom: 'B302',
      }),
    ],
    existing,
  );
  assert.equal(entries.length, 1);
  assert.equal(entries[0].teacher, 'Mr. Regular');
  assert.equal(entries[0].room, 'B302');
  assert.equal(entries[0].notes, 'synced-from-seiue');
});

test('auto multi-week majority prevents last week substitute from causing false 换老师 when returning to regular teacher', async () => {
  const dir = makeTempDir();
  try {
    const thisMon = currentMondayYmd();
    const prevMon = addDaysYmd(thisMon, -7);
    const twoWeeksAgoMon = addDaysYmd(thisMon, -14);

    // Seed store with 2 normal weeks (Mr. Regular) and 1 substitute week (Ms. Sub)
    const storePath = path.join(dir, 'seiue-store.json');
    const accountId = 'seiue_test1';
    fs.writeFileSync(
      storePath,
      JSON.stringify({
        version: 1,
        accounts: [
          {
            id: accountId,
            displayName: 'Test SEIUE',
            schoolSite: 'https://chalk-c3.seiue.com/',
            schoolId: '1',
            reflectionId: '100',
            role: 'student',
            expiresAt: new Date(Date.now() + 86400_000).toISOString(),
            updatedAt: new Date().toISOString(),
            encryptedCredentials: '',
          },
        ],
        snapshots: {
          [`${accountId}:${twoWeeksAgoMon}`]: {
            week: twoWeeksAgoMon,
            lessons: [makeLesson({ id: 'w1', date: twoWeeksAgoMon, teacher: 'Mr. Regular' })],
            todos: [],
            calendar: [],
            syncedAt: new Date(Date.now() - 14 * 86400_000).toISOString(),
          },
          [`${accountId}:${prevMon}`]: {
            week: prevMon,
            lessons: [makeLesson({ id: 'w2', date: prevMon, teacher: 'Ms. Sub', adjustment: '代课' })],
            todos: [],
            calendar: [],
            syncedAt: new Date(Date.now() - 7 * 86400_000).toISOString(),
          },
          [`${accountId}:${thisMon}`]: {
            week: thisMon,
            lessons: [makeLesson({ id: 'w3', date: thisMon, teacher: 'Mr. Regular' })],
            todos: [],
            calendar: [],
            syncedAt: new Date().toISOString(),
          },
        },
        slotChanges: {},
      }),
    );

    const store = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    const canonical = buildCanonicalBaselineLessons(store, accountId, []);
    assert.equal(canonical.length, 1);
    assert.equal(canonical[0].teacher, 'Mr. Regular');

    // Syncing this week (back to Mr. Regular) produces baseline Mr. Regular and zero false overrides
    const res = await syncSeiueToTimetable(dir, { accountId, week: thisMon });
    assert.equal(res.entries.length, 1);
    assert.equal(res.entries[0].teacher, 'Mr. Regular');
    const db = openFocusDb(dir);
    assert.equal(db.listOverrides(thisMon).length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('locking a normal SEIUE week as Primary Timetable prevents substitute week from overwriting baseline and detects real 换老师', async () => {
  const dir = makeTempDir();
  try {
    const thisMon = currentMondayYmd();
    const normalMon = addDaysYmd(thisMon, -14);
    const accountId = 'seiue_test2';
    const storePath = path.join(dir, 'seiue-store.json');

    // Suppose last week's substitute polluted timetable_entries initially
    const db = openFocusDb(dir);
    db.replaceTimetable([
      {
        dayOfWeek: 1,
        startTime: '14:00',
        endTime: '14:40',
        subject: 'AS计算机科学 AS Computer Science',
        teacher: 'Ms. Sub',
        room: 'B302',
        notes: 'synced-from-seiue',
      },
    ]);
    const pollutedId = db.listTimetable()[0].id;
    db.setOverride({
      dateYmd: thisMon,
      entryId: pollutedId,
      subject: 'AS计算机科学 AS Computer Science',
      teacher: 'Mr. Regular',
      room: 'B302',
      changeKind: 'teacher',
      changeLabel: '换老师',
      changeSummary: '换老师：Ms. Sub → Mr. Regular',
      originalTeacher: 'Ms. Sub',
    });
    assert.equal(db.listOverrides(thisMon).length, 1);

    fs.writeFileSync(
      storePath,
      JSON.stringify({
        version: 1,
        accounts: [
          {
            id: accountId,
            displayName: 'Test SEIUE',
            schoolSite: 'https://chalk-c3.seiue.com/',
            schoolId: '1',
            reflectionId: '100',
            role: 'student',
            expiresAt: new Date(Date.now() + 86400_000).toISOString(),
            updatedAt: new Date().toISOString(),
            encryptedCredentials: '',
          },
        ],
        snapshots: {
          [`${accountId}:${normalMon}`]: {
            week: normalMon,
            lessons: [makeLesson({ id: 'norm', date: normalMon, teacher: 'Mr. Regular' })],
            todos: [],
            calendar: [],
            syncedAt: new Date(Date.now() - 14 * 86400_000).toISOString(),
          },
          [`${accountId}:${thisMon}`]: {
            week: thisMon,
            lessons: [makeLesson({ id: 'cur', date: thisMon, teacher: 'Mr. Regular' })],
            todos: [],
            calendar: [],
            syncedAt: new Date().toISOString(),
          },
        },
        slotChanges: {
          [`${accountId}:${thisMon}|14:00|14:40`]: {
            date: thisMon,
            start: '14:00',
            end: '14:40',
            changeKind: 'teacher',
            changeLabel: '换老师',
            changeSummary: '换老师：Ms. Sub → Mr. Regular',
          },
        },
      }),
    );

    // User locks normalMon as Primary Timetable -> clears false override immediately!
    const lockedRes = await setPrimaryTimetable(dir, {
      source: 'seiue-week',
      accountId,
      week: normalMon,
    });
    assert.equal(lockedRes.primaryTimetable.locked, true);
    assert.equal(lockedRes.primaryTimetable.baselineWeek, normalMon);
    assert.equal(lockedRes.entries[0].teacher, 'Mr. Regular');
    assert.equal(db.listOverrides(thisMon).length, 0);

    // Now simulate syncing a future substitute week while locked -> baseline stays Mr. Regular, override marks Ms. Sub2
    const nextMon = addDaysYmd(thisMon, 7);
    const syncRes = await syncSeiueToTimetable(dir, {
      accountId,
      week: nextMon,
      lessons: [makeLesson({ id: 'sub2', date: nextMon, teacher: 'Ms. Sub2' })],
    });
    assert.equal(syncRes.keptPrimaryLocked, true);
    assert.equal(db.listTimetable()[0].teacher, 'Mr. Regular');
    const overridesNext = db.listOverrides(nextMon);
    assert.equal(overridesNext.length, 1);
    assert.equal(overridesNext[0].changeKind, 'teacher');
    assert.equal(overridesNext[0].changeSummary, '换老师：Mr. Regular → Ms. Sub2');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('confirmLessonAsBaseline updates baseline teacher/room and clears false 换老师 badge immediately', () => {
  const dir = makeTempDir();
  try {
    const thisMon = currentMondayYmd();
    const db = openFocusDb(dir);
    db.replaceTimetable([
      {
        dayOfWeek: 1,
        startTime: '14:00',
        endTime: '14:40',
        subject: 'AS计算机科学 AS Computer Science',
        teacher: 'Ms. OldSub',
        room: 'B302',
        notes: 'synced-from-seiue',
      },
    ]);
    const entry = db.listTimetable()[0];
    db.setOverride({
      dateYmd: thisMon,
      entryId: entry.id,
      subject: 'AS计算机科学 AS Computer Science',
      teacher: 'Mr. Regular',
      room: 'B302',
      changeKind: 'teacher',
      changeLabel: '换老师',
      changeSummary: '换老师：Ms. OldSub → Mr. Regular',
      originalTeacher: 'Ms. OldSub',
    });
    assert.equal(db.listOverrides(thisMon).length, 1);

    const res = confirmLessonAsBaseline(dir, {
      entryId: entry.id,
      dateYmd: thisMon,
      subject: 'AS计算机科学 AS Computer Science',
      teacher: 'Mr. Regular',
      room: 'B302',
    });
    assert.equal(res.entry.teacher, 'Mr. Regular');
    assert.equal(db.listTimetable()[0].teacher, 'Mr. Regular');
    assert.equal(db.listOverrides(thisMon).length, 0);

    const meta = getPrimaryTimetableMeta(dir);
    assert.equal(meta.primaryTimetable.source, 'auto');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
