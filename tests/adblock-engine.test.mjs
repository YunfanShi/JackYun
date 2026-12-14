import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import * as adblockEngine from '../overlays/companion-extension/adblock-engine.mjs';
import * as vpnDiagnostics from '../overlays/companion-extension/vpn-diagnostics.mjs';

const {
  ADBLOCK_ALL_RULESETS,
  ADBLOCK_CUSTOM_RULE_START,
  ADBLOCK_MAX_CUSTOM_DNR,
  parseAbpNetworkRules,
} = adblockEngine;

test('parseAbpNetworkRules parses domain blocks, allowlists, modifiers, and skips comments/cosmetic rules', () => {
  const rulesText = [
    '! Comment line',
    '[Adblock Plus 2.0]',
    'example.com##.ad-banner',
    'example.com#@#.allowed-banner',
    'example.com#?#.extended-ad',
    '/regex-rule/',
    '||ads.example.com^',
    '||ads.example.com^', // duplicate should be skipped
    '@@||cdn.good.org^$script,image,third-party',
    '||tracker.net^$1p,xmlhttprequest,domain=news.com|blog.org|~excluded.org',
    '||doubleclick.net/pagead/$important',
    '||unsupported.example.com^$csp=script-src',
  ].join('\n');

  const rules = parseAbpNetworkRules(rulesText);
  assert.equal(rules.length, 4);

  assert.equal(rules[0].id, ADBLOCK_CUSTOM_RULE_START);
  assert.equal(rules[0].priority, 10);
  assert.equal(rules[0].action.type, 'block');
  assert.deepEqual(rules[0].condition.requestDomains, ['ads.example.com']);

  assert.equal(rules[1].id, ADBLOCK_CUSTOM_RULE_START + 1);
  assert.equal(rules[1].priority, 50);
  assert.equal(rules[1].action.type, 'allow');
  assert.deepEqual(rules[1].condition.requestDomains, ['cdn.good.org']);
  assert.equal(rules[1].condition.domainType, 'thirdParty');
  assert.deepEqual(rules[1].condition.resourceTypes, ['script', 'image']);

  assert.equal(rules[2].action.type, 'block');
  assert.equal(rules[2].condition.domainType, 'firstParty');
  assert.deepEqual(rules[2].condition.resourceTypes, ['xmlhttprequest']);
  assert.deepEqual(rules[2].condition.initiatorDomains, ['news.com', 'blog.org']);

  assert.equal(rules[3].action.type, 'block');
  assert.equal(rules[3].condition.urlFilter, '||doubleclick.net/pagead/');
});

test('parseAbpNetworkRules enforces ADBLOCK_MAX_CUSTOM_DNR cap and exports all 5 rulesets', () => {
  assert.equal(ADBLOCK_ALL_RULESETS.length, 5);
  const lines = Array.from({ length: ADBLOCK_MAX_CUSTOM_DNR + 50 }, (_, i) => `||ad-${i}.example.com^`).join('\n');
  const rules = parseAbpNetworkRules(lines);
  assert.equal(rules.length, ADBLOCK_MAX_CUSTOM_DNR);
  assert.equal(rules[0].id, ADBLOCK_CUSTOM_RULE_START);
  assert.equal(rules.at(-1).id, ADBLOCK_CUSTOM_RULE_START + ADBLOCK_MAX_CUSTOM_DNR - 1);
});

test('Companion ADBLOCK_PAUSE_SITE_ONCE pauses a site for the current session without modifying permanent allowlist', async () => {
  const source = (await readFile(new URL('../overlays/companion-extension/background.js', import.meta.url), 'utf8'))
    .replace(/^\s*import\s[\s\S]*?;\s*/gm, '');

  const localStore = {};
  const sessionStore = {};
  let dynamicRules = [];
  let sessionRules = [];
  let onMessageHandler = null;
  const noopEvent = { addListener() {} };
  const id = 'a'.repeat(32);

  const chrome = {
    runtime: {
      id,
      getManifest: () => ({ version: '2.5.0' }),
      getURL: (p) => `chrome-extension://${id}/${p}`,
      onInstalled: noopEvent,
      onStartup: noopEvent,
      onMessage: { addListener(fn) { onMessageHandler = fn; } },
    },
    storage: {
      local: {
        async get(keys) {
          const list = Array.isArray(keys) ? keys : [keys];
          return structuredClone(Object.fromEntries(list.filter((k) => k in localStore).map((k) => [k, localStore[k]])));
        },
        async set(values) { Object.assign(localStore, structuredClone(values)); },
        async remove(keys) { for (const k of (Array.isArray(keys) ? keys : [keys])) delete localStore[k]; },
      },
      session: {
        async get(keys) {
          const list = Array.isArray(keys) ? keys : [keys];
          return structuredClone(Object.fromEntries(list.filter((k) => k in sessionStore).map((k) => [k, sessionStore[k]])));
        },
        async set(values) { Object.assign(sessionStore, structuredClone(values)); },
        async remove(keys) { for (const k of (Array.isArray(keys) ? keys : [keys])) delete sessionStore[k]; },
      },
    },
    declarativeNetRequest: {
      async updateEnabledRulesets() {},
      async getDynamicRules() { return structuredClone(dynamicRules); },
      async updateDynamicRules({ removeRuleIds = [], addRules = [] }) {
        const removeSet = new Set(removeRuleIds);
        dynamicRules = dynamicRules.filter((r) => !removeSet.has(r.id)).concat(structuredClone(addRules));
      },
      async getSessionRules() { return structuredClone(sessionRules); },
      async updateSessionRules({ removeRuleIds = [], addRules = [] }) {
        const removeSet = new Set(removeRuleIds);
        sessionRules = sessionRules.filter((r) => !removeSet.has(r.id)).concat(structuredClone(addRules));
      },
    },
    alarms: { onAlarm: noopEvent, create() {} },
    tabs: { onActivated: noopEvent, onUpdated: noopEvent, onRemoved: noopEvent, async query() { return []; } },
    idle: { onStateChanged: noopEvent },
  };

  vm.runInNewContext(source, {
    ...adblockEngine,
    ...vpnDiagnostics,
    chrome,
    URL,
    crypto: webcrypto,
    AbortSignal,
    TextEncoder,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    navigator: { userAgent: 'Chrome', platform: 'Mac' },
    fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });

  const popup = { id, url: `chrome-extension://${id}/popup.html` };
  const send = (message) => new Promise((resolve) => onMessageHandler(message, popup, resolve));

  // 1. Pause site once (session-only)
  const paused = await send({ type: 'ADBLOCK_PAUSE_SITE_ONCE', hostname: 'https://www.news-site.org/article/1' });
  assert.equal(paused.ok, true, paused.error);
  assert.equal(paused.result.hostname, 'news-site.org');
  assert.deepEqual([...paused.result.tempAllowlist], ['news-site.org']);

  const statePaused = await send({ type: 'ADBLOCK_GET_SITE_STATE', hostname: 'news-site.org' });
  assert.equal(statePaused.ok, true);
  assert.equal(statePaused.result.tempPaused, true);
  assert.equal(statePaused.result.allowlisted, false);
  assert.equal(statePaused.result.active, false);
  assert.ok(sessionRules.some((r) => r.action?.type === 'allow' && r.condition?.initiatorDomains?.includes('news-site.org')));

  // 2. Resume temporary pause
  const resumed = await send({ type: 'ADBLOCK_RESUME_SITE_TEMP', hostname: 'news-site.org' });
  assert.equal(resumed.ok, true);
  assert.deepEqual([...resumed.result.tempAllowlist], []);
  const stateResumed = await send({ type: 'ADBLOCK_GET_SITE_STATE', hostname: 'news-site.org' });
  assert.equal(stateResumed.result.tempPaused, false);
  assert.equal(stateResumed.result.allowlisted, false);
  assert.equal(stateResumed.result.active, true);

  // 3. Permanent allowlist
  const perm = await send({ type: 'ADBLOCK_ALLOW_SITE_PERMANENT', hostname: 'news-site.org' });
  assert.equal(perm.ok, true);
  const statePerm = await send({ type: 'ADBLOCK_GET_SITE_STATE', hostname: 'news-site.org' });
  assert.equal(statePerm.result.allowlisted, true);
  assert.equal(statePerm.result.tempPaused, false);
  assert.equal(statePerm.result.active, false);
});
