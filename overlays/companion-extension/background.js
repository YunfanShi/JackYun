import { expectsStructuredAiResponse, hasNewAiResponse, selectAiResponseText } from './ai-response-detection.mjs';
import {
  ADBLOCK_ALL_RULESETS,
  ADBLOCK_CUSTOM_RULE_START,
  ADBLOCK_MAX_CUSTOM_DNR,
  fetchGithubAdblockRules,
  parseAbpNetworkRules,
} from './adblock-engine.mjs';

const VERSION = chrome.runtime.getManifest().version;
const DEFAULT_PREFERENCES = { enabled: true, countAI: true, idleSeconds: 60, goalMinutes: 120, retentionDays: 365, savePageTitles: false };
const DEFAULT_SAFEGUARD = {
  enabled: true,
  blockChinese: true,
  excludeEducation: true,
  translationGraceMinutes: 2,
  translatedSessionMinutes: 60,
  studySessionMinutes: 30,
  activeCategories: { Pornography: true, Videos: false, Novels: false, Gaming: false, Social: false },
  customSites: [],
  customEducationHosts: [],
  customEntertainmentHosts: [],
};
const DEFAULT_TOOLS = {
  cleanTrackingLinks: true,
  znotesQuizHelper: true,
  bestExamDownloads: true,
  discordImageShield: false,
  timezoneBadges: false,
};
const DEFAULT_ADBLOCK = {
  enabled: true,
  privacy: true,
  cosmetic: true,
  chinaAds: true,
  annoyances: true,
  videoAds: true,
  antiAdblock: true,
  siteAllowlist: [],
  customRules: '',
  subscribedRules: '',
  subscribedUpdatedAt: 0,
  subscribedCount: 0,
};
const AI_PROVIDER_URLS = {
  chatgpt: 'https://chatgpt.com/', deepseek: 'https://chat.deepseek.com/', claude: 'https://claude.ai/new',
  gemini: 'https://gemini.google.com/app', qwen: 'https://chat.qwen.ai/', perplexity: 'https://www.perplexity.ai/',
};
const COMPANION_BRIDGE_HOSTS = new Set(['127.0.0.1', 'localhost', ...Object.values(AI_PROVIDER_URLS).map((value) => new URL(value).hostname.replace(/^www\./, ''))]);
const ADBLOCK_ALLOW_RULE_START = 200000;
const ADBLOCK_SESSION_ALLOW_RULE_START = 205000;
const ADBLOCK_TEMP_ALLOW_KEY = 'adblockTempAllow';
const ADBLOCK_RESOURCE_TYPES = ['sub_frame', 'script', 'image', 'stylesheet', 'object', 'xmlhttprequest', 'ping', 'media', 'font', 'websocket', 'other'];
const DESKTOP_LOCAL_BASE = 'http://127.0.0.1:45817/__desktop/v1';

const local = {
  async get(keys) { return chrome.storage.local.get(keys); },
  async set(value) { return chrome.storage.local.set(value); },
  async remove(keys) { return chrome.storage.local.remove(keys); },
};
const session = {
  async get(keys) { return chrome.storage.session.get(keys); },
  async set(value) { return chrome.storage.session.set(value); },
  async remove(keys) { return chrome.storage.session.remove(keys); },
};

function day() { return new Date().toLocaleDateString('en-CA'); }
function uuid() { return crypto.randomUUID(); }
function base64url(bytes) { return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
async function sha256(value) { return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))); }

function delay(milliseconds) { return new Promise((resolve) => setTimeout(resolve, milliseconds)); }

function supportsCompanionBridge(rawUrl) {
  try {
    const host = new URL(String(rawUrl || '')).hostname.toLowerCase().replace(/^www\./, '');
    return [...COMPANION_BRIDGE_HOSTS].some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch { return false; }
}

async function reinjectCompanionBridge() {
  if (!chrome.scripting?.executeScript) return;
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.filter((tab) => tab.id && supportsCompanionBridge(tab.url)).map((tab) => chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }).catch(() => null)));
}

async function fetchWithRetry(input, options = {}, attempts = 3) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(input, { ...options, signal: controller.signal });
      if (response.status < 500 || attempt === attempts - 1) return response;
      lastError = new Error(`服务器暂时不可用（${response.status}）`);
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timeout);
    }
    await delay(400 * 2 ** attempt);
  }
  throw lastError || new Error('网络连接失败');
}

function buildDevice(storedDevice) {
  const platform = /Edg\//.test(navigator.userAgent) ? 'edge' : 'chrome';
  const previous = storedDevice && typeof storedDevice === 'object' ? storedDevice : {};
  return {
    ...previous,
    id: previous.id || uuid(),
    name: previous.name || `${platform === 'edge' ? 'Edge' : 'Chrome'} · 本地桌面互联`,
    platform,
    browserVersion: navigator.userAgent.slice(0, 80),
    extensionVersion: VERSION,
  };
}

async function getDevice() {
  const stored = await local.get(['device']);
  const previous = stored.device && typeof stored.device === 'object' ? stored.device : {};
  const device = buildDevice(previous);
  if (JSON.stringify(device) !== JSON.stringify(previous)) await local.set({ device });
  return device;
}

async function saveLearningQueueItem(page) {
  const stored = await local.get(['learningQueue']);
  const list = Array.isArray(stored.learningQueue) ? stored.learningQueue : [];
  const item = { id: uuid(), url: String(page?.url || ''), title: String(page?.title || page?.url || ''), savedAt: new Date().toISOString() };
  const next = [item, ...list.filter((entry) => entry.url !== item.url)].slice(0, 200);
  await local.set({ learningQueue: next });
  return item;
}

async function getLearningQueue() {
  const stored = await local.get(['learningQueue']);
  return Array.isArray(stored.learningQueue) ? stored.learningQueue : [];
}

async function preferences() {
  const stored = await local.get(['preferences']);
  return { ...DEFAULT_PREFERENCES, ...(stored.preferences || {}) };
}

function normalizeHostList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/:?#]/)[0]).filter(Boolean))].slice(0, 500);
}

async function safeguardConfig() {
  const stored = await local.get(['safeguard']);
  const raw = stored.safeguard && typeof stored.safeguard === 'object' ? stored.safeguard : {};
  return {
    ...DEFAULT_SAFEGUARD,
    ...raw,
    activeCategories: { ...DEFAULT_SAFEGUARD.activeCategories, ...(raw.activeCategories || {}) },
    customSites: Array.isArray(raw.customSites) ? raw.customSites.slice(0, 1000) : [],
    customEducationHosts: normalizeHostList(raw.customEducationHosts),
    customEntertainmentHosts: normalizeHostList(raw.customEntertainmentHosts),
  };
}

async function saveSafeguardConfig(value) {
  const current = await safeguardConfig();
  const next = {
    ...current,
    ...(value && typeof value === 'object' ? value : {}),
    activeCategories: { ...current.activeCategories, ...(value?.activeCategories || {}) },
    customEducationHosts: normalizeHostList(value?.customEducationHosts ?? current.customEducationHosts),
    customEntertainmentHosts: normalizeHostList(value?.customEntertainmentHosts ?? current.customEntertainmentHosts),
  };
  await local.set({ safeguard: next });
  return next;
}

async function toolsConfig() {
  const stored = await local.get(['tools']);
  return { ...DEFAULT_TOOLS, ...(stored.tools || {}) };
}

async function saveToolsConfig(value) {
  const current = await toolsConfig();
  const next = Object.fromEntries(Object.keys(DEFAULT_TOOLS).map((key) => [key, value?.[key] ?? current[key]]));
  await local.set({ tools: next });
  return next;
}

function normalizeAdblockHost(value) {
  return String(value || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/:?#]/)[0];
}

function normalizeAdblockConfig(value) {
  const raw = value && typeof value === 'object' ? value : {};
  const siteAllowlist = Array.isArray(raw.siteAllowlist)
    ? [...new Set(raw.siteAllowlist.map(normalizeAdblockHost).filter((host) => host.includes('.') && host.length <= 253))].slice(0, 200)
    : [];
  return {
    enabled: raw.enabled !== false,
    privacy: raw.privacy !== false,
    cosmetic: raw.cosmetic !== false,
    chinaAds: raw.chinaAds !== false,
    annoyances: raw.annoyances !== false,
    videoAds: raw.videoAds !== false,
    antiAdblock: raw.antiAdblock !== false,
    siteAllowlist,
    customRules: String(raw.customRules || '').slice(0, 60000),
    subscribedRules: String(raw.subscribedRules || '').slice(0, 180000),
    subscribedUpdatedAt: Number(raw.subscribedUpdatedAt || 0),
    subscribedCount: Number(raw.subscribedCount || 0),
  };
}

async function adblockConfig() {
  const stored = await local.get(['adblock']);
  return normalizeAdblockConfig({ ...DEFAULT_ADBLOCK, ...(stored.adblock || {}) });
}

async function applyAdblockRules(config) {
  if (!chrome.declarativeNetRequest) return;
  const enabledRulesets = config.enabled ? [
    'ads_core',
    ...(config.privacy ? ['privacy_strict'] : []),
    ...(config.chinaAds ? ['china_ads'] : []),
    ...(config.annoyances ? ['annoyances_cookies'] : []),
    ...(config.videoAds ? ['video_ads'] : []),
  ] : [];
  await chrome.declarativeNetRequest.updateEnabledRulesets({
    enableRulesetIds: enabledRulesets,
    disableRulesetIds: ADBLOCK_ALL_RULESETS.filter((id) => !enabledRulesets.includes(id)),
  });
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing
    .map((rule) => rule.id)
    .filter((id) => (id >= ADBLOCK_ALLOW_RULE_START && id < ADBLOCK_ALLOW_RULE_START + 250) || (id >= ADBLOCK_CUSTOM_RULE_START && id < ADBLOCK_CUSTOM_RULE_START + ADBLOCK_MAX_CUSTOM_DNR));
  const allowRules = config.enabled ? config.siteAllowlist.map((host, index) => ({
    id: ADBLOCK_ALLOW_RULE_START + index,
    priority: 100,
    action: { type: 'allow' },
    condition: { initiatorDomains: [host], resourceTypes: ADBLOCK_RESOURCE_TYPES },
  })) : [];
  const customDnrRules = config.enabled
    ? parseAbpNetworkRules(`${config.customRules}\n${config.subscribedRules}`)
    : [];
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules: [...allowRules, ...customDnrRules] });
}

async function saveAdblockConfig(value) {
  const current = await adblockConfig();
  const next = normalizeAdblockConfig({ ...current, ...(value && typeof value === 'object' ? value : {}) });
  await local.set({ adblock: next });
  await applyAdblockRules(next);
  return next;
}

const tabCosmeticCounts = new Map();
async function reportAdblockCosmetic(tabId, count) {
  const n = Math.max(0, Math.min(500, Number(count) || 0));
  if (!n) return;
  const prevTab = Number.isInteger(tabId) ? (tabCosmeticCounts.get(tabId) || 0) : 0;
  const delta = Math.max(0, n - prevTab);
  if (Number.isInteger(tabId)) tabCosmeticCounts.set(tabId, Math.max(prevTab, n));
  if (delta > 0) {
    const stored = await local.get(['adblockStats']);
    const prev = stored.adblockStats && typeof stored.adblockStats === 'object' ? stored.adblockStats : {};
    const today = day();
    const todayCount = (prev.date === today ? Number(prev.todayCount || 0) : 0) + delta;
    const totalCount = Number(prev.totalCount || 0) + delta;
    await local.set({ adblockStats: { date: today, todayCount, totalCount } });
  }
}

async function addCustomAdblockRule(rule) {
  const clean = String(rule || '').trim();
  if (!clean || clean.length > 500) throw new Error('规则格式无效');
  const current = await adblockConfig();
  const lines = current.customRules.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.includes(clean)) lines.push(clean);
  return saveAdblockConfig({ ...current, customRules: lines.join('\n') });
}

async function getAdblockStats(tabId) {
  const [stored, config] = await Promise.all([local.get(['adblockStats']), adblockConfig()]);
  const stats = stored.adblockStats && typeof stored.adblockStats === 'object' ? stored.adblockStats : {};
  const today = day();
  let networkTabCount = 0;
  if (Number.isInteger(tabId) && chrome.declarativeNetRequest?.getMatchedRules) {
    try {
      const matched = await chrome.declarativeNetRequest.getMatchedRules({ tabId });
      networkTabCount = Array.isArray(matched?.rulesMatchedInfo) ? matched.rulesMatchedInfo.length : 0;
    } catch {}
  }
  const cosmeticTabCount = Number.isInteger(tabId) ? (tabCosmeticCounts.get(tabId) || 0) : 0;
  const pageBlocked = networkTabCount + cosmeticTabCount;
  const dynamicRules = chrome.declarativeNetRequest ? await chrome.declarativeNetRequest.getDynamicRules().catch(() => []) : [];
  return {
    pageBlocked,
    todayBlocked: (stats.date === today ? Number(stats.todayCount || 0) : 0) + networkTabCount,
    totalBlocked: Number(stats.totalCount || 0) + networkTabCount,
    dynamicRuleCount: dynamicRules.length,
    subscribedCount: config.subscribedCount || 0,
    subscribedUpdatedAt: config.subscribedUpdatedAt || 0,
  };
}

async function syncGithubAdblockRules() {
  const { sources, rules } = await fetchGithubAdblockRules();
  const current = await adblockConfig();
  const next = await saveAdblockConfig({
    ...current,
    subscribedRules: rules.join('\n'),
    subscribedUpdatedAt: Date.now(),
    subscribedCount: rules.length,
  });
  return { ok: true, sources, count: rules.length, adblock: next };
}

function matchesAdblockHost(host, list) {
  return Boolean(host && list.some((allowed) => host === allowed || host.endsWith(`.${allowed}`)));
}

async function getAdblockTempAllowlist() {
  const stored = await session.get([ADBLOCK_TEMP_ALLOW_KEY]);
  const raw = Array.isArray(stored[ADBLOCK_TEMP_ALLOW_KEY]) ? stored[ADBLOCK_TEMP_ALLOW_KEY] : [];
  return [...new Set(raw.map(normalizeAdblockHost).filter((h) => h.includes('.') && h.length <= 253))].slice(0, 100);
}

async function applyAdblockSessionRules(hosts) {
  if (!chrome.declarativeNetRequest?.updateSessionRules) return;
  const existing = await chrome.declarativeNetRequest.getSessionRules().catch(() => []);
  const removeRuleIds = existing
    .map((rule) => rule.id)
    .filter((id) => id >= ADBLOCK_SESSION_ALLOW_RULE_START && id < ADBLOCK_SESSION_ALLOW_RULE_START + 150);
  const addRules = hosts.map((host, index) => ({
    id: ADBLOCK_SESSION_ALLOW_RULE_START + index,
    priority: 120,
    action: { type: 'allow' },
    condition: { initiatorDomains: [host], resourceTypes: ADBLOCK_RESOURCE_TYPES },
  }));
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds, addRules });
}

async function pauseAdblockSiteOnce(rawHost) {
  const host = normalizeAdblockHost(rawHost);
  if (!host || !host.includes('.')) throw new Error('当前站点不支持暂停拦截');
  const list = await getAdblockTempAllowlist();
  const next = list.includes(host) ? list : [...list, host].slice(-100);
  await session.set({ [ADBLOCK_TEMP_ALLOW_KEY]: next });
  await applyAdblockSessionRules(next);
  return { hostname: host, tempAllowlist: next };
}

async function resumeAdblockSiteTemp(rawHost) {
  const host = normalizeAdblockHost(rawHost);
  if (!host) return { hostname: '', tempAllowlist: await getAdblockTempAllowlist() };
  const list = await getAdblockTempAllowlist();
  const next = list.filter((allowed) => !(host === allowed || host.endsWith(`.${allowed}`)));
  await session.set({ [ADBLOCK_TEMP_ALLOW_KEY]: next });
  await applyAdblockSessionRules(next);
  return { hostname: host, tempAllowlist: next };
}

async function allowAdblockSitePermanent(rawHost) {
  const host = normalizeAdblockHost(rawHost);
  if (!host || !host.includes('.')) throw new Error('当前站点不支持放行');
  const current = await adblockConfig();
  const allowlist = [...new Set([...(current.siteAllowlist || []), host])];
  const nextAdblock = await saveAdblockConfig({ ...current, siteAllowlist: allowlist });
  const { tempAllowlist } = await resumeAdblockSiteTemp(host);
  return { hostname: host, adblock: nextAdblock, tempAllowlist };
}

async function getAdblockSiteState(rawHost) {
  const host = normalizeAdblockHost(rawHost);
  const [config, tempAllowlist] = await Promise.all([adblockConfig(), getAdblockTempAllowlist()]);
  const allowlisted = matchesAdblockHost(host, config.siteAllowlist || []);
  const tempPaused = matchesAdblockHost(host, tempAllowlist);
  return {
    hostname: host,
    enabled: Boolean(config.enabled),
    allowlisted,
    tempPaused,
    active: Boolean(config.enabled && !allowlisted && !tempPaused),
    tempAllowlist,
  };
}

function sessionKey(hostname) {
  const normalized = String(hostname || '').trim().toLowerCase().replace(/^www\./, '');
  return normalized ? `safeguard:${normalized}` : null;
}

async function getSafeguardSession(hostname) {
  const key = sessionKey(hostname);
  if (!key) return null;
  const stored = await session.get([key]);
  const value = stored[key];
  if (!value || Number(value.expiresAt) <= Date.now()) {
    await session.remove([key]);
    return null;
  }
  return value;
}

async function setSafeguardSession(payload) {
  const key = sessionKey(payload?.hostname);
  const mode = String(payload?.mode || '');
  const expiresAt = Number(payload?.expiresAt || 0);
  if (!key || !['translate', 'translated', 'study'].includes(mode) || expiresAt <= Date.now()) throw new Error('Invalid SafeGuard session');
  const value = { mode, expiresAt: Math.min(expiresAt, Date.now() + 4 * 60 * 60 * 1000) };
  await session.set({ [key]: value });
  return value;
}

async function recordActivity(payload) {
  const prefs = await preferences();
  if (!prefs.enabled || (payload.category === 'AI 助手' && !prefs.countAI)) return;
  const idleState = await chrome.idle.queryState(Math.max(30, Number(prefs.idleSeconds || 60)));
  if (idleState !== 'active') return;
  const stored = await local.get(['activity']);
  const activity = stored.activity || {};
  const key = `${day()}|${payload.hostname}`;
  const current = activity[key] || { activityDate: day(), resourceKey: payload.hostname, hostname: payload.hostname, category: payload.category, activeSeconds: 0, visits: 0 };
  current.activeSeconds = Math.min(86400, current.activeSeconds + Math.max(0, Number(payload.seconds || 0)));
  current.visits = Math.min(10000, current.visits + Math.max(0, Number(payload.visits || 0)));
  activity[key] = current;
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - prefs.retentionDays);
  for (const [activityKey, item] of Object.entries(activity)) if (item.activityDate < cutoff.toLocaleDateString('en-CA')) delete activity[activityKey];
  await local.set({ activity });
}

// Cloud portal API removed: JackYun Companion v2.0.0 operates purely locally with JackYun Desktop.

async function betaAiLog(type, details = {}) {
  const stored = await local.get(['betaAiLogs']);
  const logs = Array.isArray(stored.betaAiLogs) ? stored.betaAiLogs : [];
  logs.push({ at: new Date().toISOString(), type, ...details });
  await local.set({ betaAiLogs: logs.slice(-100) });
}

async function waitForTab(tabId, payload = null, portalTabId = null) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') return;
    if (payload && attempt > 0 && attempt % 8 === 0) await notifyAiStatus(portalTabId, payload, 'opening', `AI 网页仍在加载（${Math.round(attempt / 4)} 秒）…`);
    await delay(250);
  }
  throw new Error('AI 网页加载超时');
}

function isConversationUrl(provider, rawUrl) {
  try {
    const url = new URL(providerConversationUrl(provider, rawUrl));
    const patterns = {
      chatgpt: /^\/c\/[\w-]+/, deepseek: /^\/a\/chat\/s\/[\w-]+/, claude: /^\/chat\/[\w-]+/,
      gemini: /^\/app\/[\w-]+/, qwen: /^\/(?:c|chat)\/[\w-]+/, perplexity: /^\/search\/[\w-]+/,
    };
    return patterns[provider]?.test(url.pathname) === true;
  } catch { return false; }
}

function providerConversationUrl(provider, rawUrl) {
  const base = AI_PROVIDER_URLS[provider];
  if (!base) throw new Error('不支持的 AI 提供方');
  if (!String(rawUrl || '').trim()) throw new Error('请先选择要继续的对话');
  const expected = new URL(base);
  const candidate = new URL(String(rawUrl || ''), expected);
  if (candidate.protocol !== 'https:' || candidate.origin !== expected.origin) throw new Error('所选对话链接不属于当前 AI 提供方');
  return candidate.href;
}

async function listAiConversations(provider) {
  const base = AI_PROVIDER_URLS[String(provider || '')];
  if (!base) return { conversations: [], providerOpen: false };
  const target = new URL(base);
  const tabs = await chrome.tabs.query({ url: `${target.origin}/*` });
  const conversations = tabs
    .filter((tab) => tab.id && tab.url && isConversationUrl(provider, tab.url))
    .sort((left, right) => Number(right.lastAccessed || 0) - Number(left.lastAccessed || 0))
    .map((tab) => ({ title: String(tab.title || `${target.hostname} 对话`).slice(0, 160), url: providerConversationUrl(provider, tab.url), active: Boolean(tab.active) }));
  return { conversations, providerOpen: tabs.length > 0 };
}

async function jackYunConversationUrl(provider) {
  const stored = await local.get(['browserAiJackYunConversations']);
  const conversations = stored.browserAiJackYunConversations && typeof stored.browserAiJackYunConversations === 'object' ? stored.browserAiJackYunConversations : {};
  const url = String(conversations[provider] || '');
  return isConversationUrl(provider, url) ? providerConversationUrl(provider, url) : '';
}

async function rememberJackYunConversation(provider, tabId) {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab?.url && isConversationUrl(provider, tab.url)) {
      const stored = await local.get(['browserAiJackYunConversations']);
      const conversations = stored.browserAiJackYunConversations && typeof stored.browserAiJackYunConversations === 'object' ? stored.browserAiJackYunConversations : {};
      await local.set({ browserAiJackYunConversations: { ...conversations, [provider]: providerConversationUrl(provider, tab.url) } });
      return;
    }
    await delay(250);
  }
}

async function ensureAiPageReady(tabId, payload = null, portalTabId = null) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const current = await chrome.tabs.sendMessage(tabId, { type: 'AI_PAGE_STATUS' }).catch(() => null);
    if (current?.ok) return;
    await delay(250);
  }
  if (payload) await notifyAiStatus(portalTabId, payload, 'opening', '正在重新加载旧标签页以连接最新版 Companion…');
  await chrome.tabs.reload(tabId);
  await waitForTab(tabId, payload, portalTabId);
  const retry = await chrome.tabs.sendMessage(tabId, { type: 'AI_PAGE_STATUS' }).catch(() => null);
  if (!retry?.ok) throw new Error('AI 网页未连接到 Companion，请在扩展管理页重新加载最新版后重试');
}

async function listAiModels(provider) {
  const base = AI_PROVIDER_URLS[String(provider || '')];
  if (!base) return [];
  const target = new URL(base);
  const tabs = await chrome.tabs.query({ url: `${target.origin}/*` });
  let tab = [...tabs].sort((left, right) => Number(right.lastAccessed || 0) - Number(left.lastAccessed || 0))[0];
  if (!tab) tab = await chrome.tabs.create({ url: target.href, active: true });
  if (!tab?.id) throw new Error('无法打开 AI 网页来读取模型');
  await waitForTab(tab.id);
  await ensureAiPageReady(tab.id);
  const response = await chrome.tabs.sendMessage(tab.id, { type: 'AI_LIST_MODELS' });
  if (!response?.ok) throw new Error(response?.error || '未能读取当前账号的模型');
  return Array.isArray(response.models) ? response.models : [];
}

async function notifyAiStatus(portalTabId, payload, stage, detail, extra = {}) {
  const stored = await local.get(['currentAiAutomation']);
  const previous = stored.currentAiAutomation?.requestId === payload.requestId ? stored.currentAiAutomation : null;
  const current = {
    requestId: String(payload.requestId || ''), provider: String(payload.provider || ''), stage, detail,
    error: String(extra.error || ''), startedAt: previous?.startedAt || Date.now(), updatedAt: Date.now(),
  };
  await local.set({ currentAiAutomation: current });
  const aiTabId = Number(payload?.aiTabId || 0);
  if (aiTabId > 0) {
    await chrome.tabs.sendMessage(aiTabId, {
      type: 'AI_AUTOMATION_STATUS', requestId: current.requestId, provider: current.provider,
      stage, startedAt: current.startedAt,
    }).catch(() => {});
  }
  if (portalTabId) await chrome.tabs.sendMessage(portalTabId, { type: 'AI_AUTOMATION_STATUS', requestId: payload.requestId, stage, detail, ...extra }).catch(() => {});
  if (payload?.desktopRelay && payload?.requestId) {
    void postWebAiRelayProgress(payload.requestId, stage, detail, extra);
  }
}

async function waitForAiReply(tabId, baselineCount, baselineText, payload, portalTabId) {
  let previous = '';
  let stablePolls = 0;
  const preserveStructured = expectsStructuredAiResponse(payload.prompt);
  for (let attempt = 0; attempt < 300; attempt += 1) {
    await delay(1000);
    const state = await chrome.tabs.sendMessage(tabId, { type: 'AI_READ_RESPONSE', provider: payload.provider }).catch(() => null);
    if (!state?.ok) {
      if (attempt % 5 === 4) await notifyAiStatus(portalTabId, payload, 'waiting', `已等待 ${attempt + 1} 秒，正在重新连接 AI 页面…`);
      continue;
    }
    const text = selectAiResponseText(state, preserveStructured);
    const hasNewResponse = hasNewAiResponse(state, baselineCount, baselineText);
    if (!hasNewResponse) {
      if (attempt % 5 === 4) await notifyAiStatus(portalTabId, payload, 'waiting', `已等待 ${attempt + 1} 秒；页面可见 ${Number(state.count || 0)} 条回复，最新 ${text.length} 个字符，正在识别新增内容…`);
      continue;
    }
    stablePolls = text === previous && !state.busy ? stablePolls + 1 : 0;
    previous = text;
    if (stablePolls >= 2) return text;
    if (attempt % 5 === 0) await notifyAiStatus(portalTabId, payload, 'receiving', `已收到 ${text.length} 个字符，正在等待回复完成（${attempt + 1} 秒）…`);
  }
  throw new Error('等待 AI 回复超时，请在手动模式中粘贴回复');
}

async function sendPromptToAiWebsite(payload, portalTabId) {
  const provider = String(payload?.provider || '');
  const prompt = String(payload?.prompt || '');
  if (!AI_PROVIDER_URLS[provider] || !prompt || prompt.length > 500000) throw new Error('无效的 AI Prompt 请求');
  const target = new URL(AI_PROVIDER_URLS[provider]);
  const matches = await chrome.tabs.query({ url: `${target.origin}/*` });
  await notifyAiStatus(portalTabId, payload, 'opening', matches.length ? 'AI 网站已打开，正在连接…' : '首次启动：正在打开 AI 网站，登录和页面加载可能需要更久…');
  const conversationMode = ['recent', 'selected', 'jackyun'].includes(payload?.conversationMode) ? payload.conversationMode : 'new';
  let destination = target.href;
  let tab = null;
  let continuesConversation = false;
  if (conversationMode === 'jackyun') {
    const savedUrl = await jackYunConversationUrl(provider);
    if (savedUrl) {
      destination = savedUrl;
      tab = matches.find((item) => item.url === destination) || null;
      continuesConversation = true;
    }
  } else if (conversationMode === 'selected') {
    destination = providerConversationUrl(provider, payload?.conversationUrl);
    if (!isConversationUrl(provider, destination)) throw new Error('所选标签页不是有效对话，请重新识别并选择');
    tab = matches.find((item) => item.url === destination) || null;
    continuesConversation = true;
  } else if (conversationMode === 'recent') {
    tab = [...matches].filter((item) => item.url && isConversationUrl(provider, item.url)).sort((left, right) => Number(right.lastAccessed || 0) - Number(left.lastAccessed || 0))[0] || null;
    if (tab?.url) { destination = providerConversationUrl(provider, tab.url); continuesConversation = true; }
    else await notifyAiStatus(portalTabId, payload, 'opening', '没有找到已打开的真实对话，将改为新建对话…');
  }
  tab = tab || await chrome.tabs.create({ url: destination, active: true });
  if (!tab.id) throw new Error('无法打开 AI 网页');
  payload.aiTabId = tab.id;
  await chrome.tabs.update(tab.id, { active: true });
  await delay(150);
  await waitForTab(tab.id, payload, portalTabId);
  await ensureAiPageReady(tab.id, payload, portalTabId);
  await notifyAiStatus(portalTabId, payload, 'opening', 'AI 网站已连接，正在准备自动处理…');
  if (String(payload?.model || '').trim()) {
    await notifyAiStatus(portalTabId, payload, 'filling', `正在切换到模型“${String(payload.model).slice(0, 80)}”…`);
    const switched = await chrome.tabs.sendMessage(tab.id, { type: 'AI_SELECT_MODEL', model: String(payload.model) });
    if (!switched?.ok) throw new Error(switched?.error || '模型切换失败');
  }
  await notifyAiStatus(portalTabId, payload, 'filling', continuesConversation ? `已进入对话“${String(tab.title || provider).slice(0, 60)}”，正在继续上下文…` : '新对话已打开，正在填写消息…');
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await chrome.tabs.sendMessage(tab.id, { type: 'AI_FILL_PROMPT', prompt, provider, submit: true });
      if (response?.ok) {
        if (conversationMode === 'jackyun' && !continuesConversation) await rememberJackYunConversation(provider, tab.id);
        await betaAiLog('prompt_submitted', { provider, conversationMode, requestId: payload.requestId, tabId: tab.id });
        await notifyAiStatus(portalTabId, payload, 'waiting', '消息已发送，正在等待 AI 完成回复…');
        const reply = await waitForAiReply(tab.id, response.baselineCount, response.baselineText, payload, portalTabId);
        await betaAiLog('reply_received', { provider, requestId: payload.requestId, tabId: tab.id, replyLength: reply.length });
        await notifyAiStatus(portalTabId, payload, 'complete', '回复已完整收到，正在返回 JackYun Desktop…', { reply });
        if (portalTabId) await chrome.tabs.update(portalTabId, { active: true }).catch(() => {});
        return { tabId: tab.id, provider, reply };
      }
      lastError = new Error(response?.error || 'AI 输入框尚未就绪');
    } catch (error) { lastError = error; }
    await delay(750);
  }
  await betaAiLog('prompt_failed', { provider, requestId: payload.requestId, error: lastError?.message || String(lastError) });
  throw lastError || new Error('无法填写 AI 网页');
}

const DESKTOP_SEIUE_BRIDGE_BASE = `${DESKTOP_LOCAL_BASE}/seiue`;
let seiueSyncQueue = Promise.resolve();
let autoRenewInFlight = false;
let autoRenewTempTabId = null;
let autoRenewTempTimer = null;

function publicSeiueBridge(state) {
  if (!state) return null;
  const { lastSyncOk, lastSyncAt, lastCapturedAt, lastError, lessonsCount } = state;
  return { lastSyncOk: Boolean(lastSyncOk), lastSyncAt: Number(lastSyncAt) || 0,
    lastCapturedAt: Number(lastCapturedAt) || 0, lastError: String(lastError || ''),
    lessonsCount: Number(lessonsCount) || 0 };
}

function cleanupAutoRenewTempTab() {
  if (autoRenewTempTimer) { clearTimeout(autoRenewTempTimer); autoRenewTempTimer = null; }
  if (autoRenewTempTabId !== null) {
    const tabId = autoRenewTempTabId;
    autoRenewTempTabId = null;
    chrome.tabs.remove(tabId).catch(() => {});
  }
}

async function triggerSeiueAutoRenew(schoolSite = 'https://chalk-c3.seiue.com/', force = false) {
  if (autoRenewInFlight) return { triggered: false, reason: 'in_flight' };
  const stored = await local.get(['lastAutoRenewAttemptAt']);
  if (!force && Date.now() - Number(stored.lastAutoRenewAttemptAt || 0) < 180000) {
    return { triggered: false, reason: 'cooldown' };
  }
  autoRenewInFlight = true;
  await local.set({ lastAutoRenewAttemptAt: Date.now() });
  try {
    const targetUrl = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.seiue\.com\//i.test(String(schoolSite || ''))
      ? String(schoolSite)
      : 'https://chalk-c3.seiue.com/';
    const existingTabs = await chrome.tabs.query({ url: 'https://*.seiue.com/*' });
    const reusable = existingTabs.find((t) => t.id && !t.url?.includes('passport.seiue.com'));
    if (reusable?.id) {
      await chrome.tabs.reload(reusable.id);
      return { triggered: true, mode: 'reloaded', tabId: reusable.id };
    }
    const created = await chrome.tabs.create({ url: targetUrl, active: false });
    if (created?.id) {
      autoRenewTempTabId = created.id;
      autoRenewTempTimer = setTimeout(cleanupAutoRenewTempTab, 35000);
      return { triggered: true, mode: 'background_tab', tabId: created.id };
    }
    return { triggered: false, reason: 'tab_create_failed' };
  } finally {
    setTimeout(() => { autoRenewInFlight = false; }, 12000);
  }
}

async function fetchDesktopOverview() {
  try {
    const res = await fetch(`${DESKTOP_LOCAL_BASE}/companion/overview`, {
      method: 'GET',
      headers: { 'X-JackYun-Companion': VERSION },
      cache: 'no-store',
      signal: AbortSignal.timeout(3500),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok) return data;
  } catch {}
  return null;
}

async function syncActivityToDesktop() {
  try {
    const stored = await local.get(['activity']);
    const todayRows = Object.values(stored.activity || {}).filter((item) => item.activityDate === day());
    const todaySeconds = todayRows.reduce((sum, item) => sum + Number(item.activeSeconds || 0), 0);
    const topSites = todayRows
      .sort((a, b) => Number(b.activeSeconds || 0) - Number(a.activeSeconds || 0))
      .slice(0, 10)
      .map((s) => ({ hostname: s.hostname, category: s.category, activeSeconds: s.activeSeconds }));
    await fetch(`${DESKTOP_LOCAL_BASE}/companion/activity-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-JackYun-Companion': VERSION },
      body: JSON.stringify({ date: day(), todaySeconds, topSites }),
      signal: AbortSignal.timeout(3500),
    });
  } catch {}
}

async function openDesktopApp(payload = {}) {
  const res = await fetch(`${DESKTOP_LOCAL_BASE}/companion/open-app`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-JackYun-Companion': VERSION },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(4000),
  }).catch(() => null);
  if (!res) throw new Error('未检测到运行中的 JackYun Desktop，请先启动桌面端应用');
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) throw new Error(data?.error || '打开 JackYun Desktop 失败');
  return data;
}

async function captureTabSelection(tabId) {
  if (!Number.isInteger(tabId) || !chrome.scripting?.executeScript) return { selection: '', excerpt: '' };
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const selection = String(window.getSelection?.()?.toString() || '').trim().slice(0, 6000);
        const desc = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';
        return { selection, excerpt: String(desc).trim().slice(0, 500) };
      },
    });
    const first = results?.[0]?.result;
    return { selection: String(first?.selection || ''), excerpt: String(first?.excerpt || '') };
  } catch {
    return { selection: '', excerpt: '' };
  }
}

async function clipPageToDesktop(payload = {}) {
  const pageUrl = String(payload.url || '').trim();
  const title = String(payload.title || pageUrl).trim();
  const selection = String(payload.selection || '').trim();
  if (!/^https?:\/\//i.test(pageUrl)) throw new Error('当前页面不支持剪藏');
  const localItem = await saveLearningQueueItem({ url: pageUrl, title });
  try {
    const res = await fetch(`${DESKTOP_LOCAL_BASE}/companion/clip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-JackYun-Companion': VERSION },
      body: JSON.stringify({ url: pageUrl, title, selection }),
      signal: AbortSignal.timeout(4000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok) return { clippedToDesktop: true, note: data.note, localItem };
    throw new Error(data?.error || `HTTP ${res.status}`);
  } catch (err) {
    return {
      clippedToDesktop: false,
      localItem,
      fallbackReason: err instanceof Error ? err.message : '桌面端未启动，已保存到扩展本地列表',
    };
  }
}

async function askDesktopAiAboutPage({ tabId, url, title, selection } = {}) {
  let finalSelection = String(selection || '').trim();
  let excerpt = '';
  if (!finalSelection && Number.isInteger(tabId)) {
    const captured = await captureTabSelection(tabId);
    finalSelection = captured.selection;
    excerpt = captured.excerpt;
  }
  const contextParts = [
    title ? `网页标题：${title}` : '',
    url ? `网页链接：${url}` : '',
    finalSelection ? `选中内容：\n${finalSelection.slice(0, 1800)}` : (excerpt ? `页面摘要：${excerpt}` : ''),
  ].filter(Boolean);
  const prompt = finalSelection
    ? '请帮我讲解并提炼上面这段网页选中内容的核心要点：'
    : '请结合这个网页的主题帮我梳理核心知识点与学习建议：';
  return openDesktopApp({
    mode: 'float',
    preset: 'ai-quick',
    prompt,
    context: contextParts.join('\n\n'),
  });
}

async function syncDesktopBridge({ allowAutoRenew = true, forceRenew = false } = {}) {
  try {
    const [res, overview] = await Promise.all([
      fetch(`${DESKTOP_SEIUE_BRIDGE_BASE}/bridge-status?source=companion`, {
        method: 'GET',
        headers: { 'X-JackYun-Companion': VERSION },
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      }),
      fetchDesktopOverview(),
    ]);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    const desktopStatus = {
      online: true,
      checkedAt: Date.now(),
      connected: Boolean(data.connected),
      expiresInMinutes: data.expiresInMinutes ?? null,
      needsRenew: Boolean(data.needsRenew),
      renewReason: String(data.renewReason || 'ok'),
      schoolSite: String(data.schoolSite || 'https://chalk-c3.seiue.com/'),
      todayLessonCount: Number(data.todayLessonCount || 0),
    };
    const desktopFocus = data.focus && typeof data.focus === 'object'
      ? { ...data.focus, syncedAt: Date.now() }
      : { active: false, source: 'idle', label: '', strict: false, remainingSec: null, blockedRules: [], allowedRules: [], syncedAt: Date.now() };
    const desktopOverview = overview
      ? {
          version: overview.version || '',
          timetable: overview.timetable || null,
          notesCount: Number(overview.notesCount || 0),
          localAi: overview.localAi || { online: false, servers: [], activeModel: '' },
          checkedAt: overview.checkedAt || Date.now(),
        }
      : null;
    await local.set({ desktopStatus, desktopFocus, ...(desktopOverview ? { desktopOverview } : {}), lastSyncAt: Date.now(), lastSyncError: '' });
    void syncActivityToDesktop();
    void pullWebAiJobsFromDesktop();
    const { seiueBridge } = await local.get(['seiueBridge']);
    if (seiueBridge?.pendingBundle && !seiueBridge.lastSyncOk) {
      await pushSeiueBundleToDesktop(seiueBridge.pendingBundle, false).catch(() => {});
    }
    if ((allowAutoRenew && desktopStatus.needsRenew) || forceRenew) {
      await triggerSeiueAutoRenew(desktopStatus.schoolSite, forceRenew).catch(() => {});
    }
    return { ok: true, desktopStatus, desktopFocus, desktopOverview };
  } catch (err) {
    const offlineStatus = { online: false, checkedAt: Date.now(), error: err instanceof Error ? err.message : 'JackYun Desktop 未运行' };
    await local.set({
      desktopStatus: offlineStatus,
      desktopFocus: { active: false, source: 'idle', label: '', strict: false, remainingSec: null, blockedRules: [], allowedRules: [], syncedAt: Date.now() },
      lastSyncError: offlineStatus.error,
    });
    return { ok: false, desktopStatus: offlineStatus };
  }
}

async function syncNow() {
  return syncDesktopBridge({ allowAutoRenew: true, forceRenew: false });
}

async function getStatus() {
  const [stored, device, prefs] = await Promise.all([local.get(['activity', 'lastSyncAt', 'lastSyncError', 'focus', 'currentAiAutomation', 'desktopStatus', 'desktopFocus']), getDevice(), preferences()]);
  const todayRows = Object.values(stored.activity || {}).filter((item) => item.activityDate === day());
  return { signedIn: true, device, preferences: prefs, todaySeconds: todayRows.reduce((sum, item) => sum + Number(item.activeSeconds || 0), 0), sites: todayRows.sort((a, b) => b.activeSeconds - a.activeSeconds), lastSyncAt: stored.lastSyncAt || 0, lastSyncError: stored.lastSyncError || '', focus: stored.focus || null, desktopStatus: stored.desktopStatus || null, desktopFocus: stored.desktopFocus || null, automation: { available: true, version: VERSION, providers: Object.keys(AI_PROVIDER_URLS), current: stored.currentAiAutomation || null } };
}

function pushSeiueBundleToDesktop(bundle, force = false) {
  const run = seiueSyncQueue.then(async () => {
    if (!bundle || bundle.version !== 1 || bundle.role !== 'student' ||
        typeof bundle.token !== 'string' || bundle.token.length < 16 || bundle.token.length > 4000 ||
        !/^[A-Za-z0-9_-]{1,200}$/.test(bundle.reflectionId || '') ||
        !/^[A-Za-z0-9_-]{1,200}$/.test(bundle.schoolId || '')) {
      throw new Error('SEIUE 连接包字段不完整');
    }
    let school;
    try { school = new URL(bundle.schoolSite); } catch { throw new Error('SEIUE 学校地址无效'); }
    if (school.protocol !== 'https:' || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.seiue\.com$/i.test(school.hostname) ||
        ['api.seiue.com', 'passport.seiue.com'].includes(school.hostname.toLowerCase())) {
      throw new Error('SEIUE 学校地址无效');
    }
    const signature = base64url(await sha256(JSON.stringify([bundle.token, bundle.reflectionId, bundle.schoolId, school.origin])));
    const stored = await local.get(['seiueBridge']);
    const prev = stored.seiueBridge || {};
    if (!force && prev.lastSyncOk && prev.lastSignature === signature && Date.now() - Number(prev.lastSyncAt || 0) < 600000) {
      cleanupAutoRenewTempTab();
      return { ...publicSeiueBridge(prev), synced: true, skippedDuplicate: true, syncedLessons: Number(prev.lessonsCount || 0) };
    }
    const base = { ...prev, lastSignature: signature, lastCapturedAt: Date.now(), pendingBundle: bundle };
    await local.set({ seiueBridge: base });
    try {
      const res = await fetch(`${DESKTOP_SEIUE_BRIDGE_BASE}/bridge-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-JackYun-Companion': VERSION },
        body: JSON.stringify({ helperBundle: bundle }),
        signal: AbortSignal.timeout(30000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) throw new Error(typeof data?.error === 'string' ? data.error : `HTTP ${res.status}`);
      const next = { ...base, lastSyncOk: true, lastSyncAt: Date.now(), lastError: '', lessonsCount: Number(data.result?.syncedLessons || 0) };
      await local.set({ seiueBridge: next });
      cleanupAutoRenewTempTab();
      await syncDesktopBridge({ allowAutoRenew: false }).catch(() => {});
      return { ...publicSeiueBridge(next), synced: true, skippedDuplicate: false, syncedLessons: next.lessonsCount };
    } catch (err) {
      const failed = { ...base, lastSyncOk: false, lastError: err instanceof Error ? err.message : '未检测到运行中的 JackYun Desktop' };
      await local.set({ seiueBridge: failed });
      return { ...publicSeiueBridge(failed), synced: false, skippedDuplicate: false, syncedLessons: 0 };
    }
  });
  seiueSyncQueue = run.catch(() => {});
  return run;
}

function isSeiueCaptureSender(sender) {
  try {
    const url = new URL(sender.url || '');
    return sender.id === chrome.runtime.id && Boolean(sender.tab) && url.protocol === 'https:' &&
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.seiue\.com$/i.test(url.hostname) &&
      !['api.seiue.com', 'passport.seiue.com'].includes(url.hostname.toLowerCase());
  } catch { return false; }
}

function isExtensionPageSender(sender) {
  try {
    return sender.id === chrome.runtime.id && !sender.tab && String(sender.url || '').startsWith(`chrome-extension://${chrome.runtime.id}/`);
  } catch { return false; }
}

async function getPopupBootstrap() {
  await syncDesktopBridge({ allowAutoRenew: false }).catch(() => {});
  const [stored, [currentTab]] = await Promise.all([
    local.get(['activity', 'lastSyncAt', 'lastSyncError', 'focus', 'currentAiAutomation', 'device', 'preferences', 'safeguard', 'tools', 'adblock', 'betaAiLogs', 'seiueBridge', 'desktopStatus', 'desktopFocus', 'desktopOverview']),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);
  const previousDevice = stored.device && typeof stored.device === 'object' ? stored.device : {};
  const device = buildDevice(previousDevice);
  if (JSON.stringify(device) !== JSON.stringify(previousDevice)) await local.set({ device });
  const prefs = { ...DEFAULT_PREFERENCES, ...(stored.preferences || {}) };
  const todayRows = Object.values(stored.activity || {}).filter((item) => item.activityDate === day());
  const safeguardRaw = stored.safeguard && typeof stored.safeguard === 'object' ? stored.safeguard : {};
  return {
    status: {
      signedIn: true, device, preferences: prefs,
      todaySeconds: todayRows.reduce((sum, item) => sum + Number(item.activeSeconds || 0), 0),
      sites: todayRows.sort((a, b) => b.activeSeconds - a.activeSeconds),
      lastSyncAt: stored.lastSyncAt || 0, lastSyncError: stored.lastSyncError || '', focus: stored.focus || null,
      desktopStatus: stored.desktopStatus || null,
      desktopFocus: stored.desktopFocus || null,
      desktopOverview: stored.desktopOverview || null,
      automation: { available: true, version: VERSION, providers: Object.keys(AI_PROVIDER_URLS), current: stored.currentAiAutomation || null },
    },
    safeguard: {
      ...DEFAULT_SAFEGUARD, ...safeguardRaw,
      activeCategories: { ...DEFAULT_SAFEGUARD.activeCategories, ...(safeguardRaw.activeCategories || {}) },
      customSites: Array.isArray(safeguardRaw.customSites) ? safeguardRaw.customSites.slice(0, 1000) : [],
      customEducationHosts: normalizeHostList(safeguardRaw.customEducationHosts),
      customEntertainmentHosts: normalizeHostList(safeguardRaw.customEntertainmentHosts),
    },
    tools: { ...DEFAULT_TOOLS, ...(stored.tools || {}) },
    adblock: normalizeAdblockConfig({ ...DEFAULT_ADBLOCK, ...(stored.adblock || {}) }),
    adblockTempAllowlist: await getAdblockTempAllowlist(),
    betaAiLogs: Array.isArray(stored.betaAiLogs) ? stored.betaAiLogs : [],
    seiueBridge: publicSeiueBridge(stored.seiueBridge),
    desktopStatus: stored.desktopStatus || null,
    desktopFocus: stored.desktopFocus || null,
    desktopOverview: stored.desktopOverview || null,
    currentTab: currentTab || null,
  };
}

async function sendDesktopFocusAction(payload) {
  try {
    const res = await fetch(`${DESKTOP_LOCAL_BASE}/companion/focus-action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-JackYun-Companion': VERSION },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(4000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.ok) return data;
  } catch { /* Desktop may be offline; local timer still runs. */ }
  return null;
}

async function startFocus(minutes) {
  const focus = { id: uuid(), minutes, startedAt: new Date().toISOString(), endsAt: Date.now() + minutes * 60000 };
  await local.set({ focus });
  chrome.alarms.create('focus-complete', { when: focus.endsAt });
  await sendDesktopFocusAction({ action: 'start', minutes, label: `Companion 专注 ${minutes} 分钟` });
  await syncDesktopBridge({ allowAutoRenew: false }).catch(() => {});
  return focus;
}

async function stopFocus() {
  await local.set({ focus: null });
  chrome.alarms.clear('focus-complete');
  await sendDesktopFocusAction({ action: 'stop' });
  await syncDesktopBridge({ allowAutoRenew: false }).catch(() => {});
  return true;
}

async function importLiteData(payload) {
  if (!payload || typeof payload !== 'object' || !payload.daily || typeof payload.daily !== 'object') throw new Error('不是有效的 Companion Lite 备份');
  const stored = await local.get(['activity']);
  const activity = stored.activity || {};
  let imported = 0;
  for (const [activityDate, record] of Object.entries(payload.daily).slice(-365)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(activityDate) || !record?.sites || typeof record.sites !== 'object') continue;
    for (const [rawHost, rawSeconds] of Object.entries(record.sites).slice(0, 200)) {
      const hostname = String(rawHost).trim().toLowerCase().replace(/^www\./, '');
      const seconds = Math.min(86400, Math.max(0, Math.round(Number(rawSeconds) || 0)));
      if (!hostname || !seconds) continue;
      const key = `${activityDate}|${hostname}`;
      const current = activity[key] || { activityDate, resourceKey: hostname, hostname, category: '其他学习', activeSeconds: 0, visits: 0 };
      current.activeSeconds = Math.max(Number(current.activeSeconds || 0), seconds);
      activity[key] = current;
      imported += 1;
    }
  }
  const currentPreferences = await preferences();
  const liteSettings = payload.settings && typeof payload.settings === 'object' ? payload.settings : {};
  const nextPreferences = {
    ...currentPreferences,
    enabled: liteSettings.enabled !== false,
    countAI: liteSettings.countAI !== false,
    goalMinutes: Math.min(1440, Math.max(10, Math.round(Number(liteSettings.goalMinutes) || currentPreferences.goalMinutes))),
    idleSeconds: [30, 60, 120, 300].includes(Number(liteSettings.idleSeconds)) ? Number(liteSettings.idleSeconds) : currentPreferences.idleSeconds,
  };
  await local.set({ activity, preferences: nextPreferences, liteImportedAt: Date.now() });
  return { imported };
}

function setupContextMenus() {
  if (!chrome.contextMenus?.removeAll) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'jy-ask-ai',
      title: '用 JackYun Desktop 悬浮 AI 讲解',
      contexts: ['selection', 'page'],
    });
    chrome.contextMenus.create({
      id: 'jy-clip-note',
      title: '剪藏到 JackYun Desktop 笔记库',
      contexts: ['selection', 'page'],
    });
    chrome.contextMenus.create({
      id: 'jy-open-focus',
      title: '打开 JackYun Desktop 专注中心',
      contexts: ['page'],
    });
  });
}

if (chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === 'jy-ask-ai') {
      void askDesktopAiAboutPage({
        tabId: tab?.id,
        url: info.pageUrl || tab?.url || '',
        title: tab?.title || '',
        selection: info.selectionText || '',
      }).catch(() => {});
    } else if (info.menuItemId === 'jy-clip-note') {
      void clipPageToDesktop({
        url: info.pageUrl || tab?.url || '',
        title: tab?.title || '',
        selection: info.selectionText || '',
      }).catch(() => {});
    } else if (info.menuItemId === 'jy-open-focus') {
      void openDesktopApp({ mode: 'main', path: '/focus' }).catch(() => {});
    }
  });
}

chrome.runtime.onInstalled.addListener((details) => {
  chrome.alarms.create('desktop-heartbeat', { periodInMinutes: 1 });
  setupContextMenus();
  reinjectCompanionBridge().catch((error) => local.set({ bridgeInjectionError: error.message || String(error) }));
  getDevice().then(() => syncDesktopBridge({ allowAutoRenew: true })).catch(() => {});
  adblockConfig().then(async (config) => {
    await local.set({ adblock: config });
    await applyAdblockRules(config);
    if (details.reason === 'install') {
      await local.set({ onboardingSeen: false });
    }
  }).catch((error) => local.set({ adblockError: error.message || String(error) }));
});
chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create('desktop-heartbeat', { periodInMinutes: 1 });
  setupContextMenus();
  syncDesktopBridge({ allowAutoRenew: true }).catch(() => {});
  adblockConfig().then(applyAdblockRules).catch((error) => local.set({ adblockError: error.message || String(error) }));
});
const INBOX_QUEUE_KEY = 'desktopInboxQueueV1';
const INBOX_PAIRING_KEY = 'desktopInboxPairingV1';
let inboxWork = Promise.resolve();
function withInboxLock(work) {
  const next = inboxWork.catch(() => {}).then(work);
  inboxWork = next;
  return next;
}
async function inboxStatus() {
  const stored = await local.get([INBOX_QUEUE_KEY, INBOX_PAIRING_KEY]);
  return { paired: Boolean(stored[INBOX_PAIRING_KEY]), items: (stored[INBOX_QUEUE_KEY] || []).map(({ id, title, status, error, receivedAt }) => ({ id, title, status, error, receivedAt })) };
}
async function syncInboxUnlocked() {
  const stored = await local.get([INBOX_QUEUE_KEY, INBOX_PAIRING_KEY]);
  const queue = stored[INBOX_QUEUE_KEY] || [];
  const key = stored[INBOX_PAIRING_KEY];
  if (!key) return inboxStatus();
  for (const item of queue) {
    if (item.status === 'sent') continue;
    try {
      const hello = await fetch(`${DESKTOP_LOCAL_BASE}/companion-inbox/hello`, { signal: AbortSignal.timeout(5000) });
      const info = await hello.json();
      if (!hello.ok || info.protocol !== 1 || !info.capabilities?.includes('clips')) throw new Error('桌面端版本不兼容，请更新');
      if (item.clip.image && !info.capabilities.includes('images')) throw new Error('桌面端暂不支持图片');
      const response = await fetch(`${DESKTOP_LOCAL_BASE}/companion-inbox/clips`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-JackYun-Pairing': key }, body: JSON.stringify(item.clip), signal: AbortSignal.timeout(15000) });
      if (response.status === 401) throw new Error('配对已失效，请重新输入配对码');
      if (!response.ok) throw new Error(`发送失败（HTTP ${response.status}）`);
      const result = await response.json();
      if (result.protocol !== 1 || result.id !== item.clip.id || !result.receivedAt) throw new Error('桌面端回执无效，内容保留在队列中');
      item.status = 'sent'; item.receivedAt = result.receivedAt; item.error = ''; delete item.clip;
    } catch (error) {
      item.status = 'queued'; item.error = error instanceof TypeError ? '桌面端未连接，稍后自动重试' : String(error.message || error);
      await local.set({ [INBOX_QUEUE_KEY]: queue });
      break;
    }
    await local.set({ [INBOX_QUEUE_KEY]: queue });
  }
  return inboxStatus();
}
function syncInbox() { return withInboxLock(syncInboxUnlocked); }
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'desktop-heartbeat' || alarm.name === 'companion-sync') {
    await Promise.allSettled([syncDesktopBridge({ allowAutoRenew: true }), syncInbox()]);
  }
  if (alarm.name === 'focus-complete') {
    const stored = await local.get(['focus', 'pendingFocus']);
    if (!stored.focus) return;
    const completedAt = new Date().toISOString();
    const entry = { id: stored.focus.id, durationSeconds: stored.focus.minutes * 60, startedAt: stored.focus.startedAt, completedAt };
    await local.set({ focus: null, pendingFocus: [...(stored.pendingFocus || []), entry] });
    try {
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tabs[0]?.id) await chrome.tabs.sendMessage(tabs[0].id, { type: 'FOCUS_COMPLETE_REMINDER', message: `已完成 ${stored.focus.minutes} 分钟专注。` });
    } catch { /* Ignore */ }
    await syncDesktopBridge({ allowAutoRenew: false }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (typeof message?.type === 'string' && message.type.startsWith('INBOX_')) {
      if (!isExtensionPageSender(sender)) throw new Error('仅扩展页面可操作收件箱');
      if (message.type === 'INBOX_STATUS') return inboxStatus();
      if (message.type === 'INBOX_PAIR') {
        const key = String(message.key || '').trim().toLowerCase();
        if (!/^[a-f0-9]{48}$/i.test(key)) throw new Error('配对码应为 48 位十六进制字符');
        return withInboxLock(async () => { await local.set({ [INBOX_PAIRING_KEY]: key }); return syncInboxUnlocked(); });
      }
      if (message.type === 'INBOX_SYNC') return syncInbox();
      if (message.type === 'INBOX_CAPTURE') return withInboxLock(async () => {
        const clip = message.clip || {};
        const parsed = new URL(String(clip.url || ''));
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.href.length > 4096) throw new Error('仅支持保存 HTTP 或 HTTPS 网页');
        if (clip.image && (typeof clip.image.data !== 'string' || clip.image.data.length > 2796204 || !/^image\/(png|jpeg|webp|gif)$/.test(clip.image.type))) throw new Error('图片格式不支持或超过 2 MiB');
        const stored = await local.get([INBOX_QUEUE_KEY]);
        const queue = stored[INBOX_QUEUE_KEY] || [];
        const entry = { id: crypto.randomUUID(), url: parsed.href, title: String(clip.title || '').slice(0, 240), selection: String(clip.selection || '').slice(0, 16000), ...(clip.image ? { image: clip.image } : {}) };
        const newItem = { id: entry.id, title: entry.title || entry.url, status: 'queued', clip: entry };
        // Account for all extension storage and leave room for unrelated settings.
        const usedBytes = await chrome.storage.local.getBytesInUse(null);
        const queueBytes = new TextEncoder().encode(JSON.stringify(queue)).length;
        const maxBytes = 9 * 1024 * 1024;
        let nextQueue = [...queue, newItem];
        let estimate = usedBytes - queueBytes + new TextEncoder().encode(JSON.stringify(nextQueue)).length;
        while (estimate > maxBytes && nextQueue.some(item => item.status === 'sent')) {
          const firstSent = nextQueue.findIndex(item => item.status === 'sent');
          nextQueue.splice(firstSent, 1);
          estimate = usedBytes - queueBytes + new TextEncoder().encode(JSON.stringify(nextQueue)).length;
        }
        if (estimate > maxBytes) throw new Error('扩展存储空间不足，待发送资料均已保留。请先连接桌面端发送后重试');
        try { await local.set({ [INBOX_QUEUE_KEY]: nextQueue }); }
        catch { throw new Error('无法保存资料到扩展存储，待发送资料均已保留。请释放空间后重试'); }
        return syncInboxUnlocked();
      });
    }
    if (message.type === 'SEIUE_TOKEN_CAPTURED') {
      if (!isSeiueCaptureSender(sender)) throw new Error('不允许的 SEIUE 捕获来源');
      let school;
      try { school = new URL(message.bundle?.schoolSite); } catch { throw new Error('SEIUE 学校地址无效'); }
      if (school.origin !== new URL(sender.url).origin) throw new Error('SEIUE 学校地址与当前页面不匹配');
      return pushSeiueBundleToDesktop(message.bundle, false);
    }
    if (message.type === 'SEIUE_BRIDGE_SYNC_NOW') {
      if (!isExtensionPageSender(sender)) throw new Error('仅允许扩展弹窗触发同步');
      const stored = await local.get(['seiueBridge']);
      if (stored.seiueBridge?.pendingBundle) {
        return pushSeiueBundleToDesktop(stored.seiueBridge.pendingBundle, true);
      }
      return syncDesktopBridge({ allowAutoRenew: true, forceRenew: false });
    }
    if (message.type === 'SEIUE_AUTO_RENEW_NOW') {
      const stored = await local.get(['desktopStatus']);
      return triggerSeiueAutoRenew(stored.desktopStatus?.schoolSite || 'https://chalk-c3.seiue.com/', true);
    }
    if (message.type === 'OPEN_DESKTOP_APP') {
      return openDesktopApp(message.payload || {});
    }
    if (message.type === 'CLIP_TO_DESKTOP') {
      const payload = message.payload || {};
      let selection = String(payload.selection || '');
      if (!selection && Number.isInteger(payload.tabId)) {
        selection = (await captureTabSelection(payload.tabId)).selection;
      }
      return clipPageToDesktop({ url: payload.url, title: payload.title, selection });
    }
    if (message.type === 'ASK_DESKTOP_AI_PAGE') {
      return askDesktopAiAboutPage(message.payload || {});
    }
    if (message.type === 'DESKTOP_FOCUS_GET') {
      const stored = await local.get(['desktopFocus']);
      return stored.desktopFocus || { active: false, blockedRules: [], allowedRules: [] };
    }
    if (message.type === 'DESKTOP_FOCUS_LOG_BLOCK') {
      return sendDesktopFocusAction({ action: 'log-block', url: message.payload?.url || '', title: message.payload?.title || '' });
    }
    if (message.type === 'ACTIVITY') return recordActivity(message.payload);
    if (message.type === 'POPUP_BOOTSTRAP') return getPopupBootstrap();
    if (message.type === 'STATUS') return getStatus();
    if (message.type === 'SYNC') return syncDesktopBridge({ allowAutoRenew: true, forceRenew: false });
    if (message.type === 'START_FOCUS') return startFocus(Number(message.minutes) === 50 ? 50 : 25);
    if (message.type === 'STOP_FOCUS') return stopFocus();
    if (message.type === 'SAVE_PREFERENCES') { const next = { ...DEFAULT_PREFERENCES, ...message.preferences }; await local.set({ preferences: next }); return next; }
    if (message.type === 'SAVE_PAGE') return saveLearningQueueItem(message.page);
    if (message.type === 'GET_QUEUE') return getLearningQueue();
    if (message.type === 'IMPORT_LITE') return importLiteData(message.payload);
    if (message.type === 'SAFEGUARD_GET_CONFIG') return safeguardConfig();
    if (message.type === 'SAFEGUARD_SAVE_CONFIG') return saveSafeguardConfig(message.payload);
    if (message.type === 'SAFEGUARD_GET_SESSION') return getSafeguardSession(message.hostname);
    if (message.type === 'SAFEGUARD_SET_SESSION') return setSafeguardSession(message.payload);
    if (message.type === 'TOOLS_GET_CONFIG') return toolsConfig();
    if (message.type === 'TOOLS_SAVE_CONFIG') return saveToolsConfig(message.payload);
    if (message.type === 'ADBLOCK_GET_CONFIG') return adblockConfig();
    if (message.type === 'ADBLOCK_SAVE_CONFIG') return saveAdblockConfig(message.payload);
    if (message.type === 'ADBLOCK_REPORT_COSMETIC') { await reportAdblockCosmetic(sender.tab?.id, message.count); return true; }
    if (message.type === 'ADBLOCK_ADD_CUSTOM_RULE') return addCustomAdblockRule(message.rule);
    if (message.type === 'ADBLOCK_GET_STATS') return getAdblockStats(message.tabId);
    if (message.type === 'ADBLOCK_SYNC_GITHUB_RULES') return syncGithubAdblockRules();
    if (message.type === 'ADBLOCK_GET_SITE_STATE') return getAdblockSiteState(message.hostname || sender.tab?.url);
    if (message.type === 'ADBLOCK_PAUSE_SITE_ONCE') return pauseAdblockSiteOnce(message.hostname || sender.tab?.url);
    if (message.type === 'ADBLOCK_RESUME_SITE_TEMP') return resumeAdblockSiteTemp(message.hostname || sender.tab?.url);
    if (message.type === 'ADBLOCK_ALLOW_SITE_PERMANENT') return allowAdblockSitePermanent(message.hostname || sender.tab?.url);
    if (message.type === 'AI_LIST_CONVERSATIONS') return listAiConversations(message.provider);
    if (message.type === 'AI_LIST_MODELS') return listAiModels(message.provider);
    if (message.type === 'AI_WEB_PROMPT') {
      try { return await sendPromptToAiWebsite(message.payload, sender.tab?.id); }
      catch (error) {
        await notifyAiStatus(sender.tab?.id, message.payload || {}, 'error', '自动处理未完成。', { error: error.message || String(error) });
        throw error;
      }
    }
    if (message.type === 'CUE_QUIZ_PULL') return pullCueQuizFromDesktop(sender.tab?.id);
    if (message.type === 'CUE_QUIZ_COMMAND') return sendCueQuizCommandToDesktop(message.payload || {});
    if (message.type === 'WEB_AI_PULL') return pullWebAiJobsFromDesktop();
    if (message.type === 'BETA_AI_LOGS') { const stored = await local.get(['betaAiLogs']); return stored.betaAiLogs || []; }
    if (message.type === 'VPN_GET_STATE') return getVpnDiagnosticsState();
    if (message.type === 'VPN_RUN_DIAGNOSTICS') return runVpnDiagnostics(message.payload || {});
    if (message.type === 'VPN_CLEAR_HISTORY') return clearVpnDiagnosticsHistory();
    if (message.type === 'VPN_RENAME_NODE') return renameVpnNode(message.payload || {});
    if (message.type === 'OPEN_ONBOARDING') return chrome.tabs.create({ url: chrome.runtime.getURL('onboarding.html') });
    if (message.type === 'ONBOARDING_COMPLETE') { await local.set({ onboardingSeen: true }); return true; }
    return null;
  })().then((result) => sendResponse({ ok: true, result })).catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
  return true;
});

/* ================= ChatGPT CUE Quiz Bidirectional Bridge ================= */
let cueQuizLastHandledSeq = 0;
let cueQuizPullInFlight = false;

async function deliverCueQuizToChatGpt(job, preferredTabId) {
  let targetTab = null;
  if (job.mode !== 'new') {
    const tabs = await chrome.tabs.query({ url: ['https://chatgpt.com/*'] });
    if (tabs.length) {
      targetTab =
        (Number.isInteger(preferredTabId) ? tabs.find((t) => t.id === preferredTabId) : null) ||
        tabs.find((t) => t.active && t.lastAccessed) ||
        tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
    }
  }
  if (!targetTab) {
    targetTab = await chrome.tabs.create({ url: 'https://chatgpt.com/', active: true });
    await new Promise((resolve) => {
      const deadline = Date.now() + 10_000;
      const check = () => {
        chrome.tabs.get(targetTab.id, (tab) => {
          if (chrome.runtime.lastError || !tab || tab.status === 'complete' || Date.now() > deadline) {
            resolve();
            return;
          }
          setTimeout(check, 250);
        });
      };
      setTimeout(check, 400);
    });
  } else {
    try {
      await chrome.tabs.update(targetTab.id, { active: true });
      if (Number.isInteger(targetTab.windowId)) {
        await chrome.windows.update(targetTab.windowId, { focused: true }).catch(() => {});
      }
    } catch { /* ignore focus errors */ }
  }

  let delivered = false;
  let lastError = '';
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      const resp = await chrome.tabs.sendMessage(targetTab.id, { type: 'CUE_QUIZ_INJECT', job });
      if (resp?.ok) {
        delivered = true;
        break;
      }
      lastError = resp?.error || '页面尚未准备好';
    } catch (error) {
      lastError = error?.message || String(error);
    }
    await new Promise((r) => setTimeout(r, 350));
  }

  try {
    await fetch(`${DESKTOP_LOCAL_BASE}/companion/cue-quiz/ack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-JackYun-Companion': '1' },
      body: JSON.stringify({
        seq: job.seq,
        ok: delivered,
        tabUrl: targetTab?.url || 'https://chatgpt.com/',
        error: delivered ? '' : lastError,
      }),
    });
  } catch { /* ignore ack network error */ }
  return { delivered, error: delivered ? '' : lastError };
}

async function pullCueQuizFromDesktop(senderTabId) {
  if (cueQuizPullInFlight) return { ok: true, skipped: true };
  cueQuizPullInFlight = true;
  try {
    const res = await fetch(`${DESKTOP_LOCAL_BASE}/companion/cue-quiz/pull?afterSeq=${cueQuizLastHandledSeq}`, {
      method: 'GET',
      headers: { 'X-JackYun-Companion': '1' },
    });
    if (!res.ok) return { ok: false };
    const data = await res.json().catch(() => null);
    if (!data || !data.ok) return { ok: false };
    if (data.pendingSend && data.pendingSend.seq > cueQuizLastHandledSeq) {
      cueQuizLastHandledSeq = data.pendingSend.seq;
      await deliverCueQuizToChatGpt(data.pendingSend, senderTabId);
    }
    return { ok: true, sessionMeta: data.sessionMeta || null };
  } catch {
    return { ok: false };
  } finally {
    cueQuizPullInFlight = false;
  }
}

async function sendCueQuizCommandToDesktop(payload) {
  const res = await fetch(`${DESKTOP_LOCAL_BASE}/companion/cue-quiz/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-JackYun-Companion': '1' },
    body: JSON.stringify(payload || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || '无法同步指令到 JackYun Desktop');
  return data;
}

/* ================= Desktop Web AI Relay (ChatGPT / Gemini / Claude / DeepSeek / Qwen / Perplexity) ================= */
let webAiPullInFlight = false;
let webAiRunningRequestId = null;

async function postWebAiRelayProgress(requestId, stage, detail, extra = {}) {
  try {
    await fetch(`${DESKTOP_LOCAL_BASE}/companion/web-ai/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-JackYun-Companion': VERSION },
      body: JSON.stringify({
        requestId,
        stage,
        detail: String(detail || ''),
        ...(typeof extra.reply === 'string' ? { reply: extra.reply } : {}),
        ...(typeof extra.error === 'string' && extra.error ? { error: extra.error } : {}),
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch { /* ignore desktop offline */ }
}

async function detectOpenAiProviders() {
  try {
    if (!chrome.tabs?.query) return [];
    const tabs = await chrome.tabs.query({});
    const found = new Set();
    for (const tab of tabs) {
      if (!tab?.url) continue;
      for (const [provider, base] of Object.entries(AI_PROVIDER_URLS)) {
        try {
          if (tab.url.startsWith(new URL(base).origin)) found.add(provider);
        } catch {}
      }
    }
    return [...found];
  } catch {
    return [];
  }
}

async function pullWebAiJobsFromDesktop() {
  if (webAiPullInFlight || webAiRunningRequestId) return { ok: true, busy: true };
  webAiPullInFlight = true;
  try {
    const openProviders = await detectOpenAiProviders();
    const qs = new URLSearchParams({ openProviders: openProviders.join(',') });
    const res = await fetch(`${DESKTOP_LOCAL_BASE}/companion/web-ai/pull?${qs.toString()}`, {
      method: 'GET',
      headers: { 'X-JackYun-Companion': VERSION },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return { ok: false };
    const data = await res.json().catch(() => null);
    const job = data?.job;
    if (!job || !job.requestId) return { ok: true, job: null };

    webAiRunningRequestId = job.requestId;
    void (async () => {
      try {
        await sendPromptToAiWebsite({ ...job, desktopRelay: true }, null);
      } catch (error) {
        await postWebAiRelayProgress(
          job.requestId,
          'error',
          '网页大模型执行失败',
          { error: error instanceof Error ? error.message : String(error) },
        );
      } finally {
        webAiRunningRequestId = null;
      }
    })();
    return { ok: true, started: job.requestId };
  } catch {
    return { ok: false };
  } finally {
    webAiPullInFlight = false;
  }
}

// Keep a gentle background check so even if ChatGPT/Gemini isn't open yet, Desktop push opens it automatically
if (typeof chrome !== 'undefined' && chrome.alarms?.create) {
  chrome.alarms.create('jackyun-cue-quiz-poll', { periodInMinutes: 0.5 });
}
if (typeof chrome !== 'undefined' && chrome.alarms?.onAlarm?.addListener) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name === 'jackyun-cue-quiz-poll' || alarm?.name === 'desktop-heartbeat') {
      void pullCueQuizFromDesktop();
      void pullWebAiJobsFromDesktop();
    }
  });
}
// Immediate heartbeat + fast polling while the MV3 service worker is active so Desktop Web AI Relay responds within seconds
void pullWebAiJobsFromDesktop();
setInterval(() => { void pullWebAiJobsFromDesktop(); }, 3000);

/* ================= VPN & Node Diagnostics Engine ================= */
const VPN_STORAGE_KEY = 'vpnDiagnosticsState';
const VPN_MAX_HISTORY = 12;

const VPN_DC_KEYWORDS = [
  'amazon', 'aws', 'google cloud', 'microsoft', 'azure', 'digitalocean', 'vultr',
  'linode', 'akamai', 'hetzner', 'ovh', 'choopa', 'oracle', 'alibaba', 'aliyun',
  'tencent', 'huawei', 'cloudflare', 'fastly', 'leaseweb', 'datacamp', 'm247',
  'zenlayer', 'packet', 'equinix', 'hosting', 'datacenter', 'data center', 'server',
  'cloud', 'vps', 'colocation', 'dedi', 'scaleway', 'upcloud', 'racknerd', 'bandwagon',
  'it7', 'dmit', 'misaka', 'xtom', 'gcore', 'cdn77',
];

async function vpnFetchWithTimeout(url, options = {}, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { cache: 'no-store', redirect: 'follow', ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function classifyVpnIpQuality(globalGeo, cfTrace, domesticGeo, crossSources = [], ipv6 = null) {
  const notes = [];
  const ispText = `${globalGeo?.isp || ''} ${globalGeo?.org || ''}`.toLowerCase();
  const isDatacenter = VPN_DC_KEYWORDS.some((kw) => ispText.includes(kw));
  let ipType = '待识别';
  if (globalGeo?.ip) {
    ipType = isDatacenter ? '机房 / 云服务器 IP' : 'ISP / 家宽倾向';
  }

  const countryCodes = new Set();
  for (const src of crossSources) {
    if (src.countryCode) countryCodes.add(src.countryCode);
  }
  if (cfTrace?.loc) countryCodes.add(cfTrace.loc);
  const mismatch = countryCodes.size > 1;
  if (mismatch) {
    notes.push(`多源归属地不一致（检测到 ${[...countryCodes].join(' / ')}），可能为广播 IP 或 Anycast 路由`);
  } else if (countryCodes.size === 1 && crossSources.length >= 2) {
    notes.push(`多源交叉核验一致（${crossSources.length} 个定位源均指向 ${[...countryCodes][0]}）`);
  }

  if (cfTrace?.warp && cfTrace.warp !== 'off') {
    notes.push(`检测到 Cloudflare WARP（${cfTrace.warp}）叠加出口`);
  }

  let riskScore = 0;
  if (isDatacenter) riskScore += 2;
  if (mismatch) riskScore += 2;
  if (cfTrace?.warp && cfTrace.warp !== 'off') riskScore += 1;
  const riskLevel = riskScore >= 4 ? '高风险' : (riskScore >= 2 ? '中等风险' : '低风险');
  if (isDatacenter) {
    notes.push('出口属于机房/云服务商段，部分 AI 或流媒体风控可能更严格');
  } else if (globalGeo?.ip) {
    notes.push('运营商特征偏向普通 ISP，纯净度与解锁兼容性相对更好');
  }

  let routingMode = '未知';
  const overseasIp = globalGeo?.ip || cfTrace?.ip || '';
  const domesticIp = domesticGeo?.ip || '';
  if (overseasIp && domesticIp) {
    if (overseasIp === domesticIp) {
      if ((globalGeo?.countryCode || cfTrace?.loc) === 'CN') {
        routingMode = '直连模式（未走海外代理）';
        notes.push('国内外出口 IP 一致且位于中国大陆，当前未启用海外代理');
      } else {
        routingMode = '全局代理';
        notes.push('国内外探针均走同一海外出口，访问国内网站可能绕路');
      }
    } else {
      routingMode = '智能分流';
      notes.push('海外与国内出口分离，规则分流工作正常');
    }
  } else if (overseasIp) {
    routingMode = (globalGeo?.countryCode || cfTrace?.loc) === 'CN' ? '疑似直连' : '仅检测到海外出口';
  } else if (domesticIp) {
    routingMode = '仅检测到国内直连';
  }

  if (ipv6?.supported) {
    notes.push(`检测到 IPv6 双栈出口（${ipv6.ip}），建议确认代理规则已同步接管 IPv6`);
  }

  return { routingMode, ipType, riskLevel, isDatacenter, mismatch, notes };
}

function isVpnIpv4(ip) {
  return typeof ip === 'string' && /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(ip.trim());
}

function isVpnIpv6(ip) {
  return typeof ip === 'string' && (ip.match(/:/g) || []).length >= 2 && /^[0-9a-f:]+$/i.test(ip.trim());
}

function evaluateVpnPrivacy(geo, clientChecks = {}) {
  const webrtc = clientChecks?.webrtc || null;
  const browserTz = String(clientChecks?.browserTimezone || '').trim();
  const nodeTz = String(geo?.global?.timezone || '').trim();
  const knownProxyIps = new Set([
    geo?.ipv4,
    geo?.ipv6?.ip,
    geo?.global?.ip,
    geo?.cfTrace?.ip,
    ...(Array.isArray(geo?.crossSources) ? geo.crossSources.map((s) => s.ip) : []),
  ].filter(Boolean));
  const domesticIp = geo?.domestic?.ip || '';

  const checks = [];
  if (webrtc) {
    const publicIps = (Array.isArray(webrtc.publicIps) ? webrtc.publicIps : []).filter((ip) => isVpnIpv4(ip) || isVpnIpv6(ip));
    const localIps = Array.isArray(webrtc.localIps) ? webrtc.localIps : [];
    const leakedDomestic = domesticIp && publicIps.includes(domesticIp) && !knownProxyIps.has(domesticIp);
    const leakedOther = knownProxyIps.size > 0 && publicIps.some((ip) => !knownProxyIps.has(ip));
    if (leakedDomestic || leakedOther) {
      checks.push({ id: 'webrtc', name: 'WebRTC 泄漏', status: 'bad', value: '检测到公网 IP 暴露', detail: `STUN 返回 ${publicIps.join(', ')}，与代理出口不一致` });
    } else if (publicIps.length > 0) {
      checks.push({ id: 'webrtc', name: 'WebRTC 泄漏', status: 'ok', value: '无泄漏（与代理一致）', detail: `返回出口 ${publicIps[0]}` });
    } else if (localIps.length > 0) {
      checks.push({ id: 'webrtc', name: 'WebRTC 泄漏', status: 'ok', value: '安全（仅内网 / mDNS）', detail: '未暴露公网真实 IP' });
    } else {
      checks.push({ id: 'webrtc', name: 'WebRTC 泄漏', status: 'ok', value: webrtc.supported === false ? '浏览器已禁用' : '安全（无暴露）', detail: '未发现 STUN 公网候选地址' });
    }
  } else {
    checks.push({ id: 'webrtc', name: 'WebRTC 泄漏', status: 'unknown', value: '待检测', detail: '点击隐私泄漏检测运行' });
  }

  if (browserTz && nodeTz) {
    const same = browserTz === nodeTz;
    checks.push({ id: 'timezone', name: '时区一致性', status: same ? 'ok' : 'warn', value: same ? '完全一致' : '存在时区偏移', detail: `系统 ${browserTz} vs 节点 ${nodeTz}` });
  } else {
    checks.push({ id: 'timezone', name: '时区一致性', status: 'unknown', value: browserTz || '待检测', detail: nodeTz ? `节点时区 ${nodeTz}` : '需先完成定位检测' });
  }

  if (geo?.ipv6) {
    checks.push({ id: 'ipv6', name: 'IPv6 暴露', status: geo.ipv6.supported ? 'warn' : 'ok', value: geo.ipv6.supported ? '已启用双栈' : '未暴露（纯 IPv4）', detail: geo.ipv6.supported ? `出口 ${geo.ipv6.ip.slice(0, 24)}…` : '避免 IPv6 绕过代理直连' });
  } else {
    checks.push({ id: 'ipv6', name: 'IPv6 暴露', status: 'unknown', value: '待检测', detail: '需先运行定位检测' });
  }

  if (geo?.routingMode && geo.routingMode !== '未知') {
    const isSmart = geo.routingMode === '智能分流';
    const isDirect = geo.routingMode.includes('直连');
    checks.push({ id: 'routing', name: '分流与出口安全', status: isSmart ? 'ok' : (isDirect ? 'bad' : 'warn'), value: geo.routingMode, detail: isSmart ? '国内外出口清晰分离' : (isDirect ? '海外流量未走代理' : '建议检查分流规则') });
  } else {
    checks.push({ id: 'routing', name: '分流与出口安全', status: 'unknown', value: '待检测', detail: '需先运行定位检测' });
  }

  const okCount = checks.filter((c) => c.status === 'ok').length;
  const badCount = checks.filter((c) => c.status === 'bad').length;
  const summary = badCount > 0 ? `发现 ${badCount} 项风险` : (okCount === checks.length ? '全部通过' : `${okCount}/${checks.length} 正常`);
  return { checks, summary, okCount, badCount };
}

function scoreVpnNodeQuality({ geo, latency, speed, services, privacy }) {
  let score = 0;
  let maxWeight = 0;
  const reasons = [];
  const breakdown = { latency: null, speed: null, services: null, purity: null, privacy: null };

  if (latency && latency.avgMs != null) {
    maxWeight += 30;
    let pts = 30;
    if (latency.avgMs > 600) pts -= 22;
    else if (latency.avgMs > 350) pts -= 14;
    else if (latency.avgMs > 200) pts -= 7;
    else if (latency.avgMs > 120) pts -= 3;
    if ((latency.jitterMs || 0) > 100) pts -= 6;
    else if ((latency.jitterMs || 0) > 45) pts -= 3;
    if ((latency.lossPct || 0) >= 40) pts -= 12;
    else if ((latency.lossPct || 0) > 0) pts -= 6;
    const clamped = Math.max(0, pts);
    score += clamped;
    breakdown.latency = Math.round((clamped / 30) * 100);
    if (latency.avgMs > 350) reasons.push(`节点延迟偏高（${latency.avgMs} ms）`);
    if ((latency.jitterMs || 0) > 50) reasons.push(`网络抖动较大（${latency.jitterMs} ms）`);
    if ((latency.lossPct || 0) > 0) reasons.push(`检测到 ${latency.lossPct}% 探针超时/丢包`);
  }

  if (speed && speed.downloadMbps != null) {
    maxWeight += 25;
    const effectiveMbps = speed.uploadMbps != null
      ? Math.max(speed.downloadMbps, Number(((speed.downloadMbps + speed.uploadMbps) / 2).toFixed(1)))
      : speed.downloadMbps;
    let pts = 0;
    if (effectiveMbps >= 80) pts = 25;
    else if (effectiveMbps >= 45) pts = 22;
    else if (effectiveMbps >= 20) pts = 18;
    else if (effectiveMbps >= 8) pts = 12;
    else if (effectiveMbps >= 2) pts = 7;
    else pts = 3;
    score += pts;
    breakdown.speed = Math.round((pts / 25) * 100);
    if (effectiveMbps < 8) reasons.push(`下载带宽偏低（${effectiveMbps} Mbps）`);
  }

  if (Array.isArray(services) && services.length) {
    maxWeight += 25;
    const globalSvcs = services.filter((s) => s.category !== 'domestic');
    const okCount = globalSvcs.filter((s) => s.ok).length;
    const ratio = globalSvcs.length ? okCount / globalSvcs.length : 0;
    score += Math.round(ratio * 25);
    breakdown.services = Math.round(ratio * 100);
    const blockedAi = services.filter((s) => s.category === 'ai' && !s.ok).map((s) => s.name);
    if (blockedAi.length) reasons.push(`AI 服务访问受限或不可达：${blockedAi.join('、')}`);
  }

  if (geo) {
    maxWeight += 10;
    let pts = 10;
    if (geo.quality?.isDatacenter) pts -= 3;
    if (geo.quality?.mismatch) pts -= 3;
    if (geo.routingMode === '直连模式（未走海外代理）') pts -= 4;
    const clamped = Math.max(0, pts);
    score += clamped;
    breakdown.purity = Math.round((clamped / 10) * 100);
  }

  if (privacy && Array.isArray(privacy.checks)) {
    const known = privacy.checks.filter((c) => c.status !== 'unknown');
    if (known.length) {
      maxWeight += 10;
      let pts = 10;
      for (const c of known) {
        if (c.status === 'bad') pts -= 5;
        else if (c.status === 'warn') pts -= 2;
      }
      const clamped = Math.max(0, pts);
      score += clamped;
      breakdown.privacy = Math.round((clamped / 10) * 100);
      if (privacy.badCount > 0) reasons.push('存在 WebRTC 泄漏或未走代理风险');
    }
  }

  const normalized = maxWeight > 0 ? Math.min(100, Math.max(0, Math.round((score / maxWeight) * 100))) : 0;
  let grade = 'D';
  let label = '较差';
  let verdict = '节点延迟、连通性或隐私安全存在明显短板，建议更换其他地区或线路。';
  if (normalized >= 90) {
    grade = 'S'; label = '极佳';
    verdict = '低延迟、高带宽、解锁全面且无泄漏风险，适合长期主力与 AI 高频使用。';
  } else if (normalized >= 78) {
    grade = 'A'; label = '优秀';
    verdict = '整体表现稳定流畅，日常查阅学术资料、视频与 AI 对话体验良好。';
  } else if (normalized >= 62) {
    grade = 'B'; label = '良好';
    verdict = '基本可用，但在高峰期带宽、抖动、纯净度或个别服务解锁上存在一定妥协。';
  } else if (normalized >= 45) {
    grade = 'C'; label = '一般';
    verdict = '存在明显延迟、限速或部分服务受限，建议作为备用节点。';
  }
  return { score: normalized, grade, label, verdict, reasons, breakdown };
}

function computeVpnNodeKey(geo, fallbackIp = '') {
  if (geo?.ipv4) return `v4:${geo.ipv4}`;
  if (geo?.global?.ip && isVpnIpv4(geo.global.ip)) return `v4:${geo.global.ip}`;
  if (geo?.ipv6?.ip) return `v6:${geo.ipv6.ip.split(':').slice(0, 4).join(':')}`;
  if (geo?.global?.asn || geo?.cfTrace?.colo) return `asn:${geo?.global?.asn || ''}|${geo?.cfTrace?.colo || ''}`;
  return fallbackIp ? `ip:${fallbackIp}` : 'unknown';
}

async function getVpnDiagnosticsState() {
  const stored = await local.get([VPN_STORAGE_KEY]);
  const state = stored[VPN_STORAGE_KEY];
  if (!state || typeof state !== 'object') return { latest: null, history: [], nodeLabels: {} };
  return {
    latest: state.latest || null,
    history: Array.isArray(state.history) ? state.history.slice(0, VPN_MAX_HISTORY) : [],
    nodeLabels: state.nodeLabels && typeof state.nodeLabels === 'object' ? state.nodeLabels : {},
  };
}

async function clearVpnDiagnosticsHistory() {
  const current = await getVpnDiagnosticsState();
  const next = { latest: current.latest, history: [], nodeLabels: current.nodeLabels || {} };
  await local.set({ [VPN_STORAGE_KEY]: next });
  return next;
}

async function renameVpnNode(payload = {}) {
  const current = await getVpnDiagnosticsState();
  const id = String(payload.id || '').trim();
  const nodeKey = String(payload.nodeKey || '').trim();
  const ip = String(payload.ip || '').trim();
  const newLabel = String(payload.newLabel || '').trim().slice(0, 60);
  if (!newLabel) throw new Error('节点名称不能为空');

  const matches = (item) => Boolean(
    item && (
      (id && item.id === id)
      || (nodeKey && nodeKey !== 'unknown' && item.nodeKey === nodeKey)
      || (ip && item.ip === ip)
    ),
  );

  const nodeLabels = { ...(current.nodeLabels || {}) };
  const resolvedKey = (nodeKey && nodeKey !== 'unknown') ? nodeKey : (ip ? `ip:${ip}` : '');
  if (resolvedKey) nodeLabels[resolvedKey] = newLabel;

  const history = (current.history || []).map((row) => {
    if (!matches(row)) return row;
    if (row.nodeKey && row.nodeKey !== 'unknown') nodeLabels[row.nodeKey] = newLabel;
    return { ...row, nodeLabel: newLabel };
  });
  const latest = current.latest && matches(current.latest)
    ? { ...current.latest, nodeLabel: newLabel }
    : current.latest;
  if (latest?.nodeKey && latest.nodeKey !== 'unknown' && matches(latest)) {
    nodeLabels[latest.nodeKey] = newLabel;
  }

  const next = { latest, history, nodeLabels };
  await local.set({ [VPN_STORAGE_KEY]: next });
  return next;
}

async function runVpnDiagnostics(payload = {}) {
  const mode = ['full', 'geo', 'speed', 'services', 'privacy'].includes(payload.mode) ? payload.mode : 'full';
  const customLabel = String(payload.nodeLabel || '').trim().slice(0, 60);
  const clientChecks = payload.clientChecks && typeof payload.clientChecks === 'object' ? payload.clientChecks : null;
  const prevState = await getVpnDiagnosticsState();
  const prev = prevState.latest;

  let geo = prev?.geo || null;
  let latency = prev?.latency || null;
  let speed = prev?.speed || null;
  let services = Array.isArray(prev?.services) ? prev.services : [];
  let privacy = prev?.privacy || null;

  if (mode === 'geo') {
    geo = await probeVpnGeolocation();
    privacy = evaluateVpnPrivacy(geo, clientChecks || prev?.clientChecks || {});
  } else if (mode === 'speed') {
    latency = await probeVpnLatency(6);
    speed = await probeVpnSpeed();
  } else if (mode === 'services') {
    services = await probeVpnServices();
  } else if (mode === 'privacy') {
    if (!geo) geo = await probeVpnGeolocation();
    privacy = evaluateVpnPrivacy(geo, clientChecks || {});
  } else {
    const [geoRes, svcRes] = await Promise.all([
      probeVpnGeolocation(),
      probeVpnServices(),
    ]);
    geo = geoRes;
    services = svcRes;
    // Run latency and speed sequentially after probes so concurrent connections never inflate RTT/jitter
    latency = await probeVpnLatency(6);
    speed = await probeVpnSpeed();
    privacy = evaluateVpnPrivacy(geo, clientChecks || {});
  }

  const quality = scoreVpnNodeQuality({ geo, latency, speed, services, privacy });
  const ip = geo?.ipv4 || geo?.global?.ip || geo?.cfTrace?.ip || prev?.ip || '';
  const nodeKey = computeVpnNodeKey(geo, ip);
  const nodeLabels = { ...(prevState.nodeLabels || {}) };
  if (customLabel && nodeKey !== 'unknown') nodeLabels[nodeKey] = customLabel;
  const autoLabel = geo?.global
    ? [geo.global.country || geo.global.countryCode, geo.global.city].filter(Boolean).join(' · ')
    : (geo?.cfTrace?.loc ? `${geo.cfTrace.loc} · ${geo.cfTrace.colo || ''}`.replace(/\s*·\s*$/, '') : ip || '当前节点');
  const nodeLabel = customLabel || nodeLabels[nodeKey] || autoLabel;
  const checkedAt = new Date().toISOString();

  const latest = {
    id: uuid(), checkedAt, mode, nodeKey, nodeLabel, ip,
    geo, latency, speed, services, privacy,
    clientChecks: clientChecks || prev?.clientChecks || null,
    quality,
  };

  const existingHistory = Array.isArray(prevState.history) ? prevState.history : [];
  const prevSame = existingHistory.find((r) => (r.nodeKey && r.nodeKey === nodeKey) || (ip && r.ip === ip));
  const summaryRow = {
    id: latest.id, checkedAt, nodeKey, nodeLabel, ip,
    colo: geo?.cfTrace?.colo || '',
    routingMode: geo?.routingMode || '',
    downloadMbps: speed?.downloadMbps ?? null,
    uploadMbps: speed?.uploadMbps ?? null,
    avgMs: latency?.avgMs ?? null,
    jitterMs: latency?.jitterMs ?? null,
    score: quality.score,
    grade: quality.grade,
    testCount: (prevSame?.testCount || 0) + 1,
    prevScore: prevSame ? prevSame.score : null,
  };
  // Deduplicate by nodeKey so re-testing the same exit node updates its single comparison row
  const rest = existingHistory.filter((r) => !((r.nodeKey && r.nodeKey === nodeKey) || (ip && r.ip === ip)));
  const history = [summaryRow, ...rest].slice(0, VPN_MAX_HISTORY);
  const next = { latest, history, nodeLabels };
  await local.set({ [VPN_STORAGE_KEY]: next });
  return next;
}

const VPN_SERVICE_PROBES = [
  // AI 大模型与开发 (6)
  { id: 'chatgpt', name: 'ChatGPT', category: 'ai', url: AI_PROVIDER_URLS.chatgpt, method: 'HEAD' },
  { id: 'gemini', name: 'Gemini', category: 'ai', url: AI_PROVIDER_URLS.gemini, method: 'HEAD' },
  { id: 'claude', name: 'Claude', category: 'ai', url: AI_PROVIDER_URLS.claude, method: 'HEAD' },
  { id: 'perplexity', name: 'Perplexity', category: 'ai', url: 'https://www.perplexity.ai/favicon.ico', method: 'GET' },
  { id: 'deepseek', name: 'DeepSeek', category: 'ai', url: AI_PROVIDER_URLS.deepseek, method: 'HEAD' },
  { id: 'github', name: 'GitHub', category: 'ai', url: 'https://github.com/favicon.ico', method: 'HEAD' },
  // 学术与知识检索 (4)
  { id: 'google', name: 'Google', category: 'academic', url: 'https://www.google.com/generate_204', method: 'GET' },
  { id: 'scholar', name: 'Scholar', category: 'academic', url: 'https://scholar.google.com/favicon.ico', method: 'HEAD' },
  { id: 'wikipedia', name: 'Wikipedia', category: 'academic', url: 'https://en.wikipedia.org/favicon.ico', method: 'HEAD' },
  { id: 'arxiv', name: 'arXiv', category: 'academic', url: 'https://arxiv.org/favicon.ico', method: 'HEAD' },
  // 流媒体与国际社交 (4)
  { id: 'youtube', name: 'YouTube', category: 'media', url: 'https://www.youtube.com/generate_204', method: 'GET' },
  { id: 'netflix', name: 'Netflix', category: 'media', url: 'https://www.netflix.com/favicon.ico', method: 'GET' },
  { id: 'reddit', name: 'Reddit', category: 'media', url: 'https://www.reddit.com/favicon.ico', method: 'HEAD' },
  { id: 'spotify', name: 'Spotify', category: 'media', url: 'https://open.spotify.com/favicon.ico', method: 'HEAD' },
  // 国内直连对照 (3)
  { id: 'bilibili', name: 'Bilibili', category: 'domestic', url: 'https://www.bilibili.com/favicon.ico', method: 'HEAD' },
  { id: 'baidu', name: '百度直连', category: 'domestic', url: 'https://www.baidu.com/favicon.ico', method: 'GET' },
  { id: 'qq', name: '腾讯直连', category: 'domestic', url: 'https://www.qq.com/favicon.ico', method: 'HEAD' },
];

const VPN_LATENCY_TARGETS = [
  { id: 'google', name: 'Google (国际)', url: 'https://www.google.com/generate_204', method: 'GET' },
  { id: 'cloudflare', name: 'Cloudflare', url: 'https://www.cloudflare.com/cdn-cgi/trace', method: 'GET' },
  { id: 'github', name: 'GitHub', url: 'https://github.com/favicon.ico', method: 'HEAD' },
  { id: 'bilibili', name: 'Bilibili (国内)', url: 'https://www.bilibili.com/favicon.ico', method: 'HEAD' },
];

async function probeSingleService(svc) {
  let lastRes = null;
  let method = svc.method;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const t0 = performance.now();
    try {
      const res = await vpnFetchWithTimeout(svc.url, { method }, 5000);
      const latencyMs = Math.round(performance.now() - t0);
      const status = res.status;
      if (status === 405 && method === 'HEAD' && attempt === 0) {
        method = 'GET';
        continue;
      }
      const cfChallenge = status === 403 && String(res.headers.get('cf-mitigated') || '').toLowerCase() === 'challenge';
      const ok = (status >= 200 && status < 400) || cfChallenge;
      const blocked = !ok && (status === 403 || status === 451 || status === 429);
      lastRes = { id: svc.id, name: svc.name, category: svc.category, ok, blocked, status, latencyMs, error: ok ? (cfChallenge ? 'CF质询' : '') : `HTTP ${status}` };
      if (ok || blocked) return lastRes;
    } catch (err) {
      lastRes = {
        id: svc.id, name: svc.name, category: svc.category, ok: false, blocked: false, status: 0,
        latencyMs: Math.round(performance.now() - t0), error: err?.name === 'AbortError' ? '超时' : '不可达',
      };
    }
    if (attempt === 0) await delay(180);
  }
  return lastRes;
}

async function probeVpnServices() {
  return Promise.all(VPN_SERVICE_PROBES.map((svc) => probeSingleService(svc)));
}

async function probeVpnLatency(rounds = 6) {
  // Warmup TCP/TLS tunnel before sampling to eliminate cold-start jitter spikes
  await vpnFetchWithTimeout('https://www.google.com/generate_204', { method: 'GET' }, 4000).catch(() => {});
  const samples = [];
  let failed = 0;
  for (let i = 0; i < rounds; i += 1) {
    const t0 = performance.now();
    try {
      await vpnFetchWithTimeout('https://www.google.com/generate_204', { method: 'GET' }, 4000);
      samples.push(Math.round(performance.now() - t0));
    } catch { failed += 1; }
    if (i < rounds - 1) await delay(80);
  }
  const lossPct = Math.round((failed / rounds) * 100);
  let avgMs = null, minMs = null, maxMs = null, jitterMs = null;
  if (samples.length) {
    const sorted = [...samples].sort((a, b) => a - b);
    // Trim single highest outlier when >= 4 samples for stable repeatable RTT
    const trimmed = sorted.length >= 4 ? sorted.slice(0, -1) : sorted;
    avgMs = Math.round(trimmed.reduce((a, b) => a + b, 0) / trimmed.length);
    minMs = sorted[0];
    maxMs = sorted[sorted.length - 1];
    if (trimmed.length > 1) {
      const median = trimmed[Math.floor(trimmed.length / 2)];
      const mad = trimmed.reduce((sum, v) => sum + Math.abs(v - median), 0) / trimmed.length;
      jitterMs = Math.round(mad);
    } else {
      jitterMs = 0;
    }
  }

  const targets = await Promise.all(VPN_LATENCY_TARGETS.map(async (t) => {
    await vpnFetchWithTimeout(t.url, { method: t.method }, 3500).catch(() => {});
    const rtts = [];
    for (let k = 0; k < 2; k += 1) {
      const ts = performance.now();
      try {
        await vpnFetchWithTimeout(t.url, { method: t.method }, 4000);
        rtts.push(Math.round(performance.now() - ts));
      } catch {}
    }
    return {
      id: t.id, name: t.name, ok: rtts.length > 0,
      avgMs: rtts.length ? Math.min(...rtts) : null,
    };
  }));

  return { avgMs, minMs, maxMs, jitterMs, lossPct, samples, targets, target: 'Google 204' };
}

async function probeCloudflareTrace() {
  try {
    const res = await vpnFetchWithTimeout('https://www.cloudflare.com/cdn-cgi/trace', {}, 4500);
    if (!res.ok) return null;
    const text = await res.text();
    const map = {};
    for (const line of text.split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0) map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
    return { ip: map.ip || '', loc: map.loc || '', colo: map.colo || '', http: map.http || '', warp: map.warp || 'off', tls: map.tls || '' };
  } catch { return null; }
}

async function probeAllGlobalGeoSources() {
  const endpoints = [
    async () => {
      const res = await vpnFetchWithTimeout('https://ipwho.is/', {}, 5000);
      if (!res.ok) return null;
      const d = await res.json();
      if (d?.success === false || !d?.ip) return null;
      return {
        ip: String(d.ip || ''), country: String(d.country || ''), countryCode: String(d.country_code || '').toUpperCase(),
        region: String(d.region || ''), city: String(d.city || ''),
        isp: String(d.connection?.isp || ''), org: String(d.connection?.org || ''),
        asn: d.connection?.asn ? `AS${d.connection.asn}` : '', timezone: String(d.timezone?.id || ''), provider: 'ipwho.is',
      };
    },
    async () => {
      const res = await vpnFetchWithTimeout('https://ipapi.co/json/', {}, 5000);
      if (!res.ok) return null;
      const d = await res.json();
      if (!d?.ip || d?.error) return null;
      return {
        ip: String(d.ip || ''), country: String(d.country_name || ''), countryCode: String(d.country_code || '').toUpperCase(),
        region: String(d.region || ''), city: String(d.city || ''),
        isp: String(d.org || ''), org: String(d.org || ''), asn: String(d.asn || ''), timezone: String(d.timezone || ''), provider: 'ipapi.co',
      };
    },
    async () => {
      const res = await vpnFetchWithTimeout('https://ipinfo.io/json', {}, 5000);
      if (!res.ok) return null;
      const d = await res.json();
      if (!d?.ip) return null;
      const orgRaw = String(d.org || '');
      const asnMatch = orgRaw.match(/^(AS\d+)\s*(.*)$/i);
      return {
        ip: String(d.ip || ''), country: String(d.country || ''), countryCode: String(d.country || '').toUpperCase(),
        region: String(d.region || ''), city: String(d.city || ''),
        isp: asnMatch ? asnMatch[2] : orgRaw, org: orgRaw, asn: asnMatch ? asnMatch[1].toUpperCase() : '', timezone: String(d.timezone || ''), provider: 'ipinfo.io',
      };
    },
  ];
  const results = await Promise.all(endpoints.map((fn) => fn().catch(() => null)));
  return results.filter((r) => r && r.ip);
}

async function probeDomesticGeo() {
  try {
    const res = await vpnFetchWithTimeout('https://myip.ipip.net/json', {}, 4000);
    if (res.ok) {
      const d = await res.json();
      if (d?.ret === 'ok' && d?.data?.ip) {
        const parts = Array.isArray(d.data.location) ? d.data.location.filter(Boolean) : [];
        const isp = parts.length >= 4 ? parts[parts.length - 1] : '';
        const loc = (isp ? parts.slice(0, -1) : parts).join(' · ') || '中国';
        return { ip: String(d.data.ip), location: loc, isp: String(isp), provider: 'ipip.net' };
      }
    }
  } catch {}
  return null;
}

async function probeIpv4Only() {
  try {
    const res = await vpnFetchWithTimeout('https://api4.ipify.org?format=json', {}, 3500);
    if (res.ok) {
      const d = await res.json();
      if (d?.ip && isVpnIpv4(String(d.ip))) return String(d.ip).trim();
    }
  } catch {}
  return '';
}

async function probeIpv6Support() {
  try {
    const res = await vpnFetchWithTimeout('https://api6.ipify.org?format=json', {}, 3000);
    if (res.ok) {
      const d = await res.json();
      if (d?.ip && isVpnIpv6(String(d.ip))) {
        return { supported: true, ip: String(d.ip).trim() };
      }
    }
  } catch {}
  return { supported: false, ip: '' };
}

async function probeVpnGeolocation() {
  const [globalSources, cfTrace, domesticGeo, ipv6Direct] = await Promise.all([
    probeAllGlobalGeoSources(),
    probeCloudflareTrace(),
    probeDomesticGeo(),
    probeIpv6Support(),
  ]);
  const allGlobalIps = [...globalSources.map((s) => s.ip), cfTrace?.ip].filter(Boolean);
  let ipv4 = allGlobalIps.find((ip) => isVpnIpv4(ip)) || '';
  if (!ipv4) ipv4 = await probeIpv4Only();
  const detectedIpv6 = (ipv6Direct.supported ? ipv6Direct.ip : '') || allGlobalIps.find((ip) => isVpnIpv6(ip)) || '';
  const ipv6 = { supported: Boolean(detectedIpv6), ip: detectedIpv6 };

  // Prefer a source that has full metadata (country/isp/asn), enriching with canonical ipv4 if available
  const primaryGeo = globalSources.find((s) => isVpnIpv4(s.ip) && s.asn) || globalSources[0] || null;
  const globalGeo = primaryGeo ? { ...primaryGeo, ip: ipv4 || primaryGeo.ip } : null;
  const crossSources = [
    ...globalSources.map((s) => ({
      provider: s.provider,
      ip: s.ip,
      loc: [s.countryCode, s.city].filter(Boolean).join(' · ') || s.country || '--',
      countryCode: s.countryCode,
    })),
    ...(cfTrace?.ip ? [{
      provider: 'Cloudflare',
      ip: cfTrace.ip,
      loc: [cfTrace.loc, cfTrace.colo].filter(Boolean).join(' · ') || '--',
      countryCode: cfTrace.loc,
    }] : []),
  ];
  const quality = classifyVpnIpQuality(globalGeo, cfTrace, domesticGeo, crossSources, ipv6);
  return {
    global: globalGeo,
    ipv4,
    cfTrace,
    domestic: domesticGeo,
    ipv6,
    crossSources,
    routingMode: quality.routingMode,
    quality: {
      ipType: quality.ipType,
      riskLevel: quality.riskLevel,
      isDatacenter: quality.isDatacenter,
      mismatch: quality.mismatch,
      notes: quality.notes,
    },
  };
}

async function probeVpnSpeed() {
  let downloadMbps = null;
  let downloadMs = null;
  let downloadBytes = 0;
  let downloadSource = '';

  // TCP/HTTP2 congestion-window warmup so first speed burst isn't penalized by cold start
  await vpnFetchWithTimeout('https://speed.cloudflare.com/__down?bytes=500000', { method: 'GET' }, 5000)
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .catch(() => null);

  const downCandidates = [
    { source: 'Cloudflare', url: 'https://speed.cloudflare.com/__down?bytes=5000000' },
    { source: 'Cloudflare', url: 'https://speed.cloudflare.com/__down?bytes=2000000' },
    { source: 'jsDelivr CDN', url: 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js' },
  ];

  for (const item of downCandidates) {
    try {
      const t0 = performance.now();
      const res = await vpnFetchWithTimeout(item.url, { method: 'GET' }, 12000);
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      const elapsedMs = Math.max(1, performance.now() - t0);
      if (buf.byteLength < 100_000) continue;
      downloadBytes = buf.byteLength;
      downloadMs = Math.round(elapsedMs);
      downloadMbps = Number(((downloadBytes * 8) / (elapsedMs / 1000) / 1_000_000).toFixed(1));
      downloadSource = item.source;
      break;
    } catch { /* try fallback */ }
  }

  let warmMbps = null;
  if (downloadSource === 'Cloudflare') {
    try {
      const t0 = performance.now();
      const res = await vpnFetchWithTimeout('https://speed.cloudflare.com/__down?bytes=2000000', { method: 'GET' }, 10000);
      if (res.ok) {
        const buf = await res.arrayBuffer();
        const elapsedMs = Math.max(1, performance.now() - t0);
        if (buf.byteLength >= 100_000) {
          warmMbps = Number(((buf.byteLength * 8) / (elapsedMs / 1000) / 1_000_000).toFixed(1));
        }
      }
    } catch { /* optional */ }
  }

  let concurrencyMs = null;
  let concurrencyOk = 0;
  try {
    const burstUrls = [
      'https://www.google.com/generate_204',
      'https://www.youtube.com/generate_204',
      'https://github.com/favicon.ico',
      'https://www.cloudflare.com/cdn-cgi/trace',
    ];
    const t0 = performance.now();
    const resList = await Promise.all(burstUrls.map((u) => vpnFetchWithTimeout(u, { method: 'GET' }, 4500).then((r) => r.ok || r.status === 204).catch(() => false)));
    concurrencyOk = resList.filter(Boolean).length;
    concurrencyMs = Math.round(performance.now() - t0);
  } catch {}

  return {
    downloadMbps,
    downloadMs,
    downloadBytes,
    downloadSource,
    uploadMbps: warmMbps,
    uploadMs: null,
    uploadBytes: 0,
    uploadSource: warmMbps != null ? '持续吞吐' : '',
    concurrencyMs,
    concurrencyOk,
  };
}
