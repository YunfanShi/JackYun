import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  parseLrc,
  mergeLyricsWithTranslation,
  findActiveLyricLine,
  parseNeteaseHistoryJson,
  parseMediaControlPayload,
} = require('../src/lyrics-api.cjs');

test('parseLrc handles standard timestamps, multi-timestamps, milliseconds, and offset', () => {
  const sample = [
    '[ti:Test Song]',
    '[offset:500]',
    '[00:10.50]First line',
    '[00:20.000][01:05.25]Chorus line',
    '[00:15.00]Second line',
  ].join('\n');

  const parsed = parseLrc(sample);
  assert.equal(parsed.length, 4);
  assert.deepEqual(parsed[0], { timeSec: 10, text: 'First line' });
  assert.deepEqual(parsed[1], { timeSec: 14.5, text: 'Second line' });
  assert.deepEqual(parsed[2], { timeSec: 19.5, text: 'Chorus line' });
  assert.deepEqual(parsed[3], { timeSec: 64.75, text: 'Chorus line' });
});

test('mergeLyricsWithTranslation aligns translated lines within tolerance', () => {
  const main = parseLrc('[00:05.00]Hello world\n[00:12.00]Good night');
  const trans = parseLrc('[00:05.20]你好世界\n[00:12.10]晚安');
  const merged = mergeLyricsWithTranslation(main, trans);

  assert.equal(merged.length, 2);
  assert.equal(merged[0].text, 'Hello world');
  assert.equal(merged[0].translation, '你好世界');
  assert.equal(merged[1].text, 'Good night');
  assert.equal(merged[1].translation, '晚安');
});

test('findActiveLyricLine returns active and upcoming lines accurately', () => {
  const lines = parseLrc('[00:04.00]Line A\n[00:10.00]Line B\n[00:18.00]Line C');

  const beforeStart = findActiveLyricLine(lines, 1.0);
  assert.equal(beforeStart.index, -1);
  assert.equal(beforeStart.current, null);
  assert.equal(beforeStart.next?.text, 'Line A');

  const mid = findActiveLyricLine(lines, 10.5);
  assert.equal(mid.index, 1);
  assert.equal(mid.current?.text, 'Line B');
  assert.equal(mid.next?.text, 'Line C');

  const end = findActiveLyricLine(lines, 30.0);
  assert.equal(end.index, 2);
  assert.equal(end.current?.text, 'Line C');
  assert.equal(end.next, null);
});

test('parseNeteaseHistoryJson extracts latest played track metadata', () => {
  const raw = JSON.stringify([
    {
      time: 1710000000000,
      track: {
        id: 186016,
        name: '晴天',
        artists: [{ name: '周杰伦' }],
        album: { name: '叶惠美' },
        duration: 269000,
      },
    },
  ]);

  const parsed = parseNeteaseHistoryJson(raw);
  assert.deepEqual(parsed, {
    songId: '186016',
    title: '晴天',
    artist: '周杰伦',
    album: '叶惠美',
    durationSec: 269,
    updatedAtMs: 1710000000000,
  });

  assert.equal(parseNeteaseHistoryJson('not-json'), null);
  assert.equal(parseNeteaseHistoryJson('[]'), null);
});

test('parseMediaControlPayload extrapolates live elapsedSec from timestamp and playbackRate', () => {
  const baseMs = 1_750_000_000_000;
  const nowMs = baseMs + 28_500;

  const playing = parseMediaControlPayload(
    {
      bundleIdentifier: 'com.netease.163music',
      title: '在下一个重逢日绽放',
      artist: '鸣潮先约电台',
      playing: true,
      playbackRate: 1,
      elapsedTimeMicros: 10_000_000,
      durationMicros: 107_000_000,
      timestampEpochMicros: baseMs * 1000,
    },
    nowMs,
  );

  assert.ok(playing);
  assert.equal(playing.elapsedSec, 38.5);
  assert.equal(playing.playbackRate, 1);
  assert.equal(playing.durationSec, 107);

  const paused = parseMediaControlPayload(
    {
      bundleIdentifier: 'com.netease.163music',
      title: '在下一个重逢日绽放',
      playing: false,
      playbackRate: 0,
      elapsedTimeMicros: 38_000_000,
      durationMicros: 107_000_000,
      timestampEpochMicros: baseMs * 1000,
    },
    nowMs,
  );
  assert.ok(paused);
  assert.equal(paused.elapsedSec, 38);
  assert.equal(paused.playbackRate, 0);

  const fast = parseMediaControlPayload(
    {
      bundleIdentifier: 'com.netease.163music',
      title: 'Fast Track',
      playing: true,
      playbackRate: 1.5,
      elapsedTime: 10,
      duration: 200,
      timestamp: new Date(baseMs).toISOString(),
    },
    baseMs + 20_000,
  );
  assert.ok(fast);
  assert.equal(fast.elapsedSec, 40);
  assert.equal(fast.playbackRate, 1.5);
});
