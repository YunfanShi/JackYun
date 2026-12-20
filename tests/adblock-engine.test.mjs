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
  ADBLOCK_SAFETY_RULE_START,
  buildSafetyAllowRules,
  buildSiteAllowDnrRules,
  isProtectedSafeDomain,
  parseAbpNetworkRules,
  sanitizeSubscribedRules,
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
  assert.deepEqual(rules[2].condition.excludedInitiatorDomains, ['excluded.org']);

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
  assert.ok(sessionRules.some((r) => r.action?.type === 'allowAllRequests' && r.condition?.requestDomains?.includes('news-site.org')));

  // 2. Resume temporary pause
  const resumed = await send({ type: 'ADBLOCK_RESUME_SITE_TEMP', hostname: 'news-site.org' });
  assert.equal(resumed.ok, true);
  assert.deepEqual([...resumed.result.tempAllowlist], []);
  const stateResumed = await send({ type: 'ADBLOCK_GET_SITE_STATE', hostname: 'news-site.org' });
  assert.equal(stateResumed.result.tempPaused, false);
  assert.equal(stateResumed.result.allowlisted, false);
  assert.equal(stateResumed.result.active, true);

  // 3. Permanent allowlist also emits allowAllRequests + safety allow rule
  const perm = await send({ type: 'ADBLOCK_ALLOW_SITE_PERMANENT', hostname: 'news-site.org' });
  assert.equal(perm.ok, true);
  const statePerm = await send({ type: 'ADBLOCK_GET_SITE_STATE', hostname: 'news-site.org' });
  assert.equal(statePerm.result.allowlisted, true);
  assert.equal(statePerm.result.tempPaused, false);
  assert.equal(statePerm.result.active, false);
  assert.ok(dynamicRules.some((r) => r.id === ADBLOCK_SAFETY_RULE_START && r.priority === 200 && r.condition?.requestDomains?.includes('x.com') && r.condition?.requestDomains?.includes('twimg.com')));
  assert.ok(dynamicRules.some((r) => r.action?.type === 'allowAllRequests' && r.condition?.requestDomains?.includes('news-site.org')));
  assert.ok(dynamicRules.some((r) => r.action?.type === 'allow' && r.condition?.initiatorDomains?.includes('news-site.org')));
});

test('isProtectedSafeDomain, sanitizeSubscribedRules, and parseAbpNetworkRules protect X, CDNs, and CAPTCHA hosts', () => {
  const xHost = 'x.com';
  const twitterHost = 'twitter.com';
  const twimgHost = 'twimg.com';
  const cfChallenge = 'challenges.cloudflare.com';
  const pinCdn = 's.pinimg.com';
  const byteCdn = 'byteoversea.com';
  const absTwimg = `abs.${twimgHost}`;
  const pbsTwimg = `pbs.${twimgHost}`;
  const videoTwimg = `video.${twimgHost}`;
  for (const safe of [xHost, twitterHost, absTwimg, pbsTwimg, videoTwimg, cfChallenge, pinCdn, byteCdn]) {
    assert.equal(isProtectedSafeDomain(safe), true, `Expected ${safe} to be protected`);
  }
  assert.equal(isProtectedSafeDomain('ads.example.com'), false);

  const cosmeticKeep = ['example.com', '##.promo-card'].join('');
  const rawSubscribed = [
    `||${xHost}^`,
    `||${absTwimg}^`,
    `||${cfChallenge}^`,
    `||${pinCdn}^`,
    '||ads.example.com^',
    '@@||cdn.good.org^',
    '##.global-ad-banner',
    [xHost, '##[data-testid=\"placementTracking\"]'].join(''),
    cosmeticKeep,
  ].join('\n');

  const cleaned = sanitizeSubscribedRules(rawSubscribed);
  const lines = cleaned.split('\n').filter(Boolean);
  assert.deepEqual(lines, [
    '||ads.example.com^',
    '@@||cdn.good.org^',
    cosmeticKeep,
  ]);

  const subscribedDnr = parseAbpNetworkRules(cleaned, { startId: 210500, defaultThirdParty: true });
  assert.equal(subscribedDnr.length, 2);
  assert.equal(subscribedDnr[0].id, 210500);
  assert.equal(subscribedDnr[0].condition.domainType, 'thirdParty');
  assert.deepEqual(subscribedDnr[0].condition.requestDomains, ['ads.example.com']);
  assert.equal(subscribedDnr[1].action.type, 'allow');
  assert.equal(subscribedDnr[1].condition.domainType, undefined);

  const customExclusion = parseAbpNetworkRules(`||tracker.net^$domain=~${xHost}|~${twitterHost}`);
  assert.equal(customExclusion.length, 1);
  assert.deepEqual(customExclusion[0].condition.excludedInitiatorDomains, [xHost, twitterHost]);

  const blockedProtected = parseAbpNetworkRules([`||${xHost}^`, `||${absTwimg}/client`, `@@||${xHost}^`].join('\n'));
  assert.equal(blockedProtected.length, 1);
  assert.equal(blockedProtected[0].action.type, 'allow');

  const safety = buildSafetyAllowRules();
  assert.equal(safety.length, 2);
  assert.equal(safety[0].id, ADBLOCK_SAFETY_RULE_START);
  assert.equal(safety[0].priority, 200);
  assert.ok(safety[0].condition.requestDomains.includes(xHost));
  assert.ok(safety[0].condition.requestDomains.includes(twimgHost));
  assert.equal(safety[1].action.type, 'allowAllRequests');

  const siteRules = buildSiteAllowDnrRules('news-site.org', 200010, 110);
  assert.equal(siteRules.length, 2);
  assert.equal(siteRules[0].action.type, 'allowAllRequests');
  assert.deepEqual(siteRules[0].condition.requestDomains, ['news-site.org']);
  assert.equal(siteRules[1].action.type, 'allow');
  assert.deepEqual(siteRules[1].condition.initiatorDomains, ['news-site.org']);
});

test('Static DNR rulesets and content scripts do not break X, twimg, Cloudflare challenges, or React SPAs', async () => {
  const rulesetFiles = [
    'ads-core.json',
    'privacy-strict.json',
    'china-ads.json',
    'annoyances-cookies.json',
    'video-ads.json',
  ];
  const allRules = [];
  const seenIds = new Set();
  for (const file of rulesetFiles) {
    const raw = await readFile(new URL(`../overlays/companion-extension/rules/${file}`, import.meta.url), 'utf8');
    const parsed = JSON.parse(raw);
    assert.ok(Array.isArray(parsed) && parsed.length > 0, `${file} must be a non-empty JSON array`);
    for (const rule of parsed) {
      assert.ok(Number.isInteger(rule.id) && rule.id > 0, `${file} has invalid rule id`);
      assert.ok(!seenIds.has(rule.id), `Duplicate static DNR rule id ${rule.id} in ${file}`);
      seenIds.add(rule.id);
      allRules.push({ file, rule });
    }
  }

  const hostMatches = (host, domains) => Array.isArray(domains) && domains.some((d) => host === d || host.endsWith(`.${d}`));
  const xHost = 'x.com';
  const twitterHost = 'twitter.com';
  const twimgHost = 'twimg.com';
  const criticalRequests = [
    { initiator: xHost, host: xHost, path: '/home', type: 'xmlhttprequest' },
    { initiator: xHost, host: `abs.${twimgHost}`, path: '/responsive-web/client-web/bundle', type: 'script' },
    { initiator: xHost, host: `pbs.${twimgHost}`, path: '/media/ads/sample', type: 'image' },
    { initiator: xHost, host: `video.${twimgHost}`, path: '/ext_tw_video/1/pl/stream', type: 'xmlhttprequest' },
    { initiator: xHost, host: `api.${twitterHost}`, path: '/2/timeline/home', type: 'xmlhttprequest' },
    { initiator: xHost, host: `analytics.${twitterHost}`, path: '/i/adsct', type: 'ping' },
    { initiator: xHost, host: 'challenges.cloudflare.com', path: '/cdn-cgi/challenge-platform/h/b/orchestrate/chl_api/v1', type: 'script' },
    { initiator: 'pinterest.com', host: 's.pinimg.com', path: '/webapp/runtime', type: 'script' },
    { initiator: 'example.com', host: 'cdn.good.org', path: '/assets/banners/hero', type: 'script' },
    { initiator: 'example.com', host: 'blog.org', path: '/v1/events/collect', type: 'xmlhttprequest' },
  ];

  for (const req of criticalRequests) {
    const url = ['https:', '//', req.host, req.path].join('');
    for (const { file, rule } of allRules) {
      if (rule.action?.type !== 'block') continue;
      const c = rule.condition || {};
      if (Array.isArray(c.resourceTypes) && !c.resourceTypes.includes(req.type)) continue;
      if (hostMatches(req.initiator, c.excludedInitiatorDomains)) continue;
      if (Array.isArray(c.initiatorDomains) && !hostMatches(req.initiator, c.initiatorDomains)) continue;
      if (c.domainType === 'thirdParty' && (req.host === req.initiator || req.host.endsWith(`.${req.initiator}`))) continue;

      let matched = false;
      if (Array.isArray(c.requestDomains) && hostMatches(req.host, c.requestDomains)) matched = true;
      if (typeof c.urlFilter === 'string' && url.toLowerCase().includes(c.urlFilter.replace(/^\|\|/, '').replace(/\^$/, '').toLowerCase())) matched = true;
      if (typeof c.regexFilter === 'string' && new RegExp(c.regexFilter, 'i').test(url)) matched = true;

      assert.equal(matched, false, `Rule #${rule.id} in ${file} must not block ${url} from ${req.initiator}`);
    }
  }

  const adblockContentJs = await readFile(new URL('../overlays/companion-extension/adblock.js', import.meta.url), 'utf8');
  assert.equal(adblockContentJs.includes('placementTracking'), false, 'adblock.js must not hide X placementTracking containers');
  assert.equal(/\bel\.remove\(\)/.test(adblockContentJs), false, 'adblock.js must hide via CSS instead of el.remove()');

  const scriptletsJs = await readFile(new URL('../overlays/companion-extension/adblock-scriptlets.js', import.meta.url), 'utf8');
  assert.ok(scriptletsJs.includes("'x.com'") && scriptletsJs.includes("'twitter.com'") && scriptletsJs.includes("'twimg.com'"), 'adblock-scriptlets.js must skip X/Twitter hosts');
});
