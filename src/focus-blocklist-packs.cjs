'use strict';

/**
 * Curated offline-ready distraction blocklist packs inspired by major GitHub
 * VPN / proxy & adblock community lists:
 *  - v2fly/domain-list-community (category-entertainment, category-games, social)
 *  - blackmatrix7/ios_rule_script (GlobalMedia, ChinaMedia, Game, SocialMedia)
 *  - StevenBlack/hosts (social & gambling extensions)
 *
 * Also provides a universal parser (`parseExternalBlocklistText`) that imports
 * Clash / Mihomo YAML, Shadowrocket / Surge / Quantumult X `.list`, v2fly
 * `domain-list-community`, AdGuard `||domain^`, and standard `/etc/hosts` files
 * directly from GitHub raw URLs or pasted text.
 */

const PROTECTED_STUDY_DOMAINS = new Set([
  'localhost',
  '127.0.0.1',
  'github.com',
  'raw.githubusercontent.com',
  'bestexamhelp.com',
  'physicsandmathstutor.com',
  'savemyexams.com',
  'desmos.com',
  'scholar.google.com',
  'koolearn.com',
  'khanacademy.org',
  'coursera.org',
  'edx.org',
  'wikipedia.org',
  'openai.com',
  'chatgpt.com',
  'claude.ai',
  'gemini.google.com',
  'jackyun.top',
]);

function domainRule(packId, domain, label, category) {
  const clean = String(domain).trim().toLowerCase();
  const safeId = `pack-${packId}-url-${clean.replace(/[^a-z0-9]+/g, '-')}`;
  return {
    id: safeId,
    ruleType: 'url_block',
    pattern: clean,
    matchMode: 'domain',
    action: 'redirect',
    label: label || clean,
    category,
    enabled: 1,
  };
}

function containsUrlRule(packId, pattern, label, category) {
  const clean = String(pattern).trim().toLowerCase();
  const safeId = `pack-${packId}-urlc-${clean.replace(/[^a-z0-9]+/g, '-')}`;
  return {
    id: safeId,
    ruleType: 'url_block',
    pattern: clean,
    matchMode: 'contains',
    action: 'redirect',
    label: label || clean,
    category,
    enabled: 1,
  };
}

function appRule(packId, appPattern, label, category) {
  const safeId = `pack-${packId}-app-${String(appPattern).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')}`;
  return {
    id: safeId,
    ruleType: 'app_block',
    pattern: appPattern,
    matchMode: 'contains',
    action: 'hide',
    label: label || appPattern,
    category,
    enabled: 1,
  };
}

const BLOCKLIST_PACKS = [
  {
    id: 'short-video-cn',
    name: '短视频 & 国内直播',
    nameEn: 'Short Video & CN Live',
    source: 'v2fly/domain-list-community · ChinaMedia',
    description: '抖音、快手、小红书、B站、虎牙、斗鱼、西瓜视频及对应桌面客户端',
    descriptionEn: 'Douyin, Kuaishou, Xiaohongshu, Bilibili, Huya, Douyu & desktop apps',
    category: 'video',
    rules: [
      domainRule('short-video-cn', 'douyin.com', '抖音网页版', 'video'),
      domainRule('short-video-cn', 'iesdouyin.com', '抖音分享页', 'video'),
      domainRule('short-video-cn', 'kuaishou.com', '快手', 'video'),
      domainRule('short-video-cn', 'gifshow.com', '快手短链', 'video'),
      domainRule('short-video-cn', 'xiaohongshu.com', '小红书', 'video'),
      domainRule('short-video-cn', 'bilibili.com', 'Bilibili 网页版', 'video'),
      domainRule('short-video-cn', 'b23.tv', 'Bilibili 短链', 'video'),
      domainRule('short-video-cn', 'huya.com', '虎牙直播', 'video'),
      domainRule('short-video-cn', 'douyu.com', '斗鱼直播', 'video'),
      domainRule('short-video-cn', 'ixigua.com', '西瓜视频', 'video'),
      domainRule('short-video-cn', 'acfun.cn', 'AcFun', 'video'),
      appRule('short-video-cn', '哔哩哔哩', '哔哩哔哩客户端', 'video'),
      appRule('short-video-cn', 'Bilibili', 'Bilibili Desktop', 'video'),
      appRule('short-video-cn', '抖音', '抖音客户端', 'video'),
      appRule('short-video-cn', '快手', '快手客户端', 'video'),
    ],
  },
  {
    id: 'video-streaming-global',
    name: '全球流媒体 & 长视频',
    nameEn: 'Global & CN Streaming',
    source: 'blackmatrix7/GlobalMedia · ChinaMedia',
    description: 'YouTube Shorts、TikTok、Netflix、Disney+、Twitch、爱奇艺、优酷、腾讯视频、芒果 TV',
    descriptionEn: 'YouTube Shorts, TikTok, Netflix, Disney+, Twitch, iQIYI, Youku, Tencent Video',
    category: 'video',
    rules: [
      containsUrlRule('video-streaming-global', 'youtube.com/shorts', 'YouTube Shorts', 'video'),
      domainRule('video-streaming-global', 'tiktok.com', 'TikTok', 'video'),
      domainRule('video-streaming-global', 'netflix.com', 'Netflix', 'video'),
      domainRule('video-streaming-global', 'disneyplus.com', 'Disney+', 'video'),
      domainRule('video-streaming-global', 'twitch.tv', 'Twitch 直播', 'video'),
      domainRule('video-streaming-global', 'kick.com', 'Kick 直播', 'video'),
      domainRule('video-streaming-global', 'primevideo.com', 'Prime Video', 'video'),
      domainRule('video-streaming-global', 'max.com', 'HBO Max', 'video'),
      domainRule('video-streaming-global', 'hulu.com', 'Hulu', 'video'),
      domainRule('video-streaming-global', 'crunchyroll.com', 'Crunchyroll 番剧', 'video'),
      domainRule('video-streaming-global', 'nicovideo.jp', 'Niconico', 'video'),
      domainRule('video-streaming-global', 'iqiyi.com', '爱奇艺', 'video'),
      domainRule('video-streaming-global', 'youku.com', '优酷', 'video'),
      domainRule('video-streaming-global', 'v.qq.com', '腾讯视频', 'video'),
      domainRule('video-streaming-global', 'mgtv.com', '芒果 TV', 'video'),
      appRule('video-streaming-global', '爱奇艺', '爱奇艺客户端', 'video'),
      appRule('video-streaming-global', '腾讯视频', '腾讯视频客户端', 'video'),
      appRule('video-streaming-global', '优酷', '优酷客户端', 'video'),
    ],
  },
  {
    id: 'social-media',
    name: '国内外社交媒体 & 社区',
    nameEn: 'Social Media & Forums',
    source: 'StevenBlack/hosts · SocialMedia',
    description: 'X/Twitter、Instagram、Reddit、Discord、微博、知乎、贴吧、豆瓣、虎扑、NGA',
    descriptionEn: 'X/Twitter, Instagram, Facebook, Reddit, Discord, Weibo, Zhihu, Tieba, Douban',
    category: 'social',
    rules: [
      domainRule('social-media', 'x.com', 'X / Twitter', 'social'),
      domainRule('social-media', 'twitter.com', 'Twitter', 'social'),
      domainRule('social-media', 'instagram.com', 'Instagram', 'social'),
      domainRule('social-media', 'facebook.com', 'Facebook', 'social'),
      domainRule('social-media', 'threads.net', 'Threads', 'social'),
      domainRule('social-media', 'reddit.com', 'Reddit', 'social'),
      domainRule('social-media', 'discord.com', 'Discord 网页版', 'social'),
      domainRule('social-media', 'discordapp.com', 'Discord CDN/App', 'social'),
      domainRule('social-media', 'weibo.com', '新浪微博', 'social'),
      domainRule('social-media', 'weibo.cn', '微博移动版', 'social'),
      domainRule('social-media', 'zhihu.com', '知乎', 'social'),
      domainRule('social-media', 'tieba.baidu.com', '百度贴吧', 'social'),
      domainRule('social-media', 'douban.com', '豆瓣', 'social'),
      domainRule('social-media', 'hupu.com', '虎扑', 'social'),
      domainRule('social-media', 'nga.cn', 'NGA 玩家社区', 'social'),
      domainRule('social-media', 'ngabbs.com', 'NGA 论坛', 'social'),
      domainRule('social-media', 'pinterest.com', 'Pinterest', 'social'),
      domainRule('social-media', 'tumblr.com', 'Tumblr', 'social'),
      appRule('social-media', 'Discord', 'Discord 客户端', 'social'),
      appRule('social-media', 'Telegram', 'Telegram 客户端', 'social'),
    ],
  },
  {
    id: 'gaming-platforms',
    name: '游戏平台 & 桌面游戏客户端',
    nameEn: 'Gaming Platforms & Clients',
    source: 'blackmatrix7/Game · v2fly/category-games',
    description: 'Steam、Epic、米哈游、鸣潮、Riot、暴雪、Roblox、Minecraft、4399、Poki 及 macOS 游戏/模拟器',
    descriptionEn: 'Steam, Epic, Hoyoverse, Kuro, Riot, Blizzard, Roblox, Minecraft & macOS game launchers',
    category: 'games',
    rules: [
      domainRule('gaming-platforms', 'steampowered.com', 'Steam 商店', 'games'),
      domainRule('gaming-platforms', 'steamcommunity.com', 'Steam 社区', 'games'),
      domainRule('gaming-platforms', 'epicgames.com', 'Epic Games', 'games'),
      domainRule('gaming-platforms', 'mihoyo.com', '米哈游 / 米游社', 'games'),
      domainRule('gaming-platforms', 'hoyoverse.com', 'HoYoverse', 'games'),
      domainRule('gaming-platforms', 'hoyolab.com', 'HoYoLAB', 'games'),
      domainRule('gaming-platforms', 'kurogames.com', '库洛 / 鸣潮', 'games'),
      domainRule('gaming-platforms', 'riotgames.com', 'Riot Games', 'games'),
      domainRule('gaming-platforms', 'leagueoflegends.com', 'League of Legends', 'games'),
      domainRule('gaming-platforms', 'battle.net', '暴雪战网', 'games'),
      domainRule('gaming-platforms', 'roblox.com', 'Roblox', 'games'),
      domainRule('gaming-platforms', 'minecraft.net', 'Minecraft', 'games'),
      domainRule('gaming-platforms', 'taptap.cn', 'TapTap', 'games'),
      domainRule('gaming-platforms', '4399.com', '4399 小游戏', 'games'),
      domainRule('gaming-platforms', 'poki.com', 'Poki 网页游戏', 'games'),
      domainRule('gaming-platforms', 'crazygames.com', 'CrazyGames', 'games'),
      appRule('gaming-platforms', 'Steam', 'Steam 客户端', 'games'),
      appRule('gaming-platforms', 'Epic Games', 'Epic Games Launcher', 'games'),
      appRule('gaming-platforms', '鸣潮', '鸣潮 Wuthering Waves', 'games'),
      appRule('gaming-platforms', 'Wuthering Waves', 'Wuthering Waves', 'games'),
      appRule('gaming-platforms', '原神', '原神 Genshin', 'games'),
      appRule('gaming-platforms', 'Genshin', 'Genshin Impact', 'games'),
      appRule('gaming-platforms', '崩坏', '崩坏：星穹铁道', 'games'),
      appRule('gaming-platforms', 'MuMu', 'MuMuPlayer 模拟器', 'games'),
      appRule('gaming-platforms', 'PlayCover', 'PlayCover 游戏容器', 'games'),
      appRule('gaming-platforms', 'Roblox', 'Roblox 客户端', 'games'),
      appRule('gaming-platforms', 'Minecraft', 'Minecraft 客户端', 'games'),
      appRule('gaming-platforms', 'League of Legends', '英雄联盟', 'games'),
      appRule('gaming-platforms', 'Battle.net', '暴雪战网客户端', 'games'),
    ],
  },
  {
    id: 'novels-comics',
    name: '网文 / 漫画 / 同人阅读',
    nameEn: 'Web Novels & Comics',
    source: 'v2fly/category-entertainment',
    description: '起点、晋江、番茄小说、刺猬猫、B漫、快看漫画、Webtoon、MangaDex、AO3、Wattpad',
    descriptionEn: 'Qidian, JJWXC, Fanqie, Bilibili Manga, Webtoon, MangaDex, AO3, Wattpad',
    category: 'entertainment',
    rules: [
      domainRule('novels-comics', 'qidian.com', '起点中文网', 'entertainment'),
      domainRule('novels-comics', 'jjwxc.net', '晋江文学城', 'entertainment'),
      domainRule('novels-comics', 'fanqienovel.com', '番茄小说', 'entertainment'),
      domainRule('novels-comics', 'ciweimao.com', '刺猬猫', 'entertainment'),
      domainRule('novels-comics', 'zongheng.com', '纵横中文网', 'entertainment'),
      domainRule('novels-comics', 'manga.bilibili.com', '哔哩哔哩漫画', 'entertainment'),
      domainRule('novels-comics', 'kuaikanmanhua.com', '快看漫画', 'entertainment'),
      domainRule('novels-comics', 'webtoons.com', 'LINE Webtoon', 'entertainment'),
      domainRule('novels-comics', 'mangadex.org', 'MangaDex', 'entertainment'),
      domainRule('novels-comics', 'archiveofourown.org', 'AO3 同人站', 'entertainment'),
      domainRule('novels-comics', 'wattpad.com', 'Wattpad', 'entertainment'),
    ],
  },
  {
    id: 'shopping-deals',
    name: '电商购物防剁手',
    nameEn: 'Shopping & Deals',
    source: 'v2fly/category-ecommerce',
    description: '淘宝、天猫、京东、拼多多、闲鱼、得物、值得买、Amazon、eBay、AliExpress',
    descriptionEn: 'Taobao, Tmall, JD, Pinduoduo, Xianyu, Amazon, eBay, AliExpress',
    category: 'shopping',
    rules: [
      domainRule('shopping-deals', 'taobao.com', '淘宝', 'shopping'),
      domainRule('shopping-deals', 'tmall.com', '天猫', 'shopping'),
      domainRule('shopping-deals', 'jd.com', '京东', 'shopping'),
      domainRule('shopping-deals', 'pinduoduo.com', '拼多多', 'shopping'),
      domainRule('shopping-deals', 'goofish.com', '闲鱼', 'shopping'),
      domainRule('shopping-deals', 'dewu.com', '得物', 'shopping'),
      domainRule('shopping-deals', 'smzdm.com', '什么值得买', 'shopping'),
      domainRule('shopping-deals', 'amazon.com', 'Amazon', 'shopping'),
      domainRule('shopping-deals', 'ebay.com', 'eBay', 'shopping'),
      domainRule('shopping-deals', 'aliexpress.com', 'AliExpress', 'shopping'),
    ],
  },
  {
    id: 'news-gossip',
    name: '资讯摸鱼 & 娱乐社区',
    nameEn: 'News Feeds & Time-Sinks',
    source: 'v2fly/category-news · Community',
    description: '今日头条、腾讯新闻、网易新闻、新浪、V2EX、9GAG、BuzzFeed',
    descriptionEn: 'Toutiao, QQ News, 163 News, Sina, V2EX, 9GAG, BuzzFeed',
    category: 'news',
    rules: [
      domainRule('news-gossip', 'toutiao.com', '今日头条', 'news'),
      domainRule('news-gossip', 'news.qq.com', '腾讯新闻', 'news'),
      domainRule('news-gossip', 'news.163.com', '网易新闻', 'news'),
      domainRule('news-gossip', 'sina.com.cn', '新浪网', 'news'),
      domainRule('news-gossip', 'v2ex.com', 'V2EX', 'news'),
      domainRule('news-gossip', '9gag.com', '9GAG', 'news'),
      domainRule('news-gossip', 'buzzfeed.com', 'BuzzFeed', 'news'),
    ],
  },
];

const GITHUB_REMOTE_PRESETS = [
  {
    id: 'bm7-global-media',
    label: 'blackmatrix7 · GlobalMedia (海外流媒体)',
    url: 'https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/GlobalMedia/GlobalMedia.list',
    category: 'video',
  },
  {
    id: 'bm7-china-media',
    label: 'blackmatrix7 · ChinaMedia (国内影音)',
    url: 'https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/ChinaMedia/ChinaMedia.list',
    category: 'video',
  },
  {
    id: 'bm7-game',
    label: 'blackmatrix7 · Game (全球游戏)',
    url: 'https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/Game/Game.list',
    category: 'games',
  },
  {
    id: 'bm7-bilibili',
    label: 'blackmatrix7 · BiliBili 全域名',
    url: 'https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/BiliBili/BiliBili.list',
    category: 'video',
  },
  {
    id: 'bm7-tiktok',
    label: 'blackmatrix7 · TikTok / 抖音全域名',
    url: 'https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/TikTok/TikTok.list',
    category: 'video',
  },
  {
    id: 'v2fly-entertainment',
    label: 'v2fly · category-entertainment',
    url: 'https://raw.githubusercontent.com/v2fly/domain-list-community/master/data/category-entertainment',
    category: 'entertainment',
  },
];

function isValidDomainToken(token) {
  if (!token || token.length < 4 || token.length > 180) return false;
  if (!token.includes('.')) return false;
  if (!/^[a-z0-9.-]+$/.test(token)) return false;
  if (token.startsWith('.') || token.endsWith('.') || token.includes('..')) return false;
  // Reject bare IPv4 addresses
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(token)) return false;
  return true;
}

function isProtectedStudyDomain(domain) {
  const d = String(domain || '').trim().toLowerCase();
  if (!d) return true;
  for (const safe of PROTECTED_STUDY_DOMAINS) {
    if (d === safe || d.endsWith(`.${safe}`)) return true;
  }
  return false;
}

/**
 * Parses Clash/Mihomo/Surge/Shadowrocket `.list` & `.yaml`, v2fly `domain-list-community`,
 * AdGuard `||domain^`, and `/etc/hosts` text into deduplicated `url_block` rules.
 */
function parseExternalBlocklistText(rawText, { category = 'entertainment', labelPrefix = 'GitHub', maxRules = 300 } = {}) {
  const lines = String(rawText || '').split(/\r?\n/);
  const seen = new Set();
  const rules = [];
  let skippedProtected = 0;

  for (const rawLine of lines) {
    if (rules.length >= maxRules) break;
    // Strip inline comments (# or //) and leading YAML list dashes/quotes
    let line = rawLine.replace(/#.*$/, '').replace(/\/\/.*$/, '').trim();
    if (!line || line.startsWith('payload:') || line.startsWith('include:')) continue;
    line = line.replace(/^-\s*/, '').replace(/^['"]|['"]$/g, '').trim();
    if (!line) continue;

    let matchMode = 'domain';
    let pattern = '';

    // 1. Clash / Surge / Shadowrocket rule syntax: DOMAIN-SUFFIX,example.com / DOMAIN,a.b / DOMAIN-KEYWORD,tiktok
    const clashMatch = line.match(/^(DOMAIN-SUFFIX|DOMAIN|HOST-SUFFIX|HOST|DOMAIN-KEYWORD|HOST-KEYWORD)\s*,\s*([^,\s]+)/i);
    if (clashMatch) {
      const kind = clashMatch[1].toUpperCase();
      const val = clashMatch[2].trim().toLowerCase().replace(/^\.+/, '');
      if (kind.includes('KEYWORD')) {
        if (val.length >= 3 && /^[a-z0-9._-]+$/.test(val)) {
          matchMode = 'contains';
          pattern = val;
        }
      } else {
        pattern = val;
      }
    }
    // 2. Clash YAML domain-set syntax: '+.example.com' or '.example.com'
    else if (/^(?:\+\.|\*\.)?[a-z0-9.-]+\.[a-z]{2,}$/i.test(line)) {
      pattern = line.replace(/^(?:\+\.|\*\.)/, '').toLowerCase();
    }
    // 3. v2fly domain-list-community: full:www.a.com / domain:a.com / keyword:tiktok
    else if (/^(full|domain|keyword):/i.test(line)) {
      const [kindRaw, restRaw] = line.split(':', 2);
      const kind = kindRaw.toLowerCase();
      const val = String(restRaw || '').split(/\s+/)[0].replace(/@.*$/, '').trim().toLowerCase();
      if (kind === 'keyword') {
        if (val.length >= 3 && /^[a-z0-9._-]+$/.test(val)) {
          matchMode = 'contains';
          pattern = val;
        }
      } else {
        pattern = val;
      }
    }
    // 4. AdGuard / Adblock: ||example.com^
    else if (line.startsWith('||')) {
      const m = line.match(/^\|\|([a-z0-9.-]+\.[a-z]{2,})\^?/i);
      if (m) pattern = m[1].toLowerCase();
    }
    // 5. Hosts format: 0.0.0.0 example.com or 127.0.0.1 example.com
    else if (/^(?:0\.0\.0\.0|127\.0\.0\.1|::1)\s+/.test(line)) {
      const parts = line.split(/\s+/);
      if (parts[1]) pattern = parts[1].trim().toLowerCase();
    }

    if (!pattern) continue;
    if (matchMode === 'domain' && !isValidDomainToken(pattern)) continue;
    if (isProtectedStudyDomain(pattern)) {
      skippedProtected += 1;
      continue;
    }

    const dedupeKey = `${matchMode}:${pattern}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const safeSlug = pattern.replace(/[^a-z0-9]+/g, '-').slice(0, 48);
    rules.push({
      id: `gh-${category}-${safeSlug}`,
      ruleType: 'url_block',
      pattern,
      matchMode,
      action: 'redirect',
      label: `${labelPrefix} · ${pattern}`,
      category,
      enabled: 1,
    });
  }

  return { rules, skippedProtected };
}

function summarizeBlocklistPacks(existingRules = []) {
  const existingMap = new Map();
  for (const r of existingRules) {
    existingMap.set(`${r.ruleType}:${String(r.pattern || '').toLowerCase()}`, Boolean(r.enabled));
  }
  return BLOCKLIST_PACKS.map((pack) => {
    let installedCount = 0;
    let enabledCount = 0;
    let urlCount = 0;
    let appCount = 0;
    for (const r of pack.rules) {
      if (r.ruleType === 'app_block') appCount += 1;
      else urlCount += 1;
      const key = `${r.ruleType}:${String(r.pattern || '').toLowerCase()}`;
      if (existingMap.has(key)) {
        installedCount += 1;
        if (existingMap.get(key)) enabledCount += 1;
      }
    }
    return {
      id: pack.id,
      name: pack.name,
      nameEn: pack.nameEn,
      source: pack.source,
      description: pack.description,
      descriptionEn: pack.descriptionEn,
      category: pack.category,
      totalCount: pack.rules.length,
      urlCount,
      appCount,
      installedCount,
      enabledCount,
      active: enabledCount >= Math.ceil(pack.rules.length * 0.7),
    };
  });
}

function getBlocklistPackById(packId) {
  return BLOCKLIST_PACKS.find((p) => p.id === packId) || null;
}

module.exports = {
  BLOCKLIST_PACKS,
  GITHUB_REMOTE_PRESETS,
  summarizeBlocklistPacks,
  getBlocklistPackById,
  parseExternalBlocklistText,
};
