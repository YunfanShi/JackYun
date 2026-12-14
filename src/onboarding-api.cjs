'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { atomicWriteFileSync, ensurePrivateDirSync } = require('./safe-fs.cjs');
const { execFile, spawn } = require('node:child_process');
const { discoverLocalAi } = require('./local-ai-bridge.cjs');

const TERMS_VERSION = 'JYD-TOP-2026-12-ZH';
const installJobs = new Map();
let jobCounter = 0;

function readTermsOfPolicyText(lang = 'zh') {
  const filename = lang === 'en' ? 'TERMS_OF_POLICY.en.txt' : 'TERMS_OF_POLICY.txt';
  const candidates = [
    path.join(__dirname, filename),
    path.join(__dirname, '..', filename),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
    } catch {
      // try next
    }
  }
  return lang === 'en'
    ? 'JackYun Desktop Terms of Service, Privacy & AI Policy (JYD-TOP-2026-12-EN)\n\nTerms file not found.'
    : 'JackYun Desktop 最终用户许可协议、服务条款、隐私保护与人工智能使用政策（JYD-TOP-2026-12-ZH）\n\n未找到本地条款文件。';
}

const RECOMMENDED_MODEL_CATALOG = [
  // === 8 GB 入门配置 ===
  {
    id: 'qwen2.5-3b-instruct',
    lmsId: 'mlx-community/Qwen2.5-3B-Instruct-4bit',
    ollamaId: 'qwen2.5:3b',
    name: 'Qwen2.5 3B Instruct',
    tier: '8gb',
    size: '~1.9 GB',
    minRamGb: 8,
    badge: '8GB 超轻量非思考',
    tag: '极低内存 / 秒级响应',
    speed: '⚡⚡⚡⚡⚡ 极快 (~120 tok/s)',
    intelligence: '★★★☆☆ 基础够用',
    thinkingType: '纯非思考 · 零等待',
    vision: false,
    note: '老款 8GB MacBook Air 也能流畅跑，绝不卡机；对比 4B 体积更小，但复杂英文长句理解略弱。',
  },
  {
    id: 'qwen3.5-4b-mlx',
    lmsId: 'qwen3.5-4b-mlx',
    ollamaId: 'qwen3:4b',
    name: 'Qwen3.5 4B (MLX)',
    tier: '8gb',
    size: '~2.8 GB',
    minRamGb: 8,
    badge: '全配置极速主力 · 推荐',
    tag: 'CUE 批改 / 口诀 / 语音陪练',
    speed: '⚡⚡⚡⚡⚡ 极快 (~95 tok/s)',
    intelligence: '★★★★☆ 小钢炮',
    thinkingType: '支持关思考 · 极速',
    vision: true,
    note: '综合性价比最高：比 3B 聪明一截、比 9B 快近一倍，还带识图能力；关闭思考后 1–2 秒出结果。',
  },
  {
    id: 'gemma-3-4b-it',
    lmsId: 'mlx-community/gemma-3-4b-it-4bit',
    ollamaId: 'gemma3:4b',
    name: 'Gemma 3 4B IT',
    tier: '8gb',
    size: '~2.6 GB',
    minRamGb: 8,
    badge: '8GB 英文优选',
    tag: '英文定义 / 雅思辅助',
    speed: '⚡⚡⚡⚡⚡ 极快 (~90 tok/s)',
    intelligence: '★★★☆☆ 英文突出',
    thinkingType: '纯非思考 · 零等待',
    vision: true,
    note: '对比 Qwen 4B：英文语感更地道、天生不吐思考，但中文理科术语略逊于 Qwen。',
  },

  // === 16 GB 主流配置 ===
  {
    id: 'qwen2.5-7b-instruct',
    lmsId: 'mlx-community/Qwen2.5-7B-Instruct-4bit',
    ollamaId: 'qwen2.5:7b',
    name: 'Qwen2.5 7B Instruct',
    tier: '16gb',
    size: '~4.3 GB',
    minRamGb: 16,
    badge: '16GB 纯非思考 · 极稳',
    tag: '零思考延迟 / JSON 批改',
    speed: '⚡⚡⚡⚡ 快 (~68 tok/s)',
    intelligence: '★★★★☆ 稳健可靠',
    thinkingType: '纯非思考 · 零等待',
    vision: false,
    note: '对比 Qwen3.5 9B：绝不会意外进入思考模式，JSON 批改与得分点勾选最稳、延迟最低。',
  },
  {
    id: 'qwen3.5-9b',
    lmsId: 'qwen3.5-9b',
    ollamaId: 'qwen3:8b',
    name: 'Qwen3.5 9B (MLX)',
    tier: '16gb',
    size: '~5.8 GB',
    minRamGb: 16,
    badge: '16GB 均衡全能',
    tag: '深度答疑 / 高精判分',
    speed: '⚡⚡⚡⚡ 快 (~55 tok/s)',
    intelligence: '★★★★☆ 中英全能',
    thinkingType: '支持关思考 · 可快可深',
    vision: false,
    note: '对比 4B：参数翻倍，中英文专业术语与数理逻辑显著更强；需要深度讲解时也能开启思考。',
  },
  {
    id: 'gemma-4-e4b',
    lmsId: 'google/gemma-4-e4b',
    ollamaId: 'gemma3:4b',
    name: 'Gemma 4 E4B',
    tier: '16gb',
    size: '~6.4 GB',
    minRamGb: 16,
    badge: '16GB 英文 & 视觉强项',
    tag: '英文 CS / 物理 / 识图',
    speed: '⚡⚡⚡⚡ 快 (~60 tok/s)',
    intelligence: '★★★★☆ 英文/多模态强',
    thinkingType: '支持关思考 · 利落',
    vision: true,
    note: '对比 Qwen 9B：英文 CS/物理/生物定义辨析和图表识图更顺手，适合全英文课程体系。',
  },
  {
    id: 'deepseek-r1-qwen3-8b',
    lmsId: 'deepseek/deepseek-r1-0528-qwen3-8b',
    ollamaId: 'deepseek-r1:8b',
    name: 'DeepSeek-R1 Qwen3 8B',
    tier: '16gb',
    size: '~4.3 GB',
    minRamGb: 16,
    badge: '16GB 数理深度思考',
    tag: '难题推导 / 数学证明',
    speed: '⚡⚡ 较慢 (需先深度思考)',
    intelligence: '★★★★★ 强数理推理',
    thinkingType: '强制慢思考 · 专攻难题',
    vision: false,
    note: '对比非思考模型：每次回答前会花 8–20 秒详细推演，数学/力学大题准确率远超普通小模型，但不适合快问。',
  },

  // === 24 GB 进阶配置 ===
  {
    id: 'gemma-3-12b-it',
    lmsId: 'mlx-community/gemma-3-12b-it-4bit',
    ollamaId: 'gemma3:12b',
    name: 'Gemma 3 12B IT',
    tier: '24gb',
    size: '~7.2 GB',
    minRamGb: 24,
    badge: '24GB 进阶非思考',
    tag: '高质量长文 / 英文写作',
    speed: '⚡⚡⚡ 中快 (~42 tok/s)',
    intelligence: '★★★★★ 英文写作顶尖',
    thinkingType: '纯非思考 · 零等待',
    vision: true,
    note: '对比 7B/9B：英文学术写作润色、IELTS 作文精批与长文语义理解跃升一个档次，且零思考等待。',
  },
  {
    id: 'qwen2.5-14b-instruct',
    lmsId: 'mlx-community/Qwen2.5-14B-Instruct-4bit',
    ollamaId: 'qwen2.5:14b',
    name: 'Qwen2.5 14B Instruct',
    tier: '24gb',
    size: '~8.5 GB',
    minRamGb: 24,
    badge: '24GB 理科全能非思考',
    tag: '复杂解题 / 中英全面',
    speed: '⚡⚡⚡ 中快 (~36 tok/s)',
    intelligence: '★★★★★ 理科全面',
    thinkingType: '纯非思考 · 零等待',
    vision: false,
    note: '对比 Gemma 12B：中文与数理化生、代码能力更强，24GB Mac 跑非思考大模型的全能首选。',
  },

  // === 32 GB+ 旗舰工作站 ===
  {
    id: 'qwen3-30b-a3b',
    lmsId: 'mlx-community/Qwen3-30B-A3B-4bit',
    ollamaId: 'qwen3:30b-a3b',
    name: 'Qwen3 30B-A3B (MoE)',
    tier: '32gb',
    size: '~16.8 GB',
    minRamGb: 32,
    badge: '32GB+ 旗舰 MoE 极速',
    tag: '30B 知识量 / 3B 激活速度',
    speed: '⚡⚡⚡⚡⚡ 极快 (~85 tok/s)',
    intelligence: '★★★★★ 博学高智',
    thinkingType: '支持关思考 · MoE 飞快',
    vision: false,
    note: '与稠密 32B 的核心区别：总知识量达 30B，但每次仅激活 3B 参数，速度堪比 4B 小模型！',
  },
  {
    id: 'qwen2.5-32b-instruct',
    lmsId: 'mlx-community/Qwen2.5-32B-Instruct-4bit',
    ollamaId: 'qwen2.5:32b',
    name: 'Qwen2.5 32B Instruct',
    tier: '32gb',
    size: '~18.5 GB',
    minRamGb: 32,
    badge: '32GB+ 本地满血非思考',
    tag: '竞赛级辅导 / 深度分析',
    speed: '⚡⚡ 中速 (~20 tok/s)',
    intelligence: '★★★★★ 本地天花板',
    thinkingType: '纯非思考 · 深度稳定',
    vision: false,
    note: '对比 MoE 30B：稠密 32B 全参数参与推理，严谨度与长上下文稳定性最强，但吐字速度较慢。',
  },
];

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('请求体过大'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        resolve({});
      }
    });
    request.on('error', reject);
  });
}

function getStateFilePath() {
  const dataDir =
    process.env.JACKYUN_DESKTOP_DATA_DIR ||
    path.join(os.homedir(), 'Library', 'Application Support', 'top.jackyun.desktop');
  return path.join(dataDir, 'onboarding-state.json');
}

function readOnboardingState() {
  const filePath = getStateFilePath();
  try {
    if (!fs.existsSync(filePath)) {
      return {
        completed: false,
        termsAccepted: false,
        termsVersion: '',
        acceptedAt: null,
        completedAt: null,
      };
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      completed: Boolean(parsed.completed),
      termsAccepted: Boolean(parsed.termsAccepted),
      termsVersion: String(parsed.termsVersion || ''),
      acceptedAt: parsed.acceptedAt || null,
      completedAt: parsed.completedAt || null,
    };
  } catch {
    return {
      completed: false,
      termsAccepted: false,
      termsVersion: '',
      acceptedAt: null,
      completedAt: null,
    };
  }
}

function writeOnboardingState(patch) {
  const filePath = getStateFilePath();
  const next = { ...readOnboardingState(), ...patch };
  ensurePrivateDirSync(path.dirname(filePath));
  atomicWriteFileSync(filePath, JSON.stringify(next, null, 2), { encoding: 'utf8' });
  return next;
}

function findExecutable(candidates) {
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function whichAsync(name) {
  return new Promise((resolve) => {
    execFile('which', [name], { timeout: 1500 }, (err, stdout) => {
      if (err || !stdout.trim()) resolve(null);
      else resolve(stdout.trim());
    });
  });
}

function getCommandVersion(binPath, args = ['--version']) {
  return new Promise((resolve) => {
    if (!binPath) return resolve(null);
    execFile(binPath, args, { timeout: 2500 }, (err, stdout, stderr) => {
      if (err) return resolve(null);
      resolve(String(stdout || stderr || '').trim().split('\n')[0] || null);
    });
  });
}

async function detectEnvironment() {
  const home = os.homedir();
  const brewBin =
    findExecutable(['/opt/homebrew/bin/brew', '/usr/local/bin/brew']) ||
    (await whichAsync('brew'));
  const pythonBin =
    findExecutable(['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3']) ||
    (await whichAsync('python3'));
  const ollamaBin =
    findExecutable(['/opt/homebrew/bin/ollama', '/usr/local/bin/ollama']) ||
    (await whichAsync('ollama'));
  const lmsCli = findExecutable([path.join(home, '.lmstudio', 'bin', 'lms')]);
  const lmStudioApp = findExecutable([
    '/Applications/LM Studio.app',
    path.join(home, 'Applications', 'LM Studio.app'),
  ]);

  const [pythonVersion, ollamaVersion, aiDiscovery] = await Promise.all([
    getCommandVersion(pythonBin, ['--version']),
    getCommandVersion(ollamaBin, ['--version']),
    discoverLocalAi().catch(() => ({ servers: [] })),
  ]);

  const servers = Array.isArray(aiDiscovery?.servers) ? aiDiscovery.servers : [];
  const lmServer = servers.find((s) => s.port === 1234);
  const ollamaServer = servers.find((s) => s.port === 11434);
  const loadedModels = servers
    .filter((s) => s.online)
    .flatMap((s) => (Array.isArray(s.models) ? s.models : []))
    .filter((m) => m && m.kind !== 'embedding' && m.loaded !== false)
    .map((m) => (typeof m === 'string' ? m : String(m.id || m.name || '').trim()))
    .filter(Boolean);

  const memoryGb = Math.round(os.totalmem() / (1024 ** 3));
  const isAppleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
  const recommendedModel = isAppleSilicon
    ? memoryGb >= 16
      ? 'qwen3.5-4b-mlx'
      : 'qwen3.5-4b-mlx'
    : 'qwen2.5:7b';

  return {
    hardware: {
      platform: process.platform,
      arch: process.arch,
      memoryGb,
      isAppleSilicon,
      recommendedModel,
    },
    core: {
      ready: true,
      nodeVersion: process.version,
      sqliteReady: true,
      builtinWhisperReady: true,
    },
    brew: {
      installed: Boolean(brewBin),
      path: brewBin,
    },
    lmStudio: {
      installed: Boolean(lmStudioApp || lmsCli),
      appPath: lmStudioApp,
      cliPath: lmsCli,
      running: Boolean(lmServer?.online),
      modelCount: Array.isArray(lmServer?.models) ? lmServer.models.length : 0,
    },
    ollama: {
      installed: Boolean(ollamaBin),
      path: ollamaBin,
      version: ollamaVersion,
      running: Boolean(ollamaServer?.online),
      modelCount: Array.isArray(ollamaServer?.models) ? ollamaServer.models.length : 0,
    },
    python3: {
      installed: Boolean(pythonBin),
      path: pythonBin,
      version: pythonVersion,
    },
    aiReady: loadedModels.length > 0 || Boolean(lmServer?.online) || Boolean(ollamaServer?.online),
    loadedModels,
    recommendedModels: RECOMMENDED_MODEL_CATALOG,
  };
}

function startInstallJob(target, envInfo, modelCatalogId = '') {
  const id = `job-${Date.now()}-${++jobCounter}`;
  const job = {
    id,
    target,
    status: 'running', // running | done | error
    log: '',
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
  installJobs.set(id, job);

  const appendLog = (chunk) => {
    job.log = (job.log + String(chunk)).slice(-12_000);
  };

  let cmd = '';
  let args = [];
  let detached = false;

  if (target === 'lm-studio') {
    if (envInfo.brew.installed) {
      cmd = envInfo.brew.path;
      args = ['install', '--cask', 'lm-studio'];
    } else {
      cmd = 'open';
      args = ['https://lmstudio.ai'];
      appendLog('本机未检测到 Homebrew，已为你打开 LM Studio 官网下载页。\n');
    }
  } else if (target === 'ollama') {
    if (envInfo.brew.installed) {
      cmd = envInfo.brew.path;
      args = ['install', 'ollama'];
    } else {
      cmd = 'open';
      args = ['https://ollama.com/download'];
      appendLog('本机未检测到 Homebrew，已为你打开 Ollama 官网下载页。\n');
    }
  } else if (target === 'python3') {
    if (envInfo.brew.installed) {
      cmd = envInfo.brew.path;
      args = ['install', 'python3'];
    } else {
      cmd = 'open';
      args = ['https://www.python.org/downloads/'];
      appendLog('本机未检测到 Homebrew，已为你打开 Python 官网下载页。\n');
    }
  } else if (target === 'start-lm-studio') {
    if (envInfo.lmStudio.cliPath) {
      cmd = envInfo.lmStudio.cliPath;
      args = ['server', 'start', '--port', '1234'];
    } else if (envInfo.lmStudio.appPath) {
      cmd = 'open';
      args = ['-a', 'LM Studio'];
    } else {
      job.status = 'error';
      job.log = '未检测到 LM Studio，请先安装。';
      job.finishedAt = new Date().toISOString();
      return job;
    }
  } else if (target === 'start-ollama') {
    if (envInfo.ollama.path) {
      cmd = envInfo.ollama.path;
      args = ['serve'];
      detached = true;
    } else {
      job.status = 'error';
      job.log = '未检测到 Ollama，请先安装。';
      job.finishedAt = new Date().toISOString();
      return job;
    }
  } else if (target === 'pull-model') {
    const entry =
      RECOMMENDED_MODEL_CATALOG.find((m) => m.id === modelCatalogId) ||
      RECOMMENDED_MODEL_CATALOG[0];
    if (envInfo.lmStudio.cliPath) {
      cmd = envInfo.lmStudio.cliPath;
      args = ['get', entry.lmsId, '--yes'];
    } else if (envInfo.ollama.path) {
      cmd = envInfo.ollama.path;
      args = ['pull', entry.ollamaId];
    } else {
      job.status = 'error';
      job.log = '请先安装 LM Studio 或 Ollama 后再拉取推荐模型。';
      job.finishedAt = new Date().toISOString();
      return job;
    }
  } else {
    job.status = 'error';
    job.log = `不支持的安装目标：${target}`;
    job.finishedAt = new Date().toISOString();
    return job;
  }

  appendLog(`$ ${cmd} ${args.join(' ')}\n`);

  try {
    const child = spawn(cmd, args, {
      detached,
      stdio: detached ? 'ignore' : ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: '1' },
    });

    if (detached) {
      child.unref();
      appendLog('后台服务已启动。\n');
      job.status = 'done';
      job.finishedAt = new Date().toISOString();
      return job;
    }

    child.stdout?.on('data', appendLog);
    child.stderr?.on('data', appendLog);
    child.on('error', (err) => {
      appendLog(`\n执行失败：${err.message}\n`);
      job.status = 'error';
      job.finishedAt = new Date().toISOString();
    });
    child.on('close', (code) => {
      job.status = code === 0 ? 'done' : 'error';
      job.finishedAt = new Date().toISOString();
      appendLog(code === 0 ? '\n✓ 执行完成。\n' : `\n退出码：${code}\n`);
    });
  } catch (err) {
    appendLog(`\n启动失败：${err instanceof Error ? err.message : String(err)}\n`);
    job.status = 'error';
    job.finishedAt = new Date().toISOString();
  }

  return job;
}

function handleOnboardingApi(request, response, url) {
  if (url.pathname === '/__desktop/v1/onboarding/terms' && request.method === 'GET') {
    const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'zh';
    sendJson(response, 200, {
      ok: true,
      lang,
      termsVersion: lang === 'en' ? 'JYD-TOP-2026-12-EN' : TERMS_VERSION,
      text: readTermsOfPolicyText(lang),
    });
    return true;
  }

  if (url.pathname === '/__desktop/v1/onboarding/status' && request.method === 'GET') {
    void (async () => {
      try {
        const state = readOnboardingState();
        const env = await detectEnvironment();
        const needsOnboarding = !state.completed || !state.termsAccepted;
        sendJson(response, 200, { ok: true, state, env, needsOnboarding, termsVersion: TERMS_VERSION });
      } catch (err) {
        sendJson(response, 500, { ok: false, error: err instanceof Error ? err.message : '环境检测失败' });
      }
    })();
    return true;
  }

  if (url.pathname === '/__desktop/v1/onboarding/accept-terms' && request.method === 'POST') {
    void (async () => {
      try {
        // Always drain request stream so keep-alive sockets never reset in WKWebView!
        const body = await readJsonBody(request);
        const next = writeOnboardingState({
          termsAccepted: true,
          termsVersion: TERMS_VERSION,
          preferredLang: body.lang === 'en' ? 'en' : 'zh',
          acceptedAt: new Date().toISOString(),
        });
        sendJson(response, 200, { ok: true, state: next });
      } catch (err) {
        sendJson(response, 500, { ok: false, error: err instanceof Error ? err.message : '保存协议状态失败' });
      }
    })();
    return true;
  }

  if (url.pathname === '/__desktop/v1/onboarding/complete' && request.method === 'POST') {
    void (async () => {
      try {
        await readJsonBody(request);
        const current = readOnboardingState();
        if (!current.termsAccepted) {
          sendJson(response, 400, { ok: false, error: '请先阅读并同意服务条款与隐私政策。' });
          return;
        }
        const next = writeOnboardingState({
          completed: true,
          completedAt: new Date().toISOString(),
        });
        sendJson(response, 200, { ok: true, state: next });
      } catch (err) {
        sendJson(response, 500, { ok: false, error: err instanceof Error ? err.message : '保存引导状态失败' });
      }
    })();
    return true;
  }

  if (url.pathname === '/__desktop/v1/onboarding/reset' && request.method === 'POST') {
    void (async () => {
      try {
        await readJsonBody(request);
        const next = writeOnboardingState({ completed: false });
        sendJson(response, 200, { ok: true, state: next });
      } catch (err) {
        sendJson(response, 500, { ok: false, error: err instanceof Error ? err.message : '重置失败' });
      }
    })();
    return true;
  }

  if (url.pathname === '/__desktop/v1/onboarding/install' && request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const target = typeof body.target === 'string' ? body.target.trim() : '';
        const modelId = typeof body.modelId === 'string' ? body.modelId.trim() : '';
        const envInfo = await detectEnvironment();
        const job = startInstallJob(target, envInfo, modelId);
        sendJson(response, 200, { ok: true, job });
      } catch (err) {
        sendJson(response, 500, { ok: false, error: err instanceof Error ? err.message : '安装任务启动失败' });
      }
    })();
    return true;
  }

  if (url.pathname === '/__desktop/v1/onboarding/install-status' && request.method === 'GET') {
    const jobId = url.searchParams.get('jobId') || '';
    const job = installJobs.get(jobId);
    if (!job) {
      sendJson(response, 404, { ok: false, error: '未找到安装任务' });
      return true;
    }
    sendJson(response, 200, { ok: true, job });
    return true;
  }

  return false;
}

module.exports = {
  TERMS_VERSION,
  detectEnvironment,
  handleOnboardingApi,
};
