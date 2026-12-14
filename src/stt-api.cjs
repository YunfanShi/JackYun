'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { execFile } = require('node:child_process');

const MAX_AUDIO_BYTES = 24 * 1024 * 1024; // 24 MB

const LOCAL_STT_SERVERS = [
  { id: 'mlx-audio', name: 'MLX Audio / Speaches (:8000)', port: 8000, url: 'http://127.0.0.1:8000/v1/audio/transcriptions', healthPath: '/v1/models', defaultModel: 'Systran/faster-whisper-small' },
  { id: 'whisper-cpp', name: 'whisper.cpp Server (:8081)', port: 8081, url: 'http://127.0.0.1:8081/inference', healthPath: '/', defaultModel: 'whisper-1' },
  { id: 'faster-whisper', name: 'Faster-Whisper ASR (:9000)', port: 9000, url: 'http://127.0.0.1:9000/v1/audio/transcriptions', healthPath: '/v1/models', defaultModel: 'whisper-1' },
];

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

function readJsonBody(request, maxBytes = MAX_AUDIO_BYTES + 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('音频体积过大（上限 24MB）'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    request.on('error', reject);
  });
}

function probeHttpPort(port, healthPath = '/', timeoutMs = 600) {
  return new Promise((resolve) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: healthPath, method: 'GET', timeout: timeoutMs },
      (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 500);
      },
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

function checkBinary(name) {
  return new Promise((resolve) => {
    execFile('which', [name], { timeout: 1200 }, (err, stdout) => {
      if (err || !stdout.trim()) resolve(null);
      else resolve(stdout.trim());
    });
  });
}

async function discoverSttEngines() {
  const [serverChecks, mlxWhisperBin, whisperCliBin, whisperBin] = await Promise.all([
    Promise.all(
      LOCAL_STT_SERVERS.map(async (srv) => ({
        ...srv,
        online: await probeHttpPort(srv.port, srv.healthPath),
      })),
    ),
    checkBinary('mlx_whisper'),
    checkBinary('whisper-cli'),
    checkBinary('whisper'),
  ]);

  return {
    servers: serverChecks,
    cli: {
      mlxWhisper: mlxWhisperBin,
      whisperCli: whisperCliBin,
      whisper: whisperBin,
    },
    recommendedCommands: [
      {
        title: 'Apple Silicon 推荐：mlx-whisper 本地服务（中英混说极准）',
        install: 'pip install mlx-whisper fastapi uvicorn python-multipart',
        note: '也可用 brew install whisper-cpp 启动 whisper-server --port 8081，或直接填写 SiliconFlow SenseVoiceSmall / Groq Whisper API。',
      },
    ],
  };
}

function extensionFromMime(mimeType = '') {
  const m = String(mimeType).toLowerCase();
  if (m.includes('wav')) return 'wav';
  if (m.includes('mp4') || m.includes('m4a')) return 'm4a';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  return 'webm';
}

async function transcribeViaHttpEndpoint({ buffer, mimeType, endpointUrl, apiKey, model, language }) {
  const ext = extensionFromMime(mimeType);
  const form = new FormData();
  const blob = new Blob([buffer], { type: mimeType || 'audio/webm' });
  form.append('file', blob, `cue-voice.${ext}`);
  if (model) form.append('model', model);
  if (language && language !== 'auto') form.append('language', language);
  form.append('response_format', 'json');

  const headers = {};
  if (apiKey && String(apiKey).trim()) {
    headers.Authorization = `Bearer ${String(apiKey).trim()}`;
  }

  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(45_000),
  });
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`STT 服务返回 HTTP ${res.status}：${raw.slice(0, 240)}`);
  }
  try {
    const parsed = JSON.parse(raw);
    return String(parsed.text || parsed.transcript || '').trim();
  } catch {
    return raw.trim();
  }
}

function runMlxWhisperCli(binPath, filePath, language) {
  return new Promise((resolve, reject) => {
    const outDir = path.dirname(filePath);
    const args = [
      filePath,
      '--model',
      'mlx-community/whisper-large-v3-turbo',
      '--condition-on-previous-text',
      'False',
      '--temperature',
      '0',
      '--output-format',
      'txt',
      '--output-dir',
      outDir,
    ];
    if (language && language !== 'auto') {
      args.push('--language', language);
    }
    execFile(binPath, args, { timeout: 60_000 }, (err) => {
      if (err) {
        reject(new Error(`mlx_whisper 执行失败：${err.message}`));
        return;
      }
      const txtPath = filePath.replace(/\.[^.]+$/, '.txt');
      try {
        const text = fs.readFileSync(txtPath, 'utf8').trim();
        fs.rmSync(txtPath, { force: true });
        resolve(text);
      } catch (readErr) {
        reject(new Error(`无法读取转录结果：${readErr.message}`));
      }
    });
  });
}

const ORT_VERSION = '1.31.0-dev.20260914-8d85527a0';
const MAX_CACHE_FILE_BYTES = 1536 * 1024 * 1024; // 1.5GB max single model file (supports large-v3-turbo / medium)

function getWhisperCacheDir() {
  const base = process.env.JACKYUN_DESKTOP_DATA_DIR || path.join(os.tmpdir(), 'jackyun-whisper-cache');
  const dir = path.join(base, 'whisper-cache');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function guessAssetMime(filePath) {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.wasm')) return 'application/wasm';
  if (lower.endsWith('.mjs') || lower.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.txt')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

function safeCachePath(rootDir, relPath) {
  const cleaned = String(relPath || '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..' && !seg.includes('\\') && !seg.includes('\0'));
  if (cleaned.length === 0) return null;
  const full = path.resolve(rootDir, ...cleaned);
  if (!full.startsWith(path.resolve(rootDir) + path.sep)) return null;
  return full;
}

async function fetchWithFallbackUrls(urls, method = 'GET') {
  let lastErr = null;
  for (const targetUrl of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120_000);
    try {
      const res = await fetch(targetUrl, {
        method,
        redirect: 'follow',
        headers: {
          'User-Agent': 'JackYunDesktop/0.3 (WhisperProxy)',
          Accept: '*/*',
          'Accept-Encoding': 'identity',
        },
        signal: controller.signal,
      });
      if (res.ok) {
        return { res, timer, url: targetUrl };
      }
      clearTimeout(timer);
      if (res.status === 404) {
        lastErr = new Error(`HTTP 404 (${targetUrl})`);
        continue;
      }
      lastErr = new Error(`HTTP ${res.status} (${targetUrl})`);
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
    }
  }
  throw lastErr || new Error('所有镜像源均不可用');
}

async function serveCachedRemoteAsset(request, response, { cacheRoot, relPath, upstreamUrls, localCandidates = [] }) {
  const cacheFile = safeCachePath(cacheRoot, relPath);
  if (!cacheFile) {
    sendJson(response, 400, { ok: false, error: '无效的资源路径' });
    return;
  }

  const mime = guessAssetMime(cacheFile);
  const commonHeaders = {
    'Content-Type': mime,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff',
  };

  // 1. Check bundled/local candidates or disk cache first
  const hitPath = [...localCandidates, cacheFile].find((p) => {
    try {
      return p && fs.existsSync(p) && fs.statSync(p).isFile() && fs.statSync(p).size > 0;
    } catch {
      return false;
    }
  });
  if (hitPath) {
    const st = fs.statSync(hitPath);
    response.writeHead(200, { ...commonHeaders, 'Content-Length': String(st.size) });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    fs.createReadStream(hitPath).pipe(response);
    return;
  }

  // 2. Fetch from upstream mirrors via Node (bypasses WKWebView CORS/TLS issues) & cache to disk
  try {
    const { res, timer } = await fetchWithFallbackUrls(upstreamUrls, request.method === 'HEAD' ? 'HEAD' : 'GET');
    try {
      const contentLength = res.headers.get('content-length');
      if (contentLength && Number(contentLength) > MAX_CACHE_FILE_BYTES) {
        sendJson(response, 413, { ok: false, error: '远程模型文件过大' });
        return;
      }
      if (request.method === 'HEAD') {
        response.writeHead(200, {
          ...commonHeaders,
          ...(contentLength ? { 'Content-Length': contentLength } : {}),
        });
        response.end();
        return;
      }

      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      const tmpFile = `${cacheFile}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
      const output = fs.createWriteStream(tmpFile);
      try {
        response.writeHead(200, { ...commonHeaders, ...(contentLength ? { 'Content-Length': contentLength } : {}) });
        let bytes = 0;
        for await (const chunk of res.body) {
          bytes += chunk.length;
          if (bytes > MAX_CACHE_FILE_BYTES) throw new Error('远程模型文件过大');
          if (!output.write(chunk)) await once(output, 'drain');
          if (!response.write(chunk)) await once(response, 'drain');
        }
        output.end();
        await once(output, 'finish');
        if (contentLength && bytes !== Number(contentLength)) throw new Error('模型文件下载不完整');
        fs.renameSync(tmpFile, cacheFile);
        response.end();
      } catch (err) {
        output.destroy();
        fs.rmSync(tmpFile, { force: true });
        throw err;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    if (response.headersSent) { response.destroy(err); return; }
    sendJson(response, 502, {
      ok: false,
      error: `模型资源下载失败：${err instanceof Error ? err.message : String(err)}`,
    });
  }
}

function handleSttApi(request, response, url) {
  // Local HuggingFace model proxy with disk cache (fixes WKWebView CORS / Load failed)
  if (url.pathname.startsWith('/__desktop/v1/stt/hf/') && (request.method === 'GET' || request.method === 'HEAD')) {
    const relPath = decodeURIComponent(url.pathname.slice('/__desktop/v1/stt/hf/'.length)).replace(/^\/+/, '');
    const preferMirror = url.searchParams.get('mirror') !== '0';
    const mirrors = preferMirror
      ? [`https://hf-mirror.com/${relPath}`, `https://huggingface.co/${relPath}`]
      : [`https://huggingface.co/${relPath}`, `https://hf-mirror.com/${relPath}`];
    void serveCachedRemoteAsset(request, response, {
      cacheRoot: path.join(getWhisperCacheDir(), 'hf'),
      relPath,
      upstreamUrls: mirrors,
    });
    return true;
  }

  // Local ONNX Runtime Web WASM proxy with disk cache (fixes WKWebView jsdelivr Load failed)
  if (url.pathname.startsWith('/__desktop/v1/stt/ort/') && (request.method === 'GET' || request.method === 'HEAD')) {
    const filename = path.basename(decodeURIComponent(url.pathname.slice('/__desktop/v1/stt/ort/'.length)));
    if (!filename || !/^ort-wasm[a-z0-9._-]*\.(wasm|mjs|js)$/i.test(filename)) {
      sendJson(response, 400, { ok: false, error: '无效的 ONNX WASM 文件名' });
      return true;
    }
    const localCandidates = [
      path.join(__dirname, '..', 'website', 'jackyun-portal', 'node_modules', 'onnxruntime-web', 'dist', filename),
      path.join(process.cwd(), 'node_modules', 'onnxruntime-web', 'dist', filename),
    ];
    void serveCachedRemoteAsset(request, response, {
      cacheRoot: path.join(getWhisperCacheDir(), 'ort'),
      relPath: filename,
      upstreamUrls: [
        `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/${filename}`,
        `https://unpkg.com/onnxruntime-web@${ORT_VERSION}/dist/${filename}`,
      ],
      localCandidates,
    });
    return true;
  }

  if (url.pathname === '/__desktop/v1/stt/status' && request.method === 'GET') {
    void (async () => {
      try {
        const status = await discoverSttEngines();
        sendJson(response, 200, { ok: true, ...status });
      } catch (err) {
        sendJson(response, 500, { ok: false, error: err instanceof Error ? err.message : 'STT 探测失败' });
      }
    })();
    return true;
  }

  if (url.pathname === '/__desktop/v1/stt/transcribe' && request.method === 'POST') {
    void (async () => {
      try {
        const body = await readJsonBody(request);
        const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
        if (!audioBase64) {
          sendJson(response, 400, { ok: false, error: '缺少音频数据 audioBase64' });
          return;
        }
        const buffer = Buffer.from(audioBase64, 'base64');
        if (!buffer.length || buffer.length > MAX_AUDIO_BYTES) {
          sendJson(response, 400, { ok: false, error: '音频数据为空或超出 24MB 上限' });
          return;
        }

        const mimeType = typeof body.mimeType === 'string' ? body.mimeType : 'audio/webm';
        const language = typeof body.language === 'string' ? body.language : 'auto';
        const customEndpoint = typeof body.endpointUrl === 'string' ? body.endpointUrl.trim() : '';
        const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
        const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'FunAudioLLM/SenseVoiceSmall';

        if (customEndpoint) {
          const text = await transcribeViaHttpEndpoint({
            buffer,
            mimeType,
            endpointUrl: customEndpoint,
            apiKey,
            model,
            language,
          });
          sendJson(response, 200, { ok: true, text, engine: customEndpoint });
          return;
        }

        const status = await discoverSttEngines();
        const onlineServer = status.servers.find((s) => s.online);
        if (onlineServer) {
          const text = await transcribeViaHttpEndpoint({
            buffer,
            mimeType,
            endpointUrl: onlineServer.url,
            apiKey: '',
            model: onlineServer.defaultModel,
            language,
          });
          sendJson(response, 200, { ok: true, text, engine: onlineServer.name });
          return;
        }

        if (status.cli.mlxWhisper) {
          const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jackyun-stt-'));
          const ext = extensionFromMime(mimeType);
          const audioPath = path.join(tmpDir, `input.${ext}`);
          try {
            fs.writeFileSync(audioPath, buffer);
            const text = await runMlxWhisperCli(status.cli.mlxWhisper, audioPath, language);
            sendJson(response, 200, { ok: true, text, engine: 'mlx_whisper' });
          } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
          }
          return;
        }

        sendJson(response, 503, {
          ok: false,
          error: '未检测到本地 Whisper 服务或 CLI。你可以直接使用「浏览器实时语音」，或在设置中填入本地 Whisper / SiliconFlow SenseVoice / Groq Whisper 地址。',
          status,
        });
      } catch (err) {
        sendJson(response, 500, { ok: false, error: err instanceof Error ? err.message : '语音识别失败' });
      }
    })();
    return true;
  }

  return false;
}

module.exports = {
  discoverSttEngines,
  handleSttApi,
};
