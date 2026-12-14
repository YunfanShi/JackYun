export const ADBLOCK_ALLOW_RULE_START = 200000;
export const ADBLOCK_CUSTOM_RULE_START = 210000;
export const ADBLOCK_MAX_CUSTOM_DNR = 1200;
export const ADBLOCK_ALL_RULESETS = [
  'ads_core',
  'privacy_strict',
  'china_ads',
  'annoyances_cookies',
  'video_ads',
];

const ADBLOCK_RESOURCE_TYPES = [
  'sub_frame', 'script', 'image', 'stylesheet', 'object',
  'xmlhttprequest', 'ping', 'media', 'font', 'websocket', 'other',
];

export function parseAbpNetworkRules(rulesText) {
  const rules = [];
  const seen = new Set();
  const typeMap = {
    script: 'script',
    image: 'image',
    stylesheet: 'stylesheet',
    subdocument: 'sub_frame',
    xmlhttprequest: 'xmlhttprequest',
    ping: 'ping',
    media: 'media',
    font: 'font',
    websocket: 'websocket',
    other: 'other',
  };
  for (const rawLine of String(rulesText || '').split(/\r?\n/)) {
    if (rules.length >= ADBLOCK_MAX_CUSTOM_DNR) break;
    const line = rawLine.trim();
    if (!line || line.startsWith('!') || line.startsWith('[') || line.includes('##') || line.includes('#@#') || line.includes('#?#')) continue;
    const isAllow = line.startsWith('@@');
    const body = isAllow ? line.slice(2) : line;
    const dollarIdx = body.indexOf('$');
    const pattern = (dollarIdx >= 0 ? body.slice(0, dollarIdx) : body).trim();
    const optsRaw = dollarIdx >= 0 ? body.slice(dollarIdx + 1) : '';
    if (!pattern || pattern.startsWith('/')) continue;

    const condition = { resourceTypes: ADBLOCK_RESOURCE_TYPES };
    if (optsRaw) {
      const opts = optsRaw.split(',').map((o) => o.trim().toLowerCase()).filter(Boolean);
      const types = [];
      let unsupported = false;
      for (const opt of opts) {
        if (opt === 'third-party' || opt === '3p') condition.domainType = 'thirdParty';
        else if (opt === '~third-party' || opt === '1p' || opt === 'first-party') condition.domainType = 'firstParty';
        else if (typeMap[opt]) types.push(typeMap[opt]);
        else if (opt.startsWith('domain=')) {
          const doms = opt.slice(7).split('|').filter((d) => d && !d.startsWith('~'));
          if (doms.length) condition.initiatorDomains = doms.slice(0, 20);
        } else if (opt === 'important' || opt === 'all') {
          // supported modifier
        } else {
          unsupported = true;
          break;
        }
      }
      if (unsupported) continue;
      if (types.length) condition.resourceTypes = types;
    }

    if (/^\|\|[a-z0-9.-]+\^?$/i.test(pattern)) {
      const domain = pattern.replace(/^\|\|/, '').replace(/\^$/, '').toLowerCase();
      if (!domain.includes('.') || seen.has(`${isAllow ? 'a' : 'b'}:${domain}`)) continue;
      seen.add(`${isAllow ? 'a' : 'b'}:${domain}`);
      condition.requestDomains = [domain];
    } else if (/^[|\w*./:?&=_-]{3,200}$/.test(pattern)) {
      if (seen.has(`${isAllow ? 'a' : 'b'}:${pattern}`)) continue;
      seen.add(`${isAllow ? 'a' : 'b'}:${pattern}`);
      condition.urlFilter = pattern;
    } else {
      continue;
    }

    rules.push({
      id: ADBLOCK_CUSTOM_RULE_START + rules.length,
      priority: isAllow ? 50 : 10,
      action: { type: isAllow ? 'allow' : 'block' },
      condition,
    });
  }
  return rules;
}

export async function fetchGithubAdblockRules() {
  const sources = [
    {
      name: 'anti-AD',
      urls: [
        'https://cdn.jsdelivr.net/gh/privacy-protection-tools/anti-AD@master/anti-ad-easylist.txt',
        'https://raw.githubusercontent.com/privacy-protection-tools/anti-AD/master/anti-ad-easylist.txt',
      ],
      limit: 650,
    },
    {
      name: 'CJX Annoyance',
      urls: [
        'https://cdn.jsdelivr.net/gh/cjx82630/cjxlist@master/cjx-annoyance.txt',
        'https://raw.githubusercontent.com/cjx82630/cjxlist/master/cjx-annoyance.txt',
      ],
      limit: 250,
    },
  ];
  const collected = [];
  const fetchedSources = [];
  for (const src of sources) {
    let text = '';
    for (const url of src.urls) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
        if (res.ok) {
          text = await res.text();
          break;
        }
      } catch {}
    }
    if (!text) continue;
    fetchedSources.push(src.name);
    let count = 0;
    for (const rawLine of text.split(/\r?\n/)) {
      if (count >= src.limit) break;
      const line = rawLine.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue;
      if (
        /^\|\|[a-z0-9.-]+\^$/i.test(line) ||
        (/^[a-z0-9.-]*##[a-zA-Z0-9_#.,\s>~+\[\]="':-]+$/.test(line) && !line.includes('+js('))
      ) {
        collected.push(line);
        count += 1;
      }
    }
  }
  if (!fetchedSources.length) {
    throw new Error('无法连接 GitHub / jsDelivr 镜像，已继续使用本地离线规则');
  }
  return { sources: fetchedSources, rules: collected };
}
