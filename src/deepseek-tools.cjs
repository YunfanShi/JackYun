'use strict';

const https = require('node:https');
const { readAiProfiles } = require('./desktop-ai-local.cjs');

const DEEPSEEK_API_BASE = 'https://api.deepseek.com';
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 120;

const responseCache = new Map();

function getCached(key) {
  const hit = responseCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return hit.value;
}

function setCached(key, value) {
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function clearDeepSeekToolCache() {
  responseCache.clear();
}

function extractDomain(rawUrl) {
  try {
    return new URL(String(rawUrl || '')).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function resolveDeepSeekConfig(dataDir, explicitKey = '') {
  const directKey = String(explicitKey || '').trim();
  if (directKey) {
    return { configured: true, apiKey: directKey, baseUrl: DEEPSEEK_API_BASE, profileName: 'DeepSeek' };
  }
  const envKey = String(process.env.DEEPSEEK_API_KEY || '').trim();
  if (envKey) {
    return { configured: true, apiKey: envKey, baseUrl: DEEPSEEK_API_BASE, profileName: 'DeepSeek (ENV)' };
  }
  if (dataDir) {
    const profiles = readAiProfiles(dataDir);
    const matched = profiles.find((p) => {
      const base = String(p?.baseUrl || '').toLowerCase();
      return (base.includes('api.deepseek.com') || base.includes('deepseek.com')) && Boolean(String(p?.apiKey || '').trim());
    });
    if (matched) {
      return {
        configured: true,
        apiKey: String(matched.apiKey).trim(),
        baseUrl: DEEPSEEK_API_BASE,
        profileName: String(matched.name || 'DeepSeek'),
      };
    }
  }
  return { configured: false, apiKey: '', baseUrl: DEEPSEEK_API_BASE, profileName: '' };
}

function defaultPostJson(urlStr, bodyObj, apiKey, { timeoutMs = 20_000, signal = null } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('请求已取消');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const url = new URL(urlStr);
    const bodyBuf = Buffer.from(JSON.stringify(bodyObj), 'utf8');
    let settled = false;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      fn(val);
    };
    const req = https.request(
      url,
      {
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(bodyBuf.length),
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': 'JackYunDesktop/1.0',
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch {}
          done(resolve, {
            ok: (res.statusCode || 500) >= 200 && (res.statusCode || 500) < 300,
            status: res.statusCode || 500,
            headers: res.headers || {},
            json,
            text,
          });
        });
      },
    );
    const onAbort = () => {
      req.destroy();
      const err = new Error('请求已取消');
      err.name = 'AbortError';
      done(reject, err);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    req.on('timeout', () => {
      req.destroy();
      done(reject, new Error('DeepSeek Tool API 请求超时'));
    });
    req.on('error', (err) => done(reject, err));
    req.write(bodyBuf);
    req.end();
  });
}

async function postWithRetry(urlStr, bodyObj, apiKey, { timeoutMs = 20_000, signal = null, fetchImpl = null, maxRetries = 2 } = {}) {
  const runner = fetchImpl || defaultPostJson;
  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await runner(urlStr, bodyObj, apiKey, { timeoutMs, signal });
      if (res.ok) return res;
      const retryable = res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
      const errMsg = res.json?.error?.message || res.json?.message || res.text?.slice(0, 200) || `HTTP ${res.status}`;
      if (!retryable || attempt === maxRetries) {
        const err = new Error(`DeepSeek Tool API 错误（HTTP ${res.status}）：${errMsg}`);
        err.status = res.status;
        throw err;
      }
      const retryAfterSec = Number(res.headers?.['retry-after'] || 0);
      const delayMs = retryAfterSec > 0 ? Math.min(5000, retryAfterSec * 1000) : 450 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, delayMs));
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      lastErr = err;
      if (attempt === maxRetries) throw err;
      await new Promise((r) => setTimeout(r, 450 * Math.pow(2, attempt)));
    }
  }
  throw lastErr || new Error('DeepSeek Tool API 调用失败');
}

function buildSearchQuery(query, { site = '', after = '', lang = '' } = {}) {
  const parts = [String(query || '').trim()];
  const cleanSite = String(site || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (cleanSite && !/\bsite:/i.test(parts[0])) parts.push(`site:${cleanSite}`);
  const cleanAfter = String(after || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleanAfter) && !/\bafter:/i.test(parts[0])) parts.push(`after:${cleanAfter}`);
  const cleanLang = String(lang || '').trim().toLowerCase();
  if (/^[a-z]{2}(-[a-z]{2})?$/.test(cleanLang) && !/\blang:/i.test(parts[0])) parts.push(`lang:${cleanLang}`);
  return parts.filter(Boolean).join(' ').slice(0, 300);
}

function normalizeSearchItems(payload, cap) {
  const rawList =
    Array.isArray(payload?.results) ? payload.results
      : Array.isArray(payload?.data?.results) ? payload.data.results
      : Array.isArray(payload?.data) ? payload.data
      : Array.isArray(payload?.items) ? payload.items
      : [];
  const items = [];
  for (let i = 0; i < rawList.length && items.length < cap; i += 1) {
    const r = rawList[i] || {};
    const url = String(r.url || r.link || r.href || '').trim();
    const title = String(r.title || r.name || url || '').trim();
    if (!url && !title) continue;
    const domain = String(r.site_name || r.domain || extractDomain(url)).trim();
    const snippet = String(r.snippet || r.summary || r.description || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    const content = String(r.content || r.markdown || r.text || '').trim().slice(0, 3500);
    const publishedAt = String(r.published_at || r.published_date || r.date || '').trim();
    items.push({
      index: items.length + 1,
      title,
      url,
      domain,
      snippet: snippet || content.slice(0, 260),
      ...(content ? { content } : {}),
      ...(publishedAt ? { publishedAt } : {}),
    });
  }
  return items;
}

async function deepseekWebSearch({
  query,
  count = 6,
  needContent = true,
  site = '',
  after = '',
  lang = '',
  dataDir = '',
  apiKey = '',
  signal = null,
  fetchImpl = null,
} = {}) {
  const builtQuery = buildSearchQuery(query, { site, after, lang });
  if (!builtQuery) throw new Error('请提供搜索关键词');
  const cap = Math.max(1, Math.min(20, Number(count) || 6));
  const cfg = resolveDeepSeekConfig(dataDir, apiKey);
  if (!cfg.configured) {
    return { ok: false, configured: false, provider: 'deepseek-search', query: builtQuery, results: [], sources: [], count: 0 };
  }

  const cacheKey = `search::${builtQuery}::${cap}::${needContent ? 1 : 0}`;
  const cached = getCached(cacheKey);
  if (cached) return { ...cached, cached: true };

  const res = await postWithRetry(
    `${cfg.baseUrl}/v1/tools/search`,
    {
      query: builtQuery,
      count: cap,
      need_content: Boolean(needContent),
    },
    cfg.apiKey,
    { timeoutMs: 22_000, signal, fetchImpl },
  );

  const items = normalizeSearchItems(res.json || {}, cap);
  const sources = items.map((item) => ({
    index: item.index,
    title: item.title,
    url: item.url,
    domain: item.domain,
    snippet: item.snippet,
    ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
  }));
  const out = {
    ok: true,
    configured: true,
    provider: 'deepseek-search',
    query: builtQuery,
    results: items,
    sources,
    count: items.length,
  };
  if (items.length > 0) setCached(cacheKey, out);
  return out;
}

async function deepseekWebFetch({
  url,
  maxChars = 12_000,
  dataDir = '',
  apiKey = '',
  signal = null,
  fetchImpl = null,
} = {}) {
  const cleanUrl = String(url || '').trim();
  if (!/^https?:\/\//i.test(cleanUrl)) throw new Error('仅支持 http/https 公网链接');
  const cap = Math.max(500, Math.min(40_000, Number(maxChars) || 12_000));
  const cfg = resolveDeepSeekConfig(dataDir, apiKey);
  if (!cfg.configured) {
    return { ok: false, configured: false, provider: 'deepseek-fetch', url: cleanUrl, title: '', content: '', sources: [] };
  }

  const cacheKey = `fetch::${cleanUrl}::${cap}`;
  const cached = getCached(cacheKey);
  if (cached) return { ...cached, cached: true };

  const res = await postWithRetry(
    `${cfg.baseUrl}/v1/tools/fetch`,
    { url: cleanUrl },
    cfg.apiKey,
    { timeoutMs: 25_000, signal, fetchImpl },
  );

  const body = res.json?.data || res.json || {};
  const finalUrl = String(body.url || cleanUrl).trim();
  const title = String(body.title || extractDomain(finalUrl) || finalUrl).trim();
  const rawMd = String(body.markdown || body.content || body.text || '').trim();
  const domain = extractDomain(finalUrl);
  const truncated = rawMd.length > cap;
  const content = truncated ? rawMd.slice(0, cap) : rawMd;
  const snippet = content.replace(/\s+/g, ' ').slice(0, 260);

  const out = {
    ok: Boolean(content),
    configured: true,
    provider: 'deepseek-fetch',
    url: finalUrl,
    title,
    domain,
    content,
    truncated,
    sources: [{ index: 1, title, url: finalUrl, domain, snippet }],
  };
  if (out.ok) setCached(cacheKey, out);
  return out;
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}

function readJsonBody(request, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error('请求体过大'));
        request.destroy();
        return;
      }
      chunks.push(c);
    });
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('无效的 JSON 请求'));
      }
    });
    request.on('error', reject);
  });
}

function handleDeepSeekToolsRoute(request, response, dataDir) {
  if (request.method === 'GET') {
    const cfg = resolveDeepSeekConfig(dataDir);
    sendJson(response, 200, {
      ok: true,
      configured: cfg.configured,
      profileName: cfg.profileName,
      endpoints: {
        search: `${cfg.baseUrl}/v1/tools/search`,
        fetch: `${cfg.baseUrl}/v1/tools/fetch`,
      },
    });
    return true;
  }
  if (request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const action = String(body.action || '').trim().toLowerCase();
        if (action === 'search') {
          const result = await deepseekWebSearch({
            query: body.query,
            count: body.count ?? body.limit,
            needContent: body.needContent !== false,
            site: body.site,
            after: body.after,
            lang: body.lang,
            dataDir,
          });
          sendJson(response, 200, { ok: result.ok, result });
          return;
        }
        if (action === 'fetch') {
          const result = await deepseekWebFetch({
            url: body.url,
            maxChars: body.maxChars,
            dataDir,
          });
          sendJson(response, 200, { ok: result.ok, result });
          return;
        }
        sendJson(response, 400, { ok: false, error: '不支持的 action，仅支持 search / fetch' });
      } catch (err) {
        sendJson(response, 502, { ok: false, error: err instanceof Error ? err.message : 'DeepSeek 工具调用失败' });
      }
    })();
    return true;
  }
  sendJson(response, 405, { ok: false, error: 'Method Not Allowed' });
  return true;
}

module.exports = {
  resolveDeepSeekConfig,
  deepseekWebSearch,
  deepseekWebFetch,
  handleDeepSeekToolsRoute,
  clearDeepSeekToolCache,
  buildSearchQuery,
};
