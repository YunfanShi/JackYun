/**
 * JackYun Desktop 100% Offline Static Bilingual Engine
 *
 * Uses the pre-compiled static offline language pack (/shared/i18n-pack.json)
 * extracted from all 632 UI source files (Next.js portal, 31 standalone HTML pages,
 * desktop overlays, backend tools, and 12 plugins).
 *
 * - ZERO online translation API calls at runtime
 * - 0ms instant language switching (zh <-> en)
 * - Exact lookup + dynamic date/counter templates + phrase-level fallback
 * - Lossless bidirectional round-trip & React-safe in-place Text.nodeValue updates
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || window.__jackyunBilingualInitialized) return;
  window.__jackyunBilingualInitialized = true;

  var STORAGE_KEY = 'jackyun_language';
  var PACK_URL = '/shared/i18n-pack.json';
  var CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
  var LATIN_WORD_RE = /[A-Za-z]{2,}/g;

  var SKIP_TAGS = {
    SCRIPT: 1,
    STYLE: 1,
    NOSCRIPT: 1,
    CODE: 1,
    PRE: 1,
    SVG: 1,
    MATH: 1,
    KBD: 1,
    TEXTAREA: 1,
    CANVAS: 1,
    IFRAME: 1,
  };

  var IGNORE_CLASS_RE = /\b(material-icons|material-icons-round|material-icons-outlined|material-symbols-outlined|material-symbols-rounded|katex|hljs|notranslate|ignore)\b/;

  // Instant inline core dictionary (active even before i18n-pack.json finishes loading in ~5ms)
  var zh2en = {
    '首页': 'Home',
    '工作台': 'Workbench',
    '任务安排': 'Task Planner',
    '课表与专注': 'Timetable & Focus',
    '本地笔记库': 'Notes Vault',
    '错题本': 'Mistake Book',
    '记忆曲线': 'Memory Curve',
    '专注管控': 'Focus Guard',
    '插件': 'Plugins',
    '开放平台': 'Open Platform',
    '设置': 'Settings',
    '帮助中心': 'Help Center',
    '学习指南': 'Study Guide',
    '新窗口': 'New Window',
    '今日学习与课表': "Today's Study & Timetable",
    '今日课程': "Today's Classes",
    '待复习': 'Due for Review',
    '今日完成': 'Completed Today',
    '当前模式': 'Current Mode',
    '学期': 'Term',
    '假期': 'Holiday',
    'Cue 管理': 'Manage CUEs',
    '添加任务': 'Add Task',
    '导入课表': 'Import Timetable',
    '今日': 'Today',
    '周课表': 'Weekly Timetable',
    '学习': 'Study',
    '题库': 'Question Bank',
    '学习记录': 'Study Log',
    '备忘录': 'Memos',
    '知识': 'Knowledge',
    '练习': 'Practice',
    'CUE 知识学习': 'CUE Knowledge Study',
    '刷新工具状态': 'Refresh Tools',
    '测试调用': 'Test Call',
    'WRITE · 需确认': 'WRITE · Approval Required',

    '我的内容': 'My Vocabulary',
    '概览': 'Overview',
    '复习': 'Review',
    '词库': 'Vocabulary',
    '导入 TXT/粘贴': 'Import TXT or Paste',
    '全部': 'All',
    '学习中': 'Learning',
    '已掌握': 'Mastered',
    '错词本': 'Mistakes',
    '词库导入与导出': 'Vocabulary Import and Export',
    '粘贴 AI 返回的 JSON 或每行一条的单词数据。导入前会检查格式并跳过重复单词。': 'Paste JSON from an AI assistant or one word per line. Entries are checked before import and duplicates are skipped.',
    '复制 AI 提示词': 'Copy AI Prompt',
    '下载词库 JSON': 'Download Vocabulary JSON',
    '复制词库 JSON': 'Copy Vocabulary JSON',
    '单词|释义|例句|翻译 (每行一个)': 'Word | Meaning | Example | Translation (one per line)',
    '取消': 'Cancel',
    '开始导入': 'Import',
    '选择 TXT 或 JSON 文件': 'Choose a TXT or JSON File',
    '请先粘贴内容或选择文件。': 'Paste content or choose a file first.',
    '已复制': 'Copied',
    '复制失败，请检查剪贴板权限': 'Copy failed. Check clipboard permissions.',
    '文件不能超过 5 MiB。': 'The file must be no larger than 5 MiB.',
    '文件读取失败，请重试。': 'Could not read the file. Please try again.',
    'JSON 必须是数组或包含 words 数组。': 'JSON must be an array or an object containing a words array.',
    '请提供 1 至 10000 条单词。': 'Provide between 1 and 10,000 words.',
    '格式有误，请检查内容。': 'Invalid format. Check the content.',
    '自动发音 (TTS)': 'Automatic pronunciation (TTS)',
    '显示单词时自动朗读': 'Read words aloud automatically',
    '语速调节': 'Speech rate',
    '快捷键设置 (点击录制)': 'Keyboard shortcuts (click to record)',
    '清空所有数据': 'Clear all data',

  };
  var en2zh = {
    'Home': '首页',
    'Workbench': '工作台',
    'Dashboard': '工作台',
    'Task Planner': '任务安排',
    'Timetable & Focus': '课表与专注',
    'Notes Vault': '本地笔记库',
    'Plugins': '插件',
    'Open Platform': '开放平台',
    'Settings': '设置',
    'New Window': '新窗口',
    'Quick AI': '快捷 AI',
  };

  // First-char bucketed Chinese phrases (2..36 chars) for O(k) fast fallback on dynamic UI strings
  var zhPhrasesSorted = [];
  var zhFirstCharIndex = Object.create(null);
  var MAX_PHRASE_SCAN_LEN = 320;
  var RESULT_CACHE_LIMIT = 4000;
  var resultCacheSize = 0;
  var packLoaded = false;
  var packLoading = false;
  var isSweeping = false;
  var sweepTimer = null;
  var pendingRoots = typeof Set !== 'undefined' ? new Set() : null;
  var pendingFullSweep = false;
  var observer = null;
  var currentLang = 'zh';
  var hasUsedEn = false;
  var resultCache = Object.create(null);

  var MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var WEEKDAYS_ZH_EN = {
    '星期一': 'Mon', '星期二': 'Tue', '星期三': 'Wed', '星期四': 'Thu',
    '星期五': 'Fri', '星期六': 'Sat', '星期日': 'Sun', '星期天': 'Sun',
    '周一': 'Mon', '周二': 'Tue', '周三': 'Wed', '周四': 'Thu',
    '周五': 'Fri', '周六': 'Sat', '周日': 'Sun',
  };

  function readCookieLang() {
    try {
      var m = document.cookie.match(/(?:^|;\s*)jackyun_language=(zh|en)(?:;|$)/);
      if (m) return m[1];
    } catch (e) {}
    return null;
  }

  function getLang() {
    var fromCookie = readCookieLang();
    if (fromCookie === 'en' || fromCookie === 'zh') return fromCookie;
    try {
      var stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored === 'en' || stored === 'zh') return stored;
    } catch (e) {}
    try {
      var params = new URLSearchParams(window.location.search || '');
      var q = params.get('lang');
      if (q === 'en' || q === 'zh') return q;
    } catch (e) {}
    return 'zh';
  }

  function syncHtmlLang(lang) {
    try {
      document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
      document.documentElement.setAttribute('data-jackyun-lang', lang);
    } catch (e) {}
  }

  function broadcastToIframes(lang) {
    try {
      var frames = document.querySelectorAll('iframe');
      for (var i = 0; i < frames.length; i++) {
        try {
          if (frames[i].contentWindow) {
            frames[i].contentWindow.postMessage({ type: 'jackyun-language', language: lang }, '*');
          }
        } catch (e) {}
      }
    } catch (e) {}
  }

  function shouldSkipElement(el) {
    var cur = el;
    var depth = 0;
    while (cur && cur.nodeType === 1 && depth < 12) {
      if (SKIP_TAGS[cur.tagName]) return true;
      if (cur.isContentEditable) return true;
      if (cur.getAttribute && cur.getAttribute('translate') === 'no') return true;
      var cls = typeof cur.className === 'string' ? cur.className : '';
      if (cls && IGNORE_CLASS_RE.test(cls)) return true;
      cur = cur.parentElement;
      depth++;
    }
    return false;
  }

  function buildPhraseIndex() {
    var keys = Object.keys(zh2en);
    var phrases = [];
    var index = Object.create(null);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k.length >= 2 && k.length <= 36 && CJK_RE.test(k)) {
        phrases.push(k);
      }
    }
    phrases.sort(function (a, b) {
      return b.length - a.length;
    });
    for (var j = 0; j < phrases.length; j++) {
      var p = phrases[j];
      var ch = p.charCodeAt(0);
      if (!index[ch]) index[ch] = [];
      index[ch].push(p);
    }
    zhPhrasesSorted = phrases;
    zhFirstCharIndex = index;
    resultCache = Object.create(null);
    resultCacheSize = 0;
  }

  function translateDynamicZhToEn(s) {
    var out = s;

    // Dates: "2026年12月10日 星期四" / "12 月 10 日 星期四" / "12月10日"
    out = out.replace(
      /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*(星期[一二三四五六日天]|周[一二三四五六日]))?/g,
      function (_, y, m, d, wd) {
        var mon = MONTHS_EN[Number(m) - 1] || m;
        var w = wd && WEEKDAYS_ZH_EN[wd] ? WEEKDAYS_ZH_EN[wd] + ', ' : '';
        return w + mon + ' ' + Number(d) + ', ' + y;
      },
    );
    out = out.replace(
      /(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*(星期[一二三四五六日天]|周[一二三四五六日]))?/g,
      function (_, m, d, wd) {
        var mon = MONTHS_EN[Number(m) - 1] || m;
        var w = wd && WEEKDAYS_ZH_EN[wd] ? WEEKDAYS_ZH_EN[wd] + ', ' : '';
        return w + mon + ' ' + Number(d);
      },
    );

    // Cordis microkernel header: "Cordis 微内核已挂载 Agent 工具（10 插件 · 18 工具）"
    out = out.replace(
      /Cordis\s*微内核已挂载\s*Agent\s*工具[（(]\s*(\d+)\s*插件\s*[·•]\s*(\d+)\s*工具\s*[）)]/g,
      'Cordis Microkernel Agent Tools ($1 Plugins · $2 Tools)',
    );

    // Dynamic CUE answer card & AI coach templates
    out = out.replace(/^之前的作答（最近\s*(\d+)\s*次）$/, 'Previous attempts (last $1)');
    out = out.replace(/^版本\s*(\d+)\s*\/\s*(\d+)$/, 'Version $1/$2');
    out = out.replace(/^极速非思考\s*·\s*(.+)$/, 'Fast Non-Thinking · $1');
    out = out.replace(/^✓\s*本机\s*AI\s*语义对比完成（(.+?)\s*·\s*([0-9.]+s)）$/, '✓ Local AI Semantic Check Done ($1 · $2)');
    out = out.replace(/^正在等待\s*(.+?)\s*返回语义批改…$/, 'Waiting for semantic check from $1…');
    out = out.replace(/^本地模型请求失败[（(]HTTP\s*(\d+)[）)]。?$/, 'Local model request failed (HTTP $1).');
    out = out.replace(/^基础字面对比\s*·\s*字面重合\s*(\d+)%$/, 'Basic Literal Diff · $1% overlap');
    out = out.replace(/^基础字面对比\s*·\s*未提供参考答案$/, 'Basic Literal Diff · No reference answer');
    out = out.replace(/^我的答案（AI\s*语义高亮）$/, 'My Answer (AI Semantic Highlight)');
    out = out.replace(/^参考答案（遗漏要点已标黄）$/, 'Reference Answer (Missing points highlighted)');
    out = out.replace(/^已连接本机：(.+)$/, 'Connected locally: $1');
    out = out.replace(/^本机探测：✓\s*已发现\s*(.+)$/, 'Local probe: ✓ Found $1');
    out = out.replace(/^（当前题型：(.+)）$/, '(Question type: $1)');
    out = out.replace(/^开始「(.+)」$/, 'Start "$1"');
    out = out.replace(/^偏差提示：(.+)$/, 'Mismatch hint: $1');
    out = out.replace(/^浏览器语音识别中断\s*\((.+?)\)；建议切回「内置开源\s*Whisper」。$/, 'Browser speech recognition interrupted ($1); try switching back to Built-in Whisper.');

    out = out.replace(/^已导入\s*(\d+)\s*条，跳过\s*(\d+)\s*条重复单词。$/, 'Imported $1 words; skipped $2 duplicates.');
    out = out.replace(/^第\s*(\d+)\s*条缺少单词或释义，或例句字段格式有误。$/, 'Entry $1 is missing a word or meaning, or contains an invalid example.');

    // Live dashboard, timetable, focus & study templates
    out = out.replace(/^正在进行：(.+?)[（(]距本节结束还有\s*(\d+)\s*分钟[）)]。?$/, 'In progress: $1 ($2 min left).');
    out = out.replace(/^下一节：(.+?)[（(]([0-9:]+)\s*开始，还有\s*(\d+)\s*分钟[）)]。?$/, 'Next: $1 (starts $2, in $3 min).');
    out = out.replace(/^(?:下一节|下节)：(.+)$/, 'Next: $1');
    out = out.replace(/^今日总节数：(\d+)$/, "Today's classes: $1");
    out = out.replace(/^已开启\s*(\d+)\s*分钟深度专注$/, '$1-min Deep Focus active');
    out = out.replace(/^当前已启用\s*(\d+)\s*条软件与\s*URL\s*规则$/, '$1 app & URL rules active');
    out = out.replace(/^macOS\s*前台监测运行中[（(]当前：(.+?)[）)]$/, 'macOS foreground monitor active (Current: $1)');
    out = out.replace(/^URL\s*拦截命中：「(.+?)」(.*)$/, 'URL blocked: "$1"$2');
    out = out.replace(/^软件拦截命中：「(.+?)」(.*)$/, 'App blocked: "$1"$2');
    out = out.replace(/^今日该节已临时调课为「(.+?)」[（(]不影响基础周课表[）)]。?$/, 'Swapped today\u2019s class to "$1" (weekly base timetable unchanged).');
    out = out.replace(/^累计\s*(\d+)\s*次复习记录$/, '$1 total reviews');
    out = out.replace(/^当前优先攻克：(.+?)[（(](\d+)\s*条薄弱\s*[·•]\s*(\d+)\s*条到期[）)]$/, 'Priority focus: $1 ($2 weak · $3 due)');
    out = out.replace(/^共\s*(\d+)\s*门学科\s*[·•]\s*当前到期\s*(\d+)\s*条\s*[·•]\s*薄弱\s*(\d+)\s*条$/, '$1 subjects · $2 due · $3 weak');
    out = out.replace(/^薄弱\s*(\d+)\s*[·•]\s*到期\s*(\d+)$/, 'Weak $1 · Due $2');
    out = out.replace(/^查看当天全部\s*(\d+)\s*节课$/, 'View all $1 classes today');
    out = out.replace(/^进入第\s*(\d+)\s*组$/, 'Go to Group $1');
    out = out.replace(/^第\s*(\d+)\s*组$/, 'Group $1');
    out = out.replace(/^第\s*(\d+)\s*\/\s*(\d+)\s*题$/, 'Question $1 / $2');
    out = out.replace(/^第\s*(\d+)\s*题$/, 'Question $1');
    out = out.replace(/^(?:还剩|剩余)\s*(\d+)\s*题$/, '$1 questions left');
    out = out.replace(/^(?:还剩|剩余)\s*(\d+)\s*题等待复习。?$/, '$1 questions waiting for review.');
    out = out.replace(/^已导入\s*(\d+)\s*篇笔记$/, 'Imported $1 notes');
    out = out.replace(/^已重命名为\s*(.+)$/, 'Renamed to $1');
    out = out.replace(/^已选择:\s*(.+)$/, 'Selected: $1');
    out = out.replace(/^大纲\s*\((\d+)\)$/, 'Outline ($1)');
    out = out.replace(/^已选\s*(\d+)\s*项$/, '$1 selected');
    out = out.replace(/^当前\s*(\d+)\s*条$/, '$1 items');

    // AI Workspace, Study Tools & AI Everywhere dynamic messages
    out = out.replace(/^当前所在页面：(.+?)[（(](.+?)[）)]$/, 'Current page: $1 ($2)');
    out = out.replace(/^当前所在页面：(.+)$/, 'Current page: $1');
    out = out.replace(/^引用划词[（(](\d+)\s*字[）)]$/, 'Quoted selection ($1 chars)');
    out = out.replace(/^图片「(.+?)」超过\s*(\d+)\s*MB\s*上限$/, 'Image "$1" exceeds the $2 MB limit');
    out = out.replace(/^保存档案失败[（(]HTTP\s*(\d+)[）)]$/, 'Failed to save profile (HTTP $1)');
    out = out.replace(/^已保存档案「(.+?)」[（(]API\s*密钥已安全存入\s*macOS\s*钥匙串，前端不保留明文[）)]。?$/, 'Saved profile "$1" (API key stored securely in macOS Keychain).');
    out = out.replace(/^已跳过：单条消息最多附加\s*(\d+)\s*个文件。?$/, 'Skipped: up to $1 files per message.');
    out = out.replace(/^已拦截：当前模型「(.+?)」不支持识图。?$/, 'Blocked: current model "$1" does not support vision.');
    out = out.replace(/^超过单图上限[（(](.+?)\s*>\s*4\s*MB[）)]。?$/, 'Exceeds single-image limit ($1 > 4 MB).');
    out = out.replace(/^已跳过：编码后总请求体将超过\s*18\s*MB\s*上限[（(]预计\s*(.+?)[）)]。?$/, 'Skipped: total payload would exceed 18 MB (est. $1).');
    out = out.replace(/^超过\s*16\s*MB\s*文档解析上限[（(]当前\s*(.+?)[）)]。?$/, 'Exceeds 16 MB document limit (current $1).');
    out = out.replace(/^已解析\s*(.+?)[（(](\d+)\s*页[）)]，已截断保留前\s*([0-9,]+)\s*\/\s*([0-9,]+)\s*字[（(]完整全文可导入知识库[）)]。?$/, 'Parsed $1 ($2 pages), truncated to first $3 / $4 chars (import full text to Knowledge Base).');
    out = out.replace(/^超过\s*300\s*KB\s*限制[（(](.+?)[）)]；建议导入「知识库\s*\/\s*PDF」进行完整检索。?$/, 'Exceeds 300 KB limit ($1); import to Knowledge Base / PDF for full search.');
    out = out.replace(/^已截断：仅保留前\s*([0-9,]+)\s*\/\s*([0-9,]+)\s*字[（(]可移除或改导入知识库[）)]。?$/, 'Truncated to first $1 / $2 chars (remove or import to Knowledge Base).');
    out = out.replace(/^当前模型「(.+?)」不支持识图，请先移除图片或切换支持视觉的模型。?$/, 'Model "$1" does not support vision. Remove the image or switch to a vision model.');
    out = out.replace(/^导出时间：(.+)$/, 'Exported: $1');
    out = out.replace(/^已导入\s*(\d+)\s*个会话[（(]导入前已自动备份[）)]$/, 'Imported $1 conversations (auto-backed up first)');
    out = out.replace(/^上次默认模型[（(](.+?)[）)]当前未加载，已自动切换到「(.+?)」。?$/, 'Previous default model ($1) is not loaded; switched to "$2".');
    out = out.replace(/^中断原因：(.+)$/, 'Stopped: $1');
    out = out.replace(/^附件处理结果[（(]共\s*(\d+)\s*个文件[）)]$/, 'Attachment summary ($1 files)');
    out = out.replace(/^已附加\s*(\d+)\/(\d+)\s*个文件\s*[·•]\s*编码后总请求体：(.+?)\s*\/\s*18\s*MB$/, 'Attached $1/$2 files · Payload: $3 / 18 MB');
    out = out.replace(/^「(.+?)」解析失败：(.+)$/, 'Failed to parse "$1": $2');
    out = out.replace(/^已索引「(.+?)」[（(](\d+)\s*个片段，(\d+)\s*字[）)]$/, 'Indexed "$1" ($2 chunks, $3 chars)');
    out = out.replace(/^已重建索引[（(](\d+)\s*个片段[）)]$/, 'Index rebuilt ($1 chunks)');
    out = out.replace(/^解析失败：(.+)$/, 'Parse failed: $1');
    out = out.replace(/^提取文本预览：(.+)$/, 'Extracted text preview: $1');
    out = out.replace(/^今日待复习卡片[（(]共\s*(\d+)\s*条，已选\s*(\d+)\s*条[）)]$/, 'Due CUEs today ($1 total, $2 selected)');
    out = out.replace(/^可编辑复习安排[（(]已选\s*(\d+)\s*项\s*[·•]\s*共\s*(\d+)\s*分钟[）)]$/, 'Editable review plan ($1 selected · $2 min total)');
    out = out.replace(/^已保存到本地笔记：(.+)$/, 'Saved to local note: $1');
    out = out.replace(/^立即闭卷复习刚保存的\s*CUE[（(](\d+)\s*\/\s*(\d+)[）)]$/, 'Review newly saved CUEs now ($1 / $2)');
    out = out.replace(/^已智能拆分为\s*(\d+)\s*张卡片\s*[·•]\s*已勾选\s*(\d+)\s*张$/, 'Split into $1 cards · $2 selected');

    // Tasks, Backup, Schedule, Goal, Countdown & Studyplan dynamic messages
    out = out.replace(/^已智能排入\s*(.+?)[（(]可在「最近\s*7\s*天」查看[）)]$/, 'Smart-scheduled for $1 (view in Last 7 Days)');
    out = out.replace(/^已复制生成「(.+?)」$/, 'Duplicated "$1"');
    out = out.replace(/^已完成！并按循环规则自动生成下次任务[（(](.+?)[）)]$/, 'Completed! Next recurring task created ($1)');
    out = out.replace(/^已根据勾选课程生成\s*(\d+)\s*项学习任务[（(]含可执行检查项[）)]$/, 'Generated $1 study tasks from selected courses');
    out = out.replace(/^已开启正计时专注：(.+)$/, 'Stopwatch focus started: $1');
    out = out.replace(/^已更新今日空余时间[（(]共\s*(\d+)m，(\d+)\s*个时段[）)]$/, 'Updated today\u2019s free time ($1m total, $2 slots)');
    out = out.replace(/^已导入\s*(\d+)\s*条任务[（(]自动跳过重复\s*ID，未覆盖已有数据[）)]$/, 'Imported $1 tasks (duplicate IDs skipped)');
    out = out.replace(/^标签筛选：#(.+)$/, 'Tag filter: #$1');
    out = out.replace(/^已保存快照[（(](\d+)\s*条\s*CUE[）)]。?$/, 'Snapshot saved ($1 CUEs).');
    out = out.replace(/^备份已导出，包含桌面数据库和\s*(\d+)\s*项页面数据。?$/, 'Backup exported with desktop database and $1 page records.');
    out = out.replace(/^备份恢复完成。新增\s*(\d+)\s*项缺失页面数据，保留\s*(\d+)\s*项已有数据。?$/, 'Backup restored: added $1 missing items, kept $2 existing.');
    out = out.replace(/^已保存\s*(\d+)\s*份本机快照\s*[·•]\s*包括桌面\s*SQLite、图片、课表、专注规则及插件数据$/, '$1 local snapshots saved · SQLite, images, timetable, focus rules & plugins');
    out = out.replace(/^页面数据：(\d+)\s*项，仅补充缺失内容，已有内容保留。?$/, 'Page data: $1 items (fills missing items only, keeps existing).');
    out = out.replace(/^添加\s*(\d+)\s*项$/, 'Add $1 items');
    out = out.replace(/^删除学科「(.+?)」及其单元配置吗？学习记录和\s*Cue\s*不会被删除。?$/, 'Delete subject "$1" and its units? Study logs and CUEs will be kept.');
    out = out.replace(/^删除大单元「(.+?)」吗？$/, 'Delete unit "$1"?');
    out = out.replace(/^确定取消任务「(.+?)」吗？$/, 'Cancel task "$1"?');
    out = out.replace(/^将\s*(.+?)\s*添加到\s*(.+)$/, 'Add $1 to $2');
    out = out.replace(/^题库读取失败，原数据已保留：(.+)$/, 'Failed to load question bank (original kept): $1');
    out = out.replace(/^(\d+)天(\d{1,2})时(\d{1,2})分(\d{1,2})秒$/, '$1d $2h $3m $4s');
    out = out.replace(/^(\d{1,2})时(\d{1,2})分(\d{1,2})秒$/, '$1h $2m $3s');
    out = out.replace(/^(\d+)\s*分钟[（(](\d+)\s*次专注[）)]$/, '$1 min ($2 focus sessions)');
    out = out.replace(/^⏳\s*(.+?)\s*剩余\s*(\d+)\s*秒，结束时要播放铃声吗？$/, '⏳ $1 has $2s left. Play alarm when finished?');
    out = out.replace(/^已触发结束：(.+)$/, 'Triggered finish: $1');
    out = out.replace(/^已执行预加载：(.+)$/, 'Preloaded: $1');
    out = out.replace(/^已展示结束动画：(.+)$/, 'Displayed finish animation: $1');
    out = out.replace(/^测试失败：(.+)$/, 'Test failed: $1');
    out = out.replace(/^当前时间：(.+)$/, 'Current time: $1');
    out = out.replace(/^距离\s*IGCSE\s*考试：(\d+)\s*天$/, 'IGCSE Exams in $1 days');
    out = out.replace(/^距离\s*IGCSE\s*考试：已到$/, 'IGCSE Exams: Today');
    out = out.replace(/^距离开学：(\d+)\s*天$/, 'School starts in $1 days');
    out = out.replace(/^距离开学：已开学$/, 'School started');
    out = out.replace(/^已完成\s*(\d+)\s*张[（(]报考范围内\s*(\d+)\s*张\s*[·•]\s*范围外\s*(\d+)\s*张[）)]$/, 'Completed $1 papers ($2 in syllabus · $3 outside)');
    out = out.replace(/^已清空清单[（(]原\s*(\d+)\s*张[）)]$/, 'Cleared list ($1 papers)');
    out = out.replace(/^已合并\s*(\d+)\s*条新数据[（(]跳过\s*(\d+)\s*条重复[）)]$/, 'Merged $1 new records ($2 duplicates skipped)');

    // Time, duration & relative countdown patterns ("几分钟" etc.)
    out = out.replace(/(\d+)\s*[–-]\s*(\d+)\s*天后巩固/g, 'Review in $1–$2 days');
    out = out.replace(/(\d+)\s*小时\s*(\d+)\s*分钟/g, '$1h $2m');
    out = out.replace(/距本节结束还有\s*(\d+)\s*分钟/g, '$1 min left in class');
    out = out.replace(/(?:还剩|剩余|还有|距离结束还有|剩)\s*(\d+)\s*分钟/g, '$1 min left');
    out = out.replace(/(?:还剩|剩余|还有|剩)\s*(\d+)\s*m\b/g, '$1m left');
    out = out.replace(/(?:还剩|剩余|还有|剩)\s*(\d+)\s*小时/g, '$1 hr left');
    out = out.replace(/(?:还剩|剩余|还有|剩)\s*(\d+)\s*秒/g, '$1s left');
    out = out.replace(/(?:还剩|剩余|还有|剩)\s*(\d+)\s*天/g, '$1 days left');
    out = out.replace(/约\s*(\d+)\s*分钟阅读/g, '~$1 min read');
    out = out.replace(/约\s*(\d+)\s*分钟/g, '~$1 min');
    out = out.replace(/(\d+)\s*分钟后/g, 'in $1 min');
    out = out.replace(/(\d+)\s*分钟前/g, '$1 min ago');
    out = out.replace(/(\d+)\s*小时后/g, 'in $1 hr');
    out = out.replace(/(\d+)\s*小时前/g, '$1 hr ago');
    out = out.replace(/(\d+)\s*天后/g, 'in $1 days');
    out = out.replace(/(\d+)\s*天前/g, '$1d ago');
    out = out.replace(/(\d+)\s*秒后/g, 'in $1s');
    out = out.replace(/(\d+)\s*秒前/g, '$1s ago');
    out = out.replace(/(\d+)\s*分钟/g, '$1 min');
    out = out.replace(/(\d+)\s*小时/g, '$1 hr');
    out = out.replace(/(\d+)\s*天/g, '$1 days');
    out = out.replace(/(\d+)\s*秒/g, '$1s');
    out = out.replace(/(\d+)\s*周/g, '$1 wks');
    out = out.replace(/(\d+)\s*个番茄/g, '$1 pomodoros');
    out = out.replace(/(\d+)\s*个循环/g, '$1 cycles');

    // Common dynamic counters & labels
    out = out.replace(/^找到\s*(\d+)\s*个资源$/g, 'Found $1 resources');
    out = out.replace(/^显示\s*(\d+)\s*\/\s*(\d+)\s*首诗词$/g, 'Showing $1 / $2 poems');
    out = out.replace(/^复习此组\s*\((\d+)\)$/g, 'Review Group ($1)');
    out = out.replace(/^正在重定向到\s*(.+?)\s*[….]+\s*(\d+)s$/g, 'Redirecting to $1 … $2s');
    out = out.replace(/^前往\s*(.+)$/g, 'Go to $1');
    out = out.replace(/^完成\s*(\d+)\s*次$/g, 'Completed $1 times');
    out = out.replace(/^最佳\s*(.+)$/g, 'Best $1');
    out = out.replace(/(\d+)\s*条待复习/g, '$1 due for review');
    out = out.replace(/待复习\s*(\d+)/g, 'Due $1');
    out = out.replace(/(\d+)\s*条薄弱/g, '$1 weak');
    out = out.replace(/(\d+)\s*条到期/g, '$1 due');
    out = out.replace(/薄弱\s*(\d+)/g, 'Weak $1');
    out = out.replace(/到期\s*(\d+)/g, 'Due $1');
    out = out.replace(/今日\s*(\d+)\s*轮/g, 'Today: $1 rounds');
    out = out.replace(/共\s*(\d+)\s*门学科/g, '$1 subjects');
    out = out.replace(/共\s*(\d+)\s*个资源/g, '$1 resources');
    out = out.replace(/共\s*(\d+)\s*篇/g, '$1 notes');
    out = out.replace(/共\s*(\d+)\s*条/g, '$1 total');
    out = out.replace(/共\s*(\d+)\s*个/g, '$1 total');
    out = out.replace(/共\s*(\d+)\s*项/g, '$1 items');
    out = out.replace(/共\s*(\d+)\s*题/g, '$1 questions');
    out = out.replace(/共\s*(\d+)\s*页/g, '$1 pages');
    out = out.replace(/第\s*(\d+)\s*页/g, 'Page $1');
    out = out.replace(/(\d+)\s*个资源/g, '$1 resources');
    out = out.replace(/(\d+)\s*个工具/g, '$1 tools');
    out = out.replace(/(\d+)\s*首诗词/g, '$1 poems');
    out = out.replace(/(\d+)\s*星/g, '$1 stars');
    out = out.replace(/(\d+)\s*次/g, '$1 times');
    out = out.replace(/(\d+)\s*字/g, '$1 chars');
    out = out.replace(/(\d+)\s*行/g, '$1 lines');
    out = out.replace(/(\d+)\s*插件/g, '$1 plugins');
    out = out.replace(/(\d+)\s*工具/g, '$1 tools');
    out = out.replace(/(\d+)\s*节课/g, '$1 classes');
    out = out.replace(/(\d+)\s*门课程/g, '$1 courses');
    out = out.replace(/(\d+)\s*张卡片/g, '$1 cards');
    out = out.replace(/(\d+)\s*条\s*CUE/g, '$1 CUEs');

    // Exact match after dynamic cleanup
    if (Object.prototype.hasOwnProperty.call(zh2en, out)) {
      return zh2en[out];
    }

    // Split by common UI delimiters (" · ", "：", ": ", "（", "）", " / ") and translate each piece
    if (CJK_RE.test(out)) {
      var parts = out.split(/(\s*[·•|/→←—–]\s*|[：:（）()【】「」])/);
      if (parts.length > 1) {
        var rebuilt = [];
        for (var p = 0; p < parts.length; p++) {
          var seg = parts[p];
          var ts = seg.trim();
          if (ts && CJK_RE.test(ts) && Object.prototype.hasOwnProperty.call(zh2en, ts)) {
            rebuilt.push(seg.replace(ts, zh2en[ts]));
          } else if (seg === '（') {
            rebuilt.push(' (');
          } else if (seg === '）') {
            rebuilt.push(')');
          } else if (seg === '：') {
            rebuilt.push(': ');
          } else if (seg === '「') {
            rebuilt.push('"');
          } else if (seg === '」') {
            rebuilt.push('"');
          } else {
            rebuilt.push(seg);
          }
        }
        out = rebuilt.join('').replace(/\s{2,}/g, ' ').trim();
      }
    }

    // First-char bucketed longest-phrase replacement for short/medium UI fragments only
    if (CJK_RE.test(out) && out.length <= MAX_PHRASE_SCAN_LEN && zhPhrasesSorted.length > 0) {
      var seenCodes = Object.create(null);
      var candidates = [];
      for (var c = 0; c < out.length; c++) {
        var code = out.charCodeAt(c);
        if (seenCodes[code]) continue;
        seenCodes[code] = 1;
        var bucket = zhFirstCharIndex[code];
        if (bucket) {
          for (var b = 0; b < bucket.length; b++) {
            var cand = bucket[b];
            if (cand.length <= out.length && out.indexOf(cand) !== -1) {
              candidates.push(cand);
            }
          }
        }
      }
      if (candidates.length > 1) {
        candidates.sort(function (a, b) {
          return b.length - a.length;
        });
      }
      for (var i = 0; i < candidates.length; i++) {
        var phrase = candidates[i];
        if (out.indexOf(phrase) !== -1) {
          out = out.split(phrase).join(' ' + zh2en[phrase] + ' ');
          if (!CJK_RE.test(out)) break;
        }
      }
      out = out
        .replace(/（/g, ' (')
        .replace(/）/g, ')')
        .replace(/：/g, ': ')
        .replace(/，/g, ', ')
        .replace(/。/g, '.')
        .replace(/；/g, '; ')
        .replace(/、/g, ', ')
        .replace(/\s+([,.;:!?)\]])/g, '$1')
        .replace(/([(\[])\s+/g, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim();
    }

    return out;
  }

  function setCache(key, val) {
    if (resultCacheSize >= RESULT_CACHE_LIMIT) {
      resultCache = Object.create(null);
      resultCacheSize = 0;
    }
    resultCache[key] = val;
    resultCacheSize++;
  }

  function translateText(raw, targetLang) {
    if (!raw) return raw;
    var trimmed = raw.trim();
    if (!trimmed) return raw;

    var start = raw.indexOf(trimmed);
    var lead = raw.slice(0, start);
    var trail = raw.slice(start + trimmed.length);

    // Normalize internal whitespace for dictionary lookup
    var normalized = trimmed.replace(/\s+/g, ' ');
    var cacheKey = targetLang + '::' + normalized;
    if (Object.prototype.hasOwnProperty.call(resultCache, cacheKey)) {
      return lead + resultCache[cacheKey] + trail;
    }

    if (targetLang === 'en') {
      if (!CJK_RE.test(normalized)) return raw;
      var hit = zh2en[normalized] || zh2en[trimmed];
      if (!hit || CJK_RE.test(hit)) {
        var dynamicHit = translateDynamicZhToEn(normalized);
        // Partial phrase substitution corrupts prose and user content. Only show
        // a generated translation when the entire string could be translated.
        hit = CJK_RE.test(dynamicHit) ? normalized : dynamicHit;
      }
      setCache(cacheKey, hit);
      return lead + hit + trail;
    } else {
      // targetLang === 'zh'
      if (CJK_RE.test(normalized)) return raw;
      if (!LATIN_WORD_RE.test(normalized)) return raw;
      LATIN_WORD_RE.lastIndex = 0;
      var zhHit = en2zh[normalized] || en2zh[trimmed];
      if (zhHit) {
        setCache(cacheKey, zhHit);
        return lead + zhHit + trail;
      }
      return raw;
    }
  }

  function sweepDom(root) {
    if (!document.body || isSweeping) return;
    isSweeping = true;
    var targetLang = currentLang;

    try {
      syncHtmlLang(targetLang);

      // 1. Document title
      if (document.title) {
        if (document.__jyLastTitle !== undefined && document.title !== document.__jyLastTitle) {
          document.__jyOrigTitle = document.title;
        }
        if (document.__jyOrigTitle === undefined) {
          document.__jyOrigTitle = document.title;
        }
        var nextTitle = translateText(document.__jyOrigTitle, targetLang);
        document.__jyLastTitle = nextTitle;
        if (document.title !== nextTitle) document.title = nextTitle;
      }

      // 2. All visible text nodes
      var container = root && root.nodeType === 1 ? root : document.body;
      var walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      var node;
      while ((node = walker.nextNode())) {
        var parent = node.parentElement;
        if (!parent || shouldSkipElement(parent)) continue;
        var val = node.nodeValue;
        if (!val || !val.trim()) continue;

        if (node.__jyLastApplied !== undefined && val !== node.__jyLastApplied) {
          node.__jyOrigText = val;
        }
        if (node.__jyOrigText === undefined) {
          node.__jyOrigText = val;
        }

        var nextVal = translateText(node.__jyOrigText, targetLang);
        node.__jyLastApplied = nextVal;
        if (val !== nextVal) {
          node.nodeValue = nextVal;
        }
      }

      // 3. Attributes (placeholder, title, aria-label, alt) & submit/button inputs
      var attrs = ['placeholder', 'title', 'aria-label', 'alt'];
      var els = container.querySelectorAll('[placeholder],[title],[aria-label],[alt],input[type="button"],input[type="submit"]');
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (shouldSkipElement(el)) continue;
        for (var a = 0; a < attrs.length; a++) {
          var attr = attrs[a];
          var cur = el.getAttribute(attr);
          if (!cur || !cur.trim()) continue;
          var ok = '__jyOrig_' + attr.replace(/-/g, '_');
          var lk = '__jyLast_' + attr.replace(/-/g, '_');
          if (el[lk] !== undefined && cur !== el[lk]) el[ok] = cur;
          if (el[ok] === undefined) el[ok] = cur;

          var nextAttr = translateText(el[ok], targetLang);
          el[lk] = nextAttr;
          if (cur !== nextAttr) el.setAttribute(attr, nextAttr);
        }
        if (el.tagName === 'INPUT' && (el.type === 'button' || el.type === 'submit') && el.value) {
          if (el.__jyLast_val !== undefined && el.value !== el.__jyLast_val) el.__jyOrig_val = el.value;
          if (el.__jyOrig_val === undefined) el.__jyOrig_val = el.value;
          var nv = translateText(el.__jyOrig_val, targetLang);
          el.__jyLast_val = nv;
          if (el.value !== nv) el.value = nv;
        }
      }
    } finally {
      isSweeping = false;
    }
  }

  function isTypingActive() {
    try {
      var ae = document.activeElement;
      if (!ae) return false;
      var tag = ae.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(ae.isContentEditable);
    } catch (e) {
      return false;
    }
  }

  function runPendingSweep() {
    if (pendingFullSweep || !pendingRoots || pendingRoots.size === 0 || pendingRoots.size > 25) {
      pendingFullSweep = false;
      if (pendingRoots) pendingRoots.clear();
      sweepDom();
      return;
    }
    var roots = Array.from(pendingRoots);
    pendingRoots.clear();
    for (var i = 0; i < roots.length; i++) {
      var r = roots[i];
      if (r && r.isConnected !== false) sweepDom(r);
    }
  }

  function scheduleSweep(delayMs, forceFull) {
    if (forceFull !== false) pendingFullSweep = true;
    if (sweepTimer) clearTimeout(sweepTimer);
    var baseDelay = typeof delayMs === 'number' ? delayMs : 40;
    var typing = forceFull === false && isTypingActive();
    var effectiveDelay = typing ? Math.max(baseDelay, 350) : baseDelay;
    sweepTimer = setTimeout(function () {
      sweepTimer = null;
      if (typing && typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(function () { runPendingSweep(); }, { timeout: 600 });
        return;
      }
      runPendingSweep();
    }, effectiveDelay);
  }

  var PACK_CACHE_KEY = '__jy_i18n_pack_v1';

  function clearPendingMask() {
    try {
      if (document && document.documentElement && document.documentElement.dataset) {
        delete document.documentElement.dataset.i18nPending;
      }
    } catch (e) {
      // ignore
    }
  }

  function applyPackData(data) {
    if (data && data.zh2en && typeof data.zh2en === 'object') {
      zh2en = Object.assign({}, data.zh2en, zh2en);
    }
    if (data && data.en2zh && typeof data.en2zh === 'object') {
      en2zh = Object.assign({}, data.en2zh, en2zh);
    }
    packLoaded = true;
    buildPhraseIndex();
  }

  function loadStaticPack() {
    if (packLoaded || packLoading) return;
    // Fast synchronous hydration from sessionStorage (0ms on subsequent loads/iframes)
    try {
      if (typeof sessionStorage !== 'undefined') {
        var cachedRaw = sessionStorage.getItem(PACK_CACHE_KEY);
        if (cachedRaw) {
          var cached = JSON.parse(cachedRaw);
          if (cached && cached.zh2en) {
            applyPackData(cached);
            if (currentLang === 'en' && document.body) {
              sweepDom();
            }
            clearPendingMask();
            return;
          }
        }
      }
    } catch (e) {
      // ignore storage errors
    }
    packLoading = true;
    fetch(PACK_URL, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        packLoading = false;
        applyPackData(data);
        try {
          if (typeof sessionStorage !== 'undefined' && data && data.zh2en) {
            sessionStorage.setItem(PACK_CACHE_KEY, JSON.stringify(data));
          }
        } catch (e) {
          // ignore quota errors
        }
        if (currentLang === 'en' && document.body) {
          sweepDom();
        }
        clearPendingMask();
      })
      .catch(function () {
        packLoading = false;
        buildPhraseIndex();
        clearPendingMask();
      });
  }

  function setLang(nextLang) {
    var normalized = nextLang === 'en' ? 'en' : 'zh';
    if (normalized === 'en') hasUsedEn = true;
    currentLang = normalized;
    syncHtmlLang(normalized);
    broadcastToIframes(normalized);
    if (document.body) sweepDom();
    clearPendingMask();
  }

  function startObserver() {
    if (observer || !document.body || typeof MutationObserver === 'undefined') return;
    observer = new MutationObserver(function (mutations) {
      if (isSweeping) return;
      // Default Chinese UI does not need continuous DOM sweeps on every keystroke/mutation
      // unless the user has switched to English in this session.
      if (currentLang === 'zh' && !hasUsedEn) return;
      var typing = isTypingActive();
      if (pendingRoots && mutations && mutations.length > 0 && !pendingFullSweep) {
        var addedAny = false;
        for (var i = 0; i < mutations.length; i++) {
          var m = mutations[i];
          if (m.addedNodes && m.addedNodes.length > 0) {
            for (var j = 0; j < m.addedNodes.length; j++) {
              var added = m.addedNodes[j];
              if (added && (added.nodeType === 1 || added.nodeType === 3)) {
                var aEl = added.nodeType === 1 ? added : added.parentElement;
                if (aEl && aEl.tagName !== 'INPUT' && aEl.tagName !== 'TEXTAREA' && !aEl.isContentEditable) {
                  pendingRoots.add(aEl);
                  addedAny = true;
                }
              }
            }
          }
          var target = m.target;
          var el = target && target.nodeType === 1 ? target : (target && target.parentElement);
          if (!el) continue;
          if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) continue;
          if (el === document.body) {
            pendingFullSweep = true;
            addedAny = true;
            break;
          }
          pendingRoots.add(el);
          addedAny = true;
          if (pendingRoots.size > 30) {
            pendingFullSweep = true;
            break;
          }
        }
        if (addedAny) {
          // Translate synchronously inside the MutationObserver microtask (BEFORE browser paint!)
          // so route transitions & newly mounted React trees never flash Chinese.
          if (currentLang === 'en' && !typing && packLoaded) {
            runPendingSweep();
          } else {
            scheduleSweep(typing ? 250 : 16, false);
          }
        }
      } else {
        if (currentLang === 'en' && !typing && packLoaded) {
          runPendingSweep();
        } else {
          scheduleSweep(typing ? 250 : 16, true);
        }
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  window.__jackyunLanguage = function (lang) {
    if (lang === 'en' || lang === 'zh') {
      setLang(lang);
    } else {
      currentLang = getLang();
      scheduleSweep(20);
    }
  };

  window.__jackyunBilingual = {
    getLang: getLang,
    setLang: setLang,
    apply: function (root) {
      currentLang = getLang();
      if (root) sweepDom(root);
      else scheduleSweep(15);
    },
    translate: function (text, lang) {
      return translateText(text, lang === 'en' || lang === 'zh' ? lang : getLang());
    },
    getPack: function () {
      return { zh2en: zh2en, en2zh: en2zh, loaded: packLoaded };
    },
  };

  window.addEventListener('jackyun-language-change', function (e) {
    var next = e && e.detail && e.detail.language;
    if (next === 'en' || next === 'zh') setLang(next);
  });

  window.addEventListener('storage', function (e) {
    if (e && e.key === STORAGE_KEY && (e.newValue === 'en' || e.newValue === 'zh')) {
      setLang(e.newValue);
    }
  });

  window.addEventListener('message', function (e) {
    var msg = e && e.data;
    if (msg && msg.type === 'jackyun-language' && (msg.language === 'en' || msg.language === 'zh')) {
      setLang(msg.language);
    }
  });

  // Start loading the static local pack immediately
  currentLang = getLang();
  if (currentLang === 'en') hasUsedEn = true;
  loadStaticPack();

  function boot() {
    currentLang = getLang();
    if (currentLang === 'en') hasUsedEn = true;
    syncHtmlLang(currentLang);
    startObserver();
    if (currentLang === 'en') {
      sweepDom();
      if (packLoaded) clearPendingMask();
    } else {
      clearPendingMask();
    }
    setTimeout(function () {
      currentLang = getLang();
      if (currentLang === 'en') sweepDom();
      clearPendingMask();
    }, 180);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
