(function () {
  'use strict';
  if (globalThis.__jackyunCompanionContentLoaded) return;
  globalThis.__jackyunCompanionContentLoaded = true;
  const host = location.hostname.toLowerCase().replace(/^www\./, '');
  const isDesktopPortal = host === '127.0.0.1' || host === 'localhost';
  const aiHosts = new Set(['chatgpt.com', 'claude.ai', 'gemini.google.com', 'chat.deepseek.com', 'chat.qwen.ai', 'perplexity.ai', 'notebooklm.google.com']);
  const isAiPage = [...aiHosts].some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  const rules = [
    ['AI 助手', ['chatgpt.com', 'claude.ai', 'gemini.google.com', 'chat.deepseek.com', 'chat.qwen.ai', 'perplexity.ai', 'notebooklm.google.com']],
    ['考试资料', ['bestexamhelp.com', 'znotes.org', 'papacambridge.com', 'revisiontown.com', 'savemyexams.com', 'physicsandmathstutor.com', 'cambridgeinternational.org', 'pearson.com', 'ielts.org', 'chinaielts.org']],
    ['编程学习', ['luogu.com.cn', 'w3schools.com', 'freecodecamp.org', 'ocw.mit.edu', 'github.com']],
    ['课程平台', ['khanacademy.org', 'edx.org', 'coursera.org', 'youtube.com']],
    ['语言学习', ['bbc.co.uk', 'dictionary.cambridge.org', 'youglish.com', 'ankiweb.net']],
    ['数理工具', ['wolframalpha.com', 'geogebra.org', 'phet.colorado.edu']],
    ['研究阅读', ['scholar.google.com', 'arxiv.org', 'wikipedia.org', 'archive.org']],
    ['JackYun Desktop', ['127.0.0.1', 'localhost']],
  ];
  const category = rules.find(([, hosts]) => hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`)))?.[0];
  if (!category) return;
  let visitSent = false;
  function active() { return !document.hidden && document.hasFocus(); }
  function send(seconds, visits = 0) {
    try {
      chrome.runtime.sendMessage({ type: 'ACTIVITY', payload: { hostname: host, category, seconds, visits } })?.catch?.(() => {});
    } catch { /* A bridge update must not fail because activity tracking is temporarily unavailable. */ }
  }
  window.addEventListener('focus', () => {
    if (!visitSent) { send(0, 1); visitSent = true; }
  });
  if (document.hasFocus()) { send(0, 1); visitSent = true; }
  window.setInterval(() => { if (active()) send(15, 0); }, 15000);

  let automationOverlay = null;
  function removeAutomationOverlay() {
    if (!automationOverlay) return;
    clearInterval(automationOverlay.timer);
    clearTimeout(automationOverlay.hideTimer);
    automationOverlay.host.remove();
    automationOverlay = null;
  }

  function ensureAutomationOverlay() {
    if (automationOverlay) return automationOverlay;
    const overlayHost = document.createElement('div');
    overlayHost.id = 'jackyun-ai-automation-overlay';
    overlayHost.setAttribute('aria-live', 'polite');
    const shadow = overlayHost.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        .screen { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center; overflow: hidden; color: #f7fbff; background: radial-gradient(circle at 50% 15%, rgba(38, 130, 255, .2), transparent 34%), linear-gradient(145deg, #050a12 0%, #081528 52%, #06101d 100%); font-family: Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
        .screen::before { content: ''; position: absolute; inset: 0; opacity: .18; background-image: linear-gradient(rgba(116, 181, 255, .08) 1px, transparent 1px), linear-gradient(90deg, rgba(116, 181, 255, .08) 1px, transparent 1px); background-size: 52px 52px; mask-image: linear-gradient(to bottom, black, transparent 78%); }
        .glow { position: absolute; width: 34rem; height: 34rem; border-radius: 999px; background: #1976ff; filter: blur(150px); opacity: .12; animation: breathe 4s ease-in-out infinite; }
        .panel { position: relative; width: min(680px, calc(100vw - 48px)); box-sizing: border-box; padding: 38px; border: 1px solid rgba(147, 197, 253, .2); border-radius: 28px; background: rgba(7, 16, 30, .84); box-shadow: 0 30px 100px rgba(0, 0, 0, .48), inset 0 1px rgba(255, 255, 255, .06); backdrop-filter: blur(28px); }
        .brand { display: flex; align-items: center; justify-content: space-between; gap: 24px; }
        .mark { display: flex; align-items: center; gap: 12px; color: #b9dcff; font-size: 13px; font-weight: 720; letter-spacing: .16em; text-transform: uppercase; }
        .orb { width: 12px; height: 12px; border-radius: 50%; background: #5ab4ff; box-shadow: 0 0 0 7px rgba(90, 180, 255, .1), 0 0 24px #329bff; animation: pulse 1.8s ease-in-out infinite; }
        .elapsed { color: #8fa8c4; font: 650 13px/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .06em; }
        h1 { margin: 42px 0 10px; color: #fff; font-size: clamp(30px, 5vw, 46px); line-height: 1.05; letter-spacing: -.045em; }
        .status { min-height: 25px; margin: 0; color: #9fc5e8; font-size: 16px; line-height: 1.55; }
        .track { position: relative; height: 2px; margin: 36px 0 28px; overflow: hidden; border-radius: 99px; background: rgba(159, 197, 232, .14); }
        .bar { height: 100%; width: var(--progress, 8%); border-radius: inherit; background: linear-gradient(90deg, #2c8cff, #7bc8ff); box-shadow: 0 0 16px #2c8cff; transition: width .45s cubic-bezier(.2,.8,.2,1); }
        .steps { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
        .step { display: grid; gap: 9px; color: #52677f; font-size: 11px; font-weight: 680; letter-spacing: .04em; }
        .step i { display: block; width: 7px; height: 7px; border-radius: 50%; background: #26374b; box-shadow: 0 0 0 5px rgba(38,55,75,.18); }
        .step.done, .step.active { color: #bfe1ff; }
        .step.done i, .step.active i { background: #59b5ff; box-shadow: 0 0 0 5px rgba(89,181,255,.1), 0 0 16px rgba(89,181,255,.65); }
        .step.active i { animation: pulse 1.35s ease-in-out infinite; }
        .privacy { margin-top: 34px; color: #5f7894; font-size: 12px; line-height: 1.5; }
        .dismiss { display: none; margin-top: 24px; border: 1px solid rgba(147,197,253,.25); border-radius: 12px; padding: 10px 16px; color: #d9ecff; background: rgba(82,139,197,.12); font: 650 13px/1 inherit; cursor: pointer; }
        .screen.error .orb { background: #ff667a; box-shadow: 0 0 0 7px rgba(255,102,122,.1), 0 0 24px rgba(255,102,122,.7); animation: none; }
        .screen.error .dismiss { display: inline-flex; }
        @keyframes pulse { 50% { opacity: .5; transform: scale(.78); } }
        @keyframes breathe { 50% { opacity: .18; transform: scale(1.08); } }
        @media (max-width: 560px) { .panel { width: calc(100vw - 28px); padding: 28px 22px; border-radius: 22px; } .steps { gap: 4px; } .step { font-size: 9px; } h1 { margin-top: 32px; } }
        @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
      </style>
      <main class="screen" role="status">
        <div class="glow"></div>
        <section class="panel">
          <div class="brand"><div class="mark"><span class="orb"></span> JackYun Desktop Bridge</div><div class="elapsed">00:00</div></div>
          <h1>AI IN PROGRESS</h1>
          <p class="status">Connecting to your AI workspace…</p>
          <div class="track"><div class="bar"></div></div>
          <div class="steps">
            <span class="step"><i></i>OPEN</span><span class="step"><i></i>SEND</span><span class="step"><i></i>WAIT</span><span class="step"><i></i>RECEIVE</span><span class="step"><i></i>RETURN</span>
          </div>
          <p class="privacy">Your request is handled locally via JackYun Desktop. Keep this tab open.</p>
          <button class="dismiss" type="button">Dismiss</button>
        </section>
      </main>`;
    (document.documentElement || document.body).appendChild(overlayHost);
    const startedAt = Date.now();
    const state = { host: overlayHost, shadow, startedAt, timer: 0, hideTimer: 0 };
    const updateElapsed = () => {
      const seconds = Math.max(0, Math.floor((Date.now() - state.startedAt) / 1000));
      const elapsed = shadow.querySelector('.elapsed');
      if (elapsed) elapsed.textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    };
    shadow.querySelector('.dismiss')?.addEventListener('click', removeAutomationOverlay);
    updateElapsed();
    state.timer = window.setInterval(updateElapsed, 1000);
    automationOverlay = state;
    return state;
  }

  function renderAutomationOverlay(message) {
    if (!isAiPage) return;
    const stages = ['opening', 'filling', 'waiting', 'receiving', 'complete'];
    const copy = {
      opening: 'Opening and connecting to your AI workspace…',
      filling: 'Preparing and sending your request…',
      waiting: 'Waiting for the model to respond…',
      receiving: 'Receiving and formatting the response…',
      complete: 'Response ready. Returning to JackYun Desktop…',
      error: 'Automation needs attention. Return to JackYun Desktop for details.',
    };
    const state = ensureAutomationOverlay();
    if (Number(message.startedAt) > 0) state.startedAt = Number(message.startedAt);
    const stage = stages.includes(message.stage) ? message.stage : message.stage === 'error' ? 'error' : 'opening';
    const activeIndex = stage === 'error' ? -1 : stages.indexOf(stage);
    const screen = state.shadow.querySelector('.screen');
    screen?.classList.toggle('error', stage === 'error');
    const title = state.shadow.querySelector('h1');
    if (title) title.textContent = stage === 'complete' ? 'AI COMPLETE' : stage === 'error' ? 'ACTION REQUIRED' : 'AI IN PROGRESS';
    const status = state.shadow.querySelector('.status');
    if (status) status.textContent = copy[stage];
    const bar = state.shadow.querySelector('.bar');
    if (bar) bar.style.setProperty('--progress', `${stage === 'error' ? 100 : [10, 32, 58, 82, 100][activeIndex]}%`);
    [...state.shadow.querySelectorAll('.step')].forEach((step, index) => {
      step.classList.toggle('done', activeIndex > index);
      step.classList.toggle('active', activeIndex === index);
    });
    clearTimeout(state.hideTimer);
    if (stage === 'complete') state.hideTimer = window.setTimeout(removeAutomationOverlay, 1800);
  }

  // JackYun Desktop (127.0.0.1 / localhost) → Companion bridge. Never binds to cloud websites.
  if (isDesktopPortal) {
    const portalStatus = (payload) => window.postMessage({
      type: 'JACKYUN_COMPANION_AI_STATUS', ...payload,
    }, location.origin);
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.origin !== location.origin) return;
      if (event.data?.type === 'JACKYUN_COMPANION_PING') {
        window.postMessage({ type: 'JACKYUN_COMPANION_READY', version: chrome.runtime.getManifest().version }, location.origin);
        return;
      }
      if (event.data?.type === 'JACKYUN_COMPANION_LIST_CONVERSATIONS') {
        const requestId = String(event.data.requestId || '');
        chrome.runtime.sendMessage({ type: 'AI_LIST_CONVERSATIONS', provider: String(event.data.provider || '') }).then((response) => {
          const result = response?.ok && response.result && typeof response.result === 'object' ? response.result : {};
          window.postMessage({ type: 'JACKYUN_COMPANION_CONVERSATIONS', requestId, conversations: Array.isArray(result.conversations) ? result.conversations : [], providerOpen: result.providerOpen === true }, location.origin);
        }).catch(() => window.postMessage({ type: 'JACKYUN_COMPANION_CONVERSATIONS', requestId, conversations: [] }, location.origin));
        return;
      }
      if (event.data?.type === 'JACKYUN_COMPANION_LIST_MODELS') {
        const requestId = String(event.data.requestId || '');
        chrome.runtime.sendMessage({ type: 'AI_LIST_MODELS', provider: String(event.data.provider || '') }).then((response) => {
          window.postMessage({ type: 'JACKYUN_COMPANION_MODELS', requestId, models: response?.ok && Array.isArray(response.result) ? response.result : [], error: response?.ok ? '' : String(response?.error || '') }, location.origin);
        }).catch((error) => window.postMessage({ type: 'JACKYUN_COMPANION_MODELS', requestId, models: [], error: error?.message || String(error) }, location.origin));
        return;
      }
      if (event.data?.type !== 'JACKYUN_COMPANION_AI_PROMPT') return;
      const requestId = String(event.data.requestId || '');
      portalStatus({ requestId, stage: 'opening', detail: 'Companion 已接收来自 JackYun Desktop 的请求，正在连接…' });
      chrome.runtime.sendMessage({ type: 'AI_WEB_PROMPT', payload: {
        requestId, provider: String(event.data.provider || ''), prompt: String(event.data.prompt || ''),
        conversationMode: String(event.data.conversationMode || 'new'), conversationUrl: String(event.data.conversationUrl || ''), model: String(event.data.model || ''),
      } }).catch((error) => {
        console.error('[Desktop/BrowserAI] Companion automation failed', error);
        portalStatus({ requestId, stage: 'error', detail: 'Companion 后台未能处理请求。', error: error?.message || String(error) });
      });
    });
    chrome.runtime.onMessage.addListener((message) => {
      if (message.type !== 'AI_AUTOMATION_STATUS') return false;
      window.postMessage({
        type: 'JACKYUN_COMPANION_AI_STATUS', requestId: String(message.requestId || ''),
        stage: String(message.stage || ''), detail: String(message.detail || ''),
        reply: typeof message.reply === 'string' ? message.reply : undefined,
        error: typeof message.error === 'string' ? message.error : undefined,
      }, location.origin);
      return false;
    });
    window.postMessage({ type: 'JACKYUN_COMPANION_READY', version: chrome.runtime.getManifest().version }, location.origin);
  }

  function setNativeValue(element, value) {
    element.focus();
    if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
      const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value);
    } else {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(element);
      selection?.removeAllRanges();
      selection?.addRange(range);
      if (!document.execCommand('insertText', false, value)) element.textContent = value;
    }
    element.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText', data: value }));
    element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function composerValue(element) {
    return element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : element.textContent || '';
  }

  function enabledControl(control) {
    return Boolean(control && control.getAttribute('aria-disabled') !== 'true' && !control.disabled && !control.classList.contains('ds-button--disabled') && control.getClientRects().length);
  }

  function providerSubmitControl(composer) {
    const scopedRoot = composer.closest('form') || composer.closest('[data-composer-body]') || composer.parentElement?.parentElement || document;
    const controls = [...scopedRoot.querySelectorAll('button, [role="button"]'), ...document.querySelectorAll('button, [role="button"]')];
    if (host === 'chatgpt.com') {
      return [...document.querySelectorAll(
        '[data-testid="send-button"], [data-testid="composer-submit-button"], [data-composer-trailing-controls] button[aria-label="Send" i], [data-composer-body] button[aria-label="Send" i], button[aria-label="Send" i], button[aria-label*="Send prompt" i], button[aria-label="发送"]',
      )]
        .filter(enabledControl).at(-1) || null;
    }
    if (host === 'gemini.google.com') {
      return [...document.querySelectorAll(
        'button.send-button, button.send-icon, button[aria-label*="Send message" i], button[aria-label="Send" i], button[aria-label="发送"], .send-button-container button',
      )]
        .filter(enabledControl).at(-1) || null;
    }
    if (host === 'chat.deepseek.com') {
      return controls.filter((control) => enabledControl(control) && control.matches('.ds-button--primary[role="button"]')).at(-1) || null;
    }
    if (host === 'chat.qwen.ai') {
      return [...document.querySelectorAll('.message-input-right-button-send')].filter(enabledControl).at(-1) || null;
    }
    return controls.find((button) => {
      const label = `${button.getAttribute('aria-label') || ''} ${button.getAttribute('data-testid') || ''} ${button.getAttribute('title') || ''} ${button.textContent || ''}`.toLowerCase();
      return enabledControl(button) && (button.type === 'submit' || /(send|submit|发送|提交)/.test(label));
    }) || null;
  }

  async function submitPrompt(composer) {
    const deadline = Date.now() + (host === 'chatgpt.com' ? 4500 : 1200);
    do {
      const submit = providerSubmitControl(composer);
      if (submit) {
        submit.click();
        return host === 'chatgpt.com' ? 'chatgpt-button' : 'button';
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    } while (Date.now() < deadline);

    if (host === 'chatgpt.com' && composer.id === 'pending-conversation-input') {
      composer.dispatchEvent(new Event('pending-input-submit', { cancelable: true }));
    }
    const form = composer.closest('form');
    if (form && typeof form.requestSubmit === 'function') { form.requestSubmit(); return 'form'; }
    const eventOptions = { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true };
    composer.dispatchEvent(new KeyboardEvent('keydown', eventOptions));
    composer.dispatchEvent(new KeyboardEvent('keypress', eventOptions));
    composer.dispatchEvent(new KeyboardEvent('keyup', eventOptions));
    return 'keyboard';
  }

  function aiComposer() {
    const selectors = [
      '#pending-conversation-input', '[data-composer-input] textarea', '[data-composer-body] textarea',
      '[data-composer-input] [contenteditable="true"]',
      '.initial-input-area-container textarea', 'rich-textarea .ql-editor[contenteditable="true"]',
      'rich-textarea div[contenteditable="true"]',
      '#prompt-textarea', 'textarea[data-testid*="composer"]', 'textarea[placeholder]',
      'div[contenteditable="true"][role="textbox"]', 'div[contenteditable="true"][data-lexical-editor="true"]',
      'textarea', 'div[contenteditable="true"]',
    ];
    for (const selector of selectors) {
      const element = [...document.querySelectorAll(selector)].find((item) => item.getClientRects().length && !item.closest('[aria-hidden="true"]'));
      if (element) return element;
    }
    return null;
  }

  let lastFilledPromptNorm = '';

  function normalizeCompareText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function cleanElementText(element) {
    if (!element) return '';
    const clone = element.cloneNode(true);
    clone.querySelectorAll?.('button, svg, style, script, [role="toolbar"], [aria-hidden="true"], .jackyun-spoiler-shield').forEach((n) => n.remove());
    return String(clone.innerText || clone.textContent || '').trim();
  }

  function isExcludedChatGptNode(el) {
    if (!el || !(el instanceof Element)) return true;
    return Boolean(el.closest(
      '[data-composer-body], [data-thread-scroll-footer], #app-shell-sidebar, .app-shell-left-panel, '
      + '[data-app-shell-titlebar], [data-app-shell-main-titlebar], [data-app-shell-header-slot], '
      + '[data-message-author-role="user"], [data-turn-role="user"], '
      + 'nav, aside, header, form, #jackyun-ai-automation-overlay, #jackyun-chatgpt-cue-hud, #jackyun-cue-curtain'
    ));
  }

  function looksLikeUserPrompt(text) {
    const norm = normalizeCompareText(text);
    if (!norm) return true;
    if (!lastFilledPromptNorm) return false;
    if (norm === lastFilledPromptNorm) return true;
    if (lastFilledPromptNorm.length >= 16 && (lastFilledPromptNorm.includes(norm) || norm.includes(lastFilledPromptNorm))) {
      return norm.length <= lastFilledPromptNorm.length + 24;
    }
    return false;
  }

  function dedupeNestedElements(elements) {
    const unique = [...new Set(elements)];
    return unique.filter((el) => !unique.some((other) => other !== el && other.contains(el)));
  }

  function chatGptAssistantResponses() {
    // Layer 1: Classic & semantic assistant attributes
    const semantic = [...document.querySelectorAll(
      '[data-message-author-role="assistant"] .markdown, [data-message-author-role="assistant"], '
      + '[data-turn-role="assistant"] .markdown, [data-turn-role="assistant"], '
      + 'article[data-turn="assistant"] .markdown, article[data-turn="assistant"], '
      + '[data-message-role="assistant"] .markdown, [data-message-role="assistant"], '
      + '[data-testid*="assistant"] .markdown, [data-testid*="assistant"]'
    )].filter((el) => el.getClientRects().length && !isExcludedChatGptNode(el) && cleanElementText(el));
    if (semantic.length) return dedupeNestedElements(semantic);

    const root = document.querySelector('[data-thread-user-message-navigation-content="true"], [data-app-shell-main-pane], main') || document.body;
    if (!root) return [];

    // Layer 2: Markdown / prose blocks in the main thread pane (excluding user bubbles & chrome)
    const markdownBlocks = [...root.querySelectorAll('.markdown, .prose, [class*="markdown"], [class*="prose"]')]
      .filter((el) => el.getClientRects().length && !isExcludedChatGptNode(el))
      .filter((el) => {
        const text = cleanElementText(el);
        return Boolean(text) && !looksLikeUserPrompt(text);
      });
    if (markdownBlocks.length) return dedupeNestedElements(markdownBlocks);

    // Layer 3: Assistant action-bar anchor (Copy / Good response / Bad response / Regenerate / Read aloud / Switch model)
    const actionButtons = [...root.querySelectorAll('button, [role="button"]')].filter((btn) => {
      if (!btn.getClientRects().length || isExcludedChatGptNode(btn)) return false;
      const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('data-testid') || ''} ${btn.getAttribute('title') || ''}`.toLowerCase();
      return /(good response|bad response|read aloud|switch model|try again|regenerate|copy-turn-action|^copy$|^复制$|重新生成|朗读|赞|踩)/.test(label);
    });
    const anchored = [];
    for (const btn of actionButtons) {
      let cur = btn.parentElement;
      for (let depth = 0; depth < 6 && cur && cur !== root; depth += 1) {
        const text = cleanElementText(cur);
        if (text && !looksLikeUserPrompt(text)) {
          // Prefer a child element that holds the prose rather than the whole turn with buttons
          const proseChild = cur.querySelector('.markdown, .prose, p, pre, ol, ul')?.parentElement;
          const candidate = proseChild && cur.contains(proseChild) && !proseChild.contains(btn) && cleanElementText(proseChild)
            ? proseChild
            : cur;
          if (!looksLikeUserPrompt(cleanElementText(candidate))) {
            anchored.push(candidate);
            break;
          }
        }
        cur = cur.parentElement;
      }
    }
    if (anchored.length) return dedupeNestedElements(anchored);

    // Layer 4: New visible turn-block DOM-diff fallback inside main pane
    const freshBlocks = [...root.querySelectorAll('article, section, [role="article"], [data-turn], [data-message-id], div > p')]
      .map((el) => (el.tagName === 'P' ? el.parentElement : el))
      .filter((el) => el && el !== root && el.getClientRects().length && !isExcludedChatGptNode(el))
      .filter((el) => el.dataset.jackyunAiBaseline !== 'true')
      .filter((el) => {
        const text = cleanElementText(el);
        return text.length >= 1 && !looksLikeUserPrompt(text);
      });
    return dedupeNestedElements(freshBlocks);
  }

  function assistantResponses() {
    if (host === 'chatgpt.com') return chatGptAssistantResponses();
    const selectors = {
      'claude.ai': '[data-is-streaming="false"], .font-claude-response',
      'gemini.google.com': 'message-content .markdown, model-response .markdown, .model-response-text .markdown, message-content',
      'chat.deepseek.com': '.ds-markdown',
      'chat.qwen.ai': '.qwen-markdown, [class*="response-content"]',
      'perplexity.ai': '[data-testid="answer"] .prose, [data-testid="answer"]',
    };
    const selector = selectors[host] || '[data-message-author-role="assistant"], [data-testid="answer"]';
    return [...document.querySelectorAll(selector)].filter((element) => element.getClientRects().length && element.textContent?.trim());
  }

  function responseMarkdown(element) {
    const escapeText = (value) => String(value || '').replace(/\\/g, '\\\\').replace(/([`*_{}\[\]<>])/g, '\\$1');
    const walk = (node, listDepth = 0) => {
      if (node.nodeType === Node.TEXT_NODE) return escapeText(node.nodeValue);
      if (!(node instanceof Element)) return '';
      const tag = node.tagName.toLowerCase();
      if (['button', 'svg', 'style', 'script', 'noscript'].includes(tag) || node.getAttribute('role') === 'toolbar' || node.getAttribute('aria-hidden') === 'true') {
        return '';
      }
      const children = () => [...node.childNodes].map((child) => walk(child, listDepth)).join('');
      if (tag === 'br') return '\n';
      if (/^h[1-6]$/.test(tag)) return `${'#'.repeat(Number(tag[1]))} ${children().trim()}\n\n`;
      if (tag === 'strong' || tag === 'b') return `**${children()}**`;
      if (tag === 'em' || tag === 'i') return `*${children()}*`;
      if (tag === 'del' || tag === 's') return `~~${children()}~~`;
      if (tag === 'a') return `[${children().trim()}](${node.getAttribute('href') || ''})`;
      if (tag === 'blockquote') return `${children().trim().split('\n').map((line) => `> ${line}`).join('\n')}\n\n`;
      if (tag === 'pre') {
        const code = node.querySelector('code');
        const language = code?.className.match(/language-([\w-]+)/)?.[1] || '';
        return `\n\`\`\`${language}\n${String(code?.textContent || node.textContent || '').replace(/\n$/, '')}\n\`\`\`\n\n`;
      }
      if (tag === 'code') return `\`${String(node.textContent || '').replace(/`/g, '\\`')}\``;
      if (tag === 'ul' || tag === 'ol') return `${[...node.children].map((child, index) => `${tag === 'ol' ? `${index + 1}.` : '-'} ${walk(child, listDepth + 1).trim()}`).join('\n')}\n\n`;
      if (tag === 'li') return children();
      if (tag === 'table') {
        const rows = [...node.querySelectorAll('tr')].map((row) => [...row.querySelectorAll('th,td')].map((cell) => String(cell.textContent || '').trim().replace(/\|/g, '\\|')));
        if (!rows.length) return '';
        const width = Math.max(...rows.map((row) => row.length));
        const normalized = rows.map((row) => [...row, ...Array(Math.max(0, width - row.length)).fill('')]);
        return `${normalized.map((row, index) => `${index === 1 ? `| ${Array(width).fill('---').join(' | ')} |\n` : ''}| ${row.join(' | ')} |`).join('\n')}\n\n`;
      }
      const value = children();
      return ['p', 'div', 'section', 'article'].includes(tag) ? `${value.trim()}\n\n` : value;
    };
    return walk(element).replace(/\n{3,}/g, '\n\n').trim() || element.textContent?.trim() || '';
  }

  function generationBusy() {
    if (document.querySelector('[data-is-streaming="true"], [data-thread-streaming="true"]')) {
      return true;
    }
    const stopControls = document.querySelectorAll(
      '[data-testid="stop-button"], [data-composer-trailing-controls] button[aria-label*="Stop" i], '
      + 'button.stop, .stop-icon, mat-icon[data-mat-icon-name="stop"]'
    );
    if ([...stopControls].some(visible)) {
      return true;
    }
    return [...document.querySelectorAll('button')].some((button) => {
      if (!visible(button)) return false;
      const aria = String(button.getAttribute('aria-label') || '').trim().toLowerCase();
      if (aria === 'stop' || aria === 'stop streaming') return true;
      const label = `${aria} ${button.getAttribute('data-testid') || ''} ${button.textContent || ''}`.toLowerCase();
      return /(stop generating|stop streaming|stop response|停止生成|停止回答|停止响应|cancel generation)/.test(label);
    });
  }

  function visible(element) {
    return Boolean(element && element.getClientRects().length && element.getAttribute('aria-hidden') !== 'true');
  }

  function modelLabel(element) {
    const lines = String(element?.innerText || element?.textContent || element?.getAttribute('aria-label') || '').split('\n').map((line) => line.trim()).filter(Boolean);
    const useful = lines.find((line) => !/^(selected|new)$/i.test(line)) || '';
    if (host === 'gemini.google.com') return useful.match(/^(?:\d+(?:\.\d+)+\s+(?:Flash-Lite|Flash|Pro)|Extended thinking)/i)?.[0] || useful;
    return useful.replace(/^Selected\s+/i, '').trim();
  }

  function pickerOpen(trigger) {
    return trigger?.getAttribute('aria-expanded') === 'true' || trigger?.getAttribute('data-state') === 'open';
  }

  function isChatGptModelLabel(value) {
    return /^(?:Instant|Auto|Fast|Thinking(?: effort)?|Light|Standard|Medium|Heavy|Extended|Pro|ChatGPT|GPT[-\s]?\d|o\d)\b/i.test(String(value || '').replace(/\s+/g, ' ').trim());
  }

  function chatGptModelTrigger() {
    const composer = aiComposer();
    const form = composer?.closest('form') || composer?.closest('[data-composer-body]') || composer?.closest('[data-thread-scroll-footer]');
    const scope = form || composer?.parentElement?.parentElement || document;
    const candidates = [...scope.querySelectorAll('button, [role="button"]')].filter((element) => {
      if (!visible(element)) return false;
      const label = `${element.getAttribute('aria-label') || ''} ${element.textContent || ''}`.replace(/\s+/g, ' ').trim();
      if (/switch model|切换模型/i.test(label)) return false;
      return isChatGptModelLabel(label)
        || /(?:select|choose) model|model selector|选择模型/i.test(label);
    });
    if (!candidates.length) return null;
    if (!composer) return candidates.at(-1);
    const composerBox = composer.getBoundingClientRect();
    return candidates.sort((left, right) => {
      const leftBox = left.getBoundingClientRect();
      const rightBox = right.getBoundingClientRect();
      return Math.abs(leftBox.top - composerBox.top) + Math.abs(leftBox.left - composerBox.right)
        - Math.abs(rightBox.top - composerBox.top) - Math.abs(rightBox.left - composerBox.right);
    })[0];
  }

  function visibleModelOptions() {
    const selectors = '[role="menuitemradio"], [role="menuitem"], [role="option"], [role="radio"], [data-radix-collection-item], [data-testid*="model-option" i]';
    const semantic = [...document.querySelectorAll(selectors)].filter(visible);
    const filtered = host === 'chatgpt.com'
      ? semantic.filter((element) => !element.hasAttribute('aria-haspopup') && isChatGptModelLabel(modelLabel(element)))
      : semantic;
    if (filtered.length) return filtered;
    const openContainers = [...document.querySelectorAll('[role="menu"], [role="listbox"], [data-state="open"]')].filter(visible);
    return openContainers.flatMap((container) => [...container.querySelectorAll('button, [role="button"]')].filter((element) => visible(element) && (host !== 'chatgpt.com' || isChatGptModelLabel(modelLabel(element)))));
  }

  async function openModelPicker() {
    let trigger = null;
    if (host === 'chatgpt.com') {
      trigger = chatGptModelTrigger();
    } else if (host === 'gemini.google.com') {
      trigger = document.querySelector('[data-test-id="bard-mode-menu-button"], [data-test-id*="mode-picker"], bard-mode-switcher button, button[aria-label^="Open mode picker"]');
    } else {
      trigger = [...document.querySelectorAll('button, [role="button"]')].find((button) => visible(button) && /(model|模型|模式)/i.test(`${button.getAttribute('aria-label') || ''} ${button.textContent || ''}`)) || null;
    }
    if (!trigger) throw new Error('找不到模型选择按钮；请确认已登录，或让网站使用默认模型');
    if (trigger && !pickerOpen(trigger)) {
      trigger.click();
    }
    for (let attempt = 0; attempt < 25; attempt += 1) {
      if (visibleModelOptions().length) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return trigger;
  }

  async function listWebModels(keepOpen = false) {
    const trigger = await openModelPicker();
    let options = [];
    if (host === 'chatgpt.com') options = visibleModelOptions();
    else if (host === 'gemini.google.com') options = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')];
    else if (host === 'chat.deepseek.com') options = [...document.querySelectorAll('[role="radio"], input[type="radio"]')];
    else options = [...document.querySelectorAll('[role="menuitemradio"], [role="menu"] [role="menuitem"], [role="option"], [role="radio"]')];
    const models = options.filter(visible).map((element) => {
      const label = modelLabel(element);
      const selected = element.getAttribute('aria-checked') === 'true' || element.getAttribute('aria-selected') === 'true' || element.checked === true || Boolean(element.querySelector?.('[aria-label="Selected"], [data-icon="check"]'));
      return { id: label, label, selected };
    }).filter((model) => model.label && model.label.length <= 100);
    const uniqueModels = [...new Map(models.map((model) => [model.id, model])).values()];
    if (!keepOpen && pickerOpen(trigger)) trigger.click();
    if (!uniqueModels.length) throw new Error('模型菜单已打开，但没有读取到可选模型；请确认账号已登录');
    return { models: uniqueModels, trigger, options };
  }

  async function selectWebModel(requested) {
    const model = String(requested || '').trim();
    if (!model) return { ok: true, selected: '' };
    const result = await listWebModels(true);
    const normalizedModel = model.toLocaleLowerCase().replace(/\s+/g, ' ');
    const findMatch = (opts) =>
      opts.find((element) => modelLabel(element).toLocaleLowerCase().replace(/\s+/g, ' ') === normalizedModel) ||
      opts.find((element) => modelLabel(element).toLocaleLowerCase().replace(/\s+/g, ' ').includes(normalizedModel)) ||
      opts.find((element) => normalizedModel.includes(modelLabel(element).toLocaleLowerCase().replace(/\s+/g, ' ')));

    let option = findMatch(result.options);
    // On ChatGPT, also expand "Older models" / "More models" submenu if not found at top level
    if (!option && host === 'chatgpt.com') {
      const subTrigger = [...document.querySelectorAll('[role="menuitem"], [role="option"], button')].find((el) =>
        visible(el) && /(older models|more models|legacy models|更多模型|旧版模型)/i.test(String(el.textContent || ''))
      );
      if (subTrigger) {
        subTrigger.dispatchEvent(new MouseEvent('pointerenter', { bubbles: true }));
        subTrigger.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        subTrigger.click();
        await new Promise((r) => setTimeout(r, 260));
        option = findMatch(visibleModelOptions());
      }
    }
    if (!option) {
      if (pickerOpen(result.trigger)) result.trigger.click();
      throw new Error(`当前账号没有模型“${model}”`);
    }
    if (option.getAttribute('aria-checked') !== 'true' && option.getAttribute('aria-selected') !== 'true' && option.getAttribute('data-state') !== 'checked' && option.checked !== true) option.click();
    else if (pickerOpen(result.trigger)) result.trigger.click();
    await new Promise((resolve) => setTimeout(resolve, 200));
    return { ok: true, selected: model };
  }

  async function selectWebThinkingEffort(requestedEffort) {
    const effort = String(requestedEffort || '').trim().toLowerCase();
    if (!['off', 'low', 'medium', 'high'].includes(effort)) return { ok: true, skipped: true };
    const wantThinking = effort !== 'off';

    // DeepSeek: toggle DeepThink (R1) / 深度思考 pill
    if (host === 'chat.deepseek.com') {
      const btn = [...document.querySelectorAll('button, [role="button"]')].find((el) =>
        visible(el) && /(deepthink|深度思考|r1)/i.test(`${el.textContent || ''} ${el.getAttribute('aria-label') || ''}`)
      );
      if (btn) {
        const active = btn.getAttribute('aria-pressed') === 'true' || btn.getAttribute('data-active') === 'true' || /active|selected|checked|rgb\(77,\s*107,\s*254\)/i.test(`${btn.className || ''} ${getComputedStyle(btn).color || ''}`);
        if (wantThinking !== active) btn.click();
        await new Promise((r) => setTimeout(r, 120));
        return { ok: true, applied: true, effort };
      }
      return { ok: true, applied: false, skipped: true };
    }

    // Claude: toggle Extended thinking button if present
    if (host === 'claude.ai') {
      const btn = [...document.querySelectorAll('button, [role="button"]')].find((el) =>
        visible(el) && /(extended thinking|thinking|深度思考)/i.test(`${el.textContent || ''} ${el.getAttribute('aria-label') || ''}`)
      );
      if (btn) {
        const active = btn.getAttribute('aria-pressed') === 'true' || btn.getAttribute('data-state') === 'on' || btn.getAttribute('aria-checked') === 'true';
        if (wantThinking !== active) btn.click();
        await new Promise((r) => setTimeout(r, 120));
        return { ok: true, applied: true, effort };
      }
      return { ok: true, applied: false, skipped: true };
    }

    // ChatGPT: support both standalone effort pill AND combined composer pill (e.g. "6.2 Sol Medium")
    if (host === 'chatgpt.com') {
      const targetWords =
        effort === 'off'
          ? /(instant|off|fast|极速|关闭)/i
          : effort === 'low'
            ? /(low|light|轻度)/i
            : effort === 'medium'
              ? /(medium|standard|balanced|中度|标准)/i
              : /(high|extended|heavy|pro|max|深度)/i;
      const trigger = [...document.querySelectorAll('button, [role="button"]')].find((el) =>
        visible(el) && (el.closest('form') || el.closest('[data-testid*="composer"]')) &&
        /(instant|thinking|light|standard|extended|heavy|low|medium|high|sol|astra|terra|luna|gpt|思考)/i.test(`${el.textContent || ''} ${el.getAttribute('aria-label') || ''}`)
      );
      if (trigger) {
        if (!targetWords.test(trigger.textContent || '')) {
          trigger.click();
          await new Promise((r) => setTimeout(r, 240));
          const choice = [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], [role="radio"], button')].find((el) =>
            visible(el) && el !== trigger && targetWords.test(`${el.textContent || ''} ${el.getAttribute('aria-label') || ''}`)
          );
          if (choice) {
            choice.click();
            await new Promise((r) => setTimeout(r, 180));
            return { ok: true, applied: true, effort };
          }
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          return { ok: true, applied: false, effort };
        }
        return { ok: true, applied: true, effort };
      }
    }
    return { ok: true, applied: false, skipped: true };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'FOCUS_COMPLETE_REMINDER') {
      void window.JackyunDialog.alert(String(message.message || '专注已完成'), { title: '专注完成', confirmLabel: '知道了' });
      sendResponse({ ok: true }); return false;
    }
    if (message.type === 'AI_AUTOMATION_STATUS' && isAiPage) {
      renderAutomationOverlay(message);
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === 'AI_PAGE_STATUS') {
      sendResponse({ ok: true, provider: host, url: location.href });
      return true;
    }
    if (message.type === 'AI_LIST_MODELS') {
      listWebModels().then(({ models }) => sendResponse({ ok: true, models })).catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
      return true;
    }
    if (message.type === 'AI_SELECT_MODEL') {
      selectWebModel(message.model).then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
      return true;
    }
    if (message.type === 'AI_SELECT_THINKING') {
      selectWebThinkingEffort(message.effort).then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
      return true;
    }
    if (message.type === 'AI_READ_RESPONSE') {
      const responses = assistantResponses();
      const newResponses = responses.filter((element) => element.dataset.jackyunAiBaseline !== 'true');
      const latest = newResponses.at(-1) || responses.at(-1);
      const codeBlocks = latest ? [...latest.querySelectorAll('pre')].map((element) => String(element.querySelector('code')?.textContent || element.textContent || '').trim()).filter(Boolean) : [];
      const rawText = latest ? cleanElementText(latest) : '';
      sendResponse({ ok: true, count: responses.length, newCount: newResponses.length, text: latest ? responseMarkdown(latest) : '', rawText, codeBlocks, busy: generationBusy() });
      return true;
    }
    if (message.type === 'CUE_QUIZ_INJECT' && host === 'chatgpt.com') {
      (async () => {
        const job = message.job || {};
        const isBatchJob = job.sessionMode === 'ai-batch' && Array.isArray(job.batchItems) && job.batchItems.length > 0;
        const idxLabel = isBatchJob
          ? `本批 ${job.batchItems.length} 题`
          : `${(Number(job.index) || 0) + 1}/${Math.max(1, Number(job.total) || 1)}`;
        // Immediately raise anti-spoiler curtain BEFORE touching the composer so the user never sees the hidden answer
        showCuePrivacyCurtain(
          isBatchJob ? `正在向 ChatGPT 投喂 ${idxLabel}（AI 主导模式）…` : `正在将第 ${idxLabel} 题发给 ChatGPT…`,
          '已遮挡内部参考答案与得分点，等 ChatGPT 发起提问后自动显示',
        );
        lastFilledPromptNorm = normalizeCompareText(job.promptText || '');
        const baselineResponses = assistantResponses();
        const baselineCount = baselineResponses.length;
        baselineResponses.forEach((element) => { element.dataset.jackyunAiBaseline = 'true'; });
        const mainRoot = document.querySelector('[data-thread-user-message-navigation-content="true"], [data-app-shell-main-pane], main');
        mainRoot?.querySelectorAll('article, section, [role="article"], [data-turn], [data-message-id], div > p').forEach((el) => {
          const target = el.tagName === 'P' ? el.parentElement : el;
          if (target && target !== mainRoot && !isExcludedChatGptNode(target)) target.dataset.jackyunAiBaseline = 'true';
        });
        const deadline = Date.now() + 7000;
        let composer = aiComposer();
        while (!composer && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 150));
          composer = aiComposer();
        }
        if (!composer) {
          hideCuePrivacyCurtain();
          throw new Error('未找到 ChatGPT 输入框，请确认已登录并处于对话页');
        }
        setNativeValue(composer, String(job.promptText || ''));
        composer.focus();
        if (!composerValue(composer).trim()) {
          hideCuePrivacyCurtain();
          throw new Error('ChatGPT 输入框未接受内容');
        }
        const submittedBy = await submitPrompt(composer);
        setCueHudBusy(false);
        showChatGptCueHud({
          active: true,
          cueId: job.cueId || '',
          subjectName: job.subjectName || '',
          unit: job.unit || '',
          index: Number(job.index) || 0,
          total: Number(job.total) || 0,
          cardPrompt: job.cardPrompt || '',
          sessionMode: job.sessionMode === 'ai-batch' ? 'ai-batch' : 'single',
          aiStyle: job.aiStyle || 'batch-qa',
          learningMode:job.learningMode || 'feynman',
          learningPlan:job.learningPlan,
          batchItems: Array.isArray(job.batchItems) ? job.batchItems : [],
          remainingCount: Number(job.remainingCount) || 0,
          updatedAt: Date.now(),
        }, isBatchJob ? `已投喂 ${idxLabel}，开始对话复习吧` : `已发送第 ${idxLabel} 题，等待 ChatGPT 提问…`);
        sendResponse({ ok: true, submittedBy });
        // Mask the spoiler user bubble and wait until ChatGPT finishes asking the question before lifting the curtain
        void waitForChatGptQuestionThenReveal(baselineCount, idxLabel);
      })().catch((error) => {
        hideCuePrivacyCurtain();
        setCueHudBusy(false);
        sendResponse({ ok: false, error: error.message || String(error) });
      });
      return true;
    }
    if (message.type !== 'AI_FILL_PROMPT') return false;
    (async () => {
      lastFilledPromptNorm = normalizeCompareText(message.prompt || '');
      const baselineResponses = assistantResponses();
      const baselineCount = baselineResponses.length;
      const baselineText = baselineResponses.at(-1) ? responseMarkdown(baselineResponses.at(-1)) : '';
      baselineResponses.forEach((element) => { element.dataset.jackyunAiBaseline = 'true'; });
      if (host === 'chatgpt.com') {
        const root = document.querySelector('[data-thread-user-message-navigation-content="true"], [data-app-shell-main-pane], main');
        root?.querySelectorAll('article, section, [role="article"], [data-turn], [data-message-id], div > p').forEach((el) => {
          const target = el.tagName === 'P' ? el.parentElement : el;
          if (target && target !== root && !isExcludedChatGptNode(target)) target.dataset.jackyunAiBaseline = 'true';
        });
      }
      const composer = aiComposer();
      if (!composer) throw new Error('找不到 AI 输入框，网页结构可能已更新');
      setNativeValue(composer, String(message.prompt || ''));
      composer.focus();
      if (!composerValue(composer).trim()) throw new Error('已找到输入框，但网页没有接受 Prompt');
      const submittedBy = message.submit ? await submitPrompt(composer) : 'none';
      sendResponse({ ok: true, baselineCount, baselineText, submittedBy });
    })().catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
    return true;
  });

  /* ================= Dedicated ChatGPT CUE Quiz HUD & Anti-Spoiler Shield ================= */
  let cueHudHost = null;
  let cueHudShadow = null;
  let cueHudState = null;
  let cueHudMinimized = false;
  let cueHudDismissed = false;
  let cueHudToastTimer = 0;
  let cueHudBusy = false;
  let cueCurtainHost = null;
  let cueCurtainShadow = null;
  let cueCurtainWatchToken = 0;

  function isChatGptDarkTheme() {
    const html = document.documentElement;
    if (html.classList.contains('dark') || html.dataset.theme === 'dark') return true;
    if (html.classList.contains('light') || html.dataset.theme === 'light') return false;
    try {
      const bg = window.getComputedStyle(document.body).backgroundColor;
      const m = bg.match(/\d+/g);
      if (m && m.length >= 3) {
        const lum = (Number(m[0]) * 299 + Number(m[1]) * 587 + Number(m[2]) * 114) / 1000;
        return lum < 128;
      }
    } catch { /* ignore */ }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches === true;
  }

  function maskSpoilerMessagesInChatGpt() {
    if (host !== 'chatgpt.com') return;
    const isSpoilerText = (raw) =>
      raw.includes('【JackYun CUE')
      || raw.includes('【JackYun AI 主导')
      || raw.includes('--- 内部判分依据')
      || raw.includes('--- 内部参考答案')
      || raw.includes('--- 本批 CUE 题库')
      || raw.includes('参考答案（保密）');
    const isUnsafeContainer = (el) => {
      if (!el || !(el instanceof Element)) return true;
      if (el.matches('body, html, main, [data-app-shell-main-pane], [data-app-shell-frame], [data-thread-user-message-navigation-content], [data-mcp-app-scroll-host], [data-request-input-activity-root], [data-composer-body], [data-thread-scroll-footer], #jackyun-chatgpt-cue-hud, #jackyun-cue-curtain, #jackyun-ai-automation-overlay')) {
        return true;
      }
      if (el.querySelector('[data-composer-body], [data-thread-scroll-footer], [data-thread-user-message-navigation-content], [data-mcp-app-scroll-host], textarea, form, main')) {
        return true;
      }
      return false;
    };

    const candidates = new Set([
      ...document.querySelectorAll('[data-message-author-role="user"], [data-turn-role="user"], [data-message-role="user"], article[data-turn="user"]'),
    ]);

    // Fallback for ChatGPT codex-web where user bubbles don't carry data-message-author-role="user"
    const mainPane = document.querySelector('[data-app-shell-main-pane], main');
    if (mainPane) {
      const walker = document.createTreeWalker(mainPane, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const val = String(node.nodeValue || '');
        if (isSpoilerText(val)) {
          let container = node.parentElement;
          if (container && !container.closest('[data-composer-body], #jackyun-chatgpt-cue-hud, #jackyun-cue-curtain, #jackyun-ai-automation-overlay, [data-jackyun-spoiler-masked="1"]')) {
            // Only climb at most 2 levels from inline/leaf element to the immediate user-message text wrapper,
            // and NEVER climb into a layout/thread/turn-list container.
            for (let depth = 0; depth < 2 && container; depth += 1) {
              const parent = container.parentElement;
              if (!parent || isUnsafeContainer(parent)) break;
              const tag = container.tagName;
              const isInlineOrLeaf = ['SPAN', 'P', 'STRONG', 'EM', 'CODE', 'PRE', 'LI'].includes(tag);
              const curText = String(container.textContent || '');
              const parentText = String(parent.textContent || '');
              const parentHasBothMarkers = parentText.includes('【JackYun CUE') && parentText.includes('--- 内部判分依据');
              const curHasBothMarkers = curText.includes('【JackYun CUE') && curText.includes('--- 内部判分依据');
              if (!isInlineOrLeaf && curHasBothMarkers) break;
              if (!isInlineOrLeaf && !parentHasBothMarkers) break;
              if (parentText.length > curText.length + 1200) break;
              container = parent;
            }
            if (container && !isUnsafeContainer(container)) {
              candidates.add(container);
            }
          }
        }
        node = walker.nextNode();
      }
    }

    candidates.forEach((bubble) => {
      if (!bubble || isUnsafeContainer(bubble) || bubble.dataset.jackyunSpoilerMasked === '1') return;
      if (bubble.closest('[data-jackyun-spoiler-masked="1"]')) return;
      const raw = String(bubble.textContent || '');
      if (!isSpoilerText(raw)) return;
      bubble.dataset.jackyunSpoilerMasked = '1';
      const titleMatch = raw.match(/\[第\s*\d+\/\d+\s*题\][^\n]*/);
      const label = titleMatch ? titleMatch[0].trim() : 'JackYun CUE 考官题面';
      const dark = isChatGptDarkTheme();
      const hiddenNodes = [];
      for (const child of [...bubble.childNodes]) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          if (child.classList?.contains('jackyun-spoiler-shield')) continue;
          child.style.display = 'none';
          hiddenNodes.push(child);
        } else if (child.nodeType === Node.TEXT_NODE && String(child.nodeValue || '').trim()) {
          const wrap = document.createElement('span');
          wrap.textContent = child.nodeValue;
          wrap.style.display = 'none';
          bubble.replaceChild(wrap, child);
          hiddenNodes.push(wrap);
        }
      }
      const shield = document.createElement('div');
      shield.className = 'jackyun-spoiler-shield';
      shield.style.cssText = [
        'display:inline-flex;align-items:center;gap:8px;padding:6px 11px;border-radius:10px;font-size:12px;font-weight:600;line-height:1.35;max-width:100%;height:auto;align-self:flex-start;',
        dark
          ? 'background:rgba(30,41,59,0.92);color:#e2e8f0;border:1px solid rgba(148,163,184,0.28);'
          : 'background:#f1f5f9;color:#1e293b;border:1px solid #cbd5e1;',
      ].join('');
      const textSpan = document.createElement('span');
      textSpan.textContent = `已发题：${label}（参考答案已隐藏防剧透）`;
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.textContent = '查看原文';
      toggleBtn.style.cssText = [
        'border:none;border-radius:6px;padding:2px 7px;font-size:11px;font-weight:600;cursor:pointer;flex-shrink:0;',
        dark ? 'background:rgba(148,163,184,0.2);color:#f8fafc;' : 'background:#e2e8f0;color:#0f172a;',
      ].join('');
      let revealed = false;
      toggleBtn.addEventListener('click', () => {
        revealed = !revealed;
        hiddenNodes.forEach((node) => { node.style.display = revealed ? '' : 'none'; });
        toggleBtn.textContent = revealed ? '收起防剧透' : '查看原文';
      });
      shield.append(textSpan, toggleBtn);
      bubble.appendChild(shield);
    });
  }

  function showCuePrivacyCurtain(titleText, subText) {
    if (host !== 'chatgpt.com') return;
    if (!cueCurtainHost) {
      cueCurtainHost = document.createElement('div');
      cueCurtainHost.id = 'jackyun-cue-curtain';
      cueCurtainShadow = cueCurtainHost.attachShadow({ mode: 'closed' });
      const dark = isChatGptDarkTheme();
      cueCurtainShadow.innerHTML = `
        <style>
          :host { all: initial; }
          .curtain {
            position: fixed; inset: 0; z-index: 2147483630;
            display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
            background: ${dark ? 'rgba(13, 17, 23, 0.96)' : 'rgba(248, 250, 252, 0.97)'};
            color: ${dark ? '#f1f5f9' : '#0f172a'};
            backdrop-filter: blur(22px);
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
            text-align: center; padding: 24px;
          }
          .ring {
            width: 32px; height: 32px; border-radius: 999px;
            border: 3px solid ${dark ? 'rgba(148,163,184,0.25)' : 'rgba(15,23,42,0.12)'};
            border-top-color: #2563eb; animation: spin .85s linear infinite;
          }
          @keyframes spin { to { transform: rotate(360deg); } }
          .t { font-size: 16px; font-weight: 700; }
          .s { font-size: 13px; color: ${dark ? '#94a3b8' : '#475569'}; max-width: 420px; line-height: 1.6; }
          .reveal-btn {
            margin-top: 8px; border-radius: 10px; padding: 7px 14px; font-size: 12px; font-weight: 600; cursor: pointer;
            border: 1px solid ${dark ? 'rgba(148,163,184,0.3)' : '#cbd5e1'};
            background: ${dark ? 'rgba(255,255,255,0.08)' : '#ffffff'};
            color: ${dark ? '#e2e8f0' : '#1e293b'};
          }
        </style>
        <div class="curtain" role="status" aria-live="polite">
          <div class="ring"></div>
          <div class="t"></div>
          <div class="s"></div>
          <button type="button" class="reveal-btn">立即显示页面</button>
        </div>
      `;
      cueCurtainShadow.querySelector('.reveal-btn')?.addEventListener('click', () => {
        maskSpoilerMessagesInChatGpt();
        hideCuePrivacyCurtain();
      });
      (document.documentElement || document.body).appendChild(cueCurtainHost);
    }
    const tEl = cueCurtainShadow?.querySelector('.t');
    const sEl = cueCurtainShadow?.querySelector('.s');
    if (tEl) tEl.textContent = titleText || '正在出题，已遮挡参考答案…';
    if (sEl) sEl.textContent = subText || '等 ChatGPT 提出题目后自动显示';
  }

  function hideCuePrivacyCurtain() {
    cueCurtainWatchToken += 1;
    cueCurtainHost?.remove();
    cueCurtainHost = null;
    cueCurtainShadow = null;
  }

  async function waitForChatGptQuestionThenReveal(baselineCount, idxLabel) {
    const token = ++cueCurtainWatchToken;
    const deadline = Date.now() + 25_000;
    let sawNewAssistant = false;
    let stableCount = 0;
    let lastText = '';
    while (Date.now() < deadline && token === cueCurtainWatchToken) {
      maskSpoilerMessagesInChatGpt();
      const responses = assistantResponses();
      const newResponses = responses.filter((el) => el.dataset.jackyunAiBaseline !== 'true');
      if (newResponses.length > 0 || responses.length > baselineCount) {
        sawNewAssistant = true;
        const latest = newResponses.at(-1) || responses.at(-1);
        const curText = cleanElementText(latest);
        const targetLabel = /^\d+$/.test(String(idxLabel)) ? `第 ${idxLabel} 题` : String(idxLabel);
        const busy = generationBusy();
        if (curText.length >= 6) {
          // Once ChatGPT starts streaming its reply, mask the spoiler prompt and lift the curtain immediately
          // so the user watches the questions stream live instead of staring at a blank spinner.
          maskSpoilerMessagesInChatGpt();
          hideCuePrivacyCurtain();
          if (!busy) {
            stableCount = curText === lastText ? stableCount + 1 : 0;
            lastText = curText;
            if (stableCount >= 1) {
              setCueHudToast(`${targetLabel}已由 ChatGPT 拆解，可以开始作答`);
              latest?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
              return;
            }
          }
        } else if (curText.length > 0) {
          maskSpoilerMessagesInChatGpt();
          showCuePrivacyCurtain(`ChatGPT 正在准备${targetLabel}…`, '内部参考答案已隐藏，出题开始后立即显示');
        }
      }
      await new Promise((r) => setTimeout(r, sawNewAssistant ? 450 : 350));
    }
    if (token === cueCurtainWatchToken) {
      const targetLabel = /^\d+$/.test(String(idxLabel)) ? `第 ${idxLabel} 题` : String(idxLabel);
      maskSpoilerMessagesInChatGpt();
      hideCuePrivacyCurtain();
      setCueHudToast(`${targetLabel}已发送`);
    }
  }

  if (host === 'chatgpt.com') {
    const spoilerObserver = new MutationObserver(() => {
      maskSpoilerMessagesInChatGpt();
    });
    const startSpoilerObserver = () => {
      if (document.body) {
        maskSpoilerMessagesInChatGpt();
        spoilerObserver.observe(document.body, { childList: true, subtree: true });
      }
    };
    if (document.body) startSpoilerObserver();
    else window.addEventListener('DOMContentLoaded', startSpoilerObserver, { once: true });
  }

  async function quickSendInChatGpt(text) {
    const composer = aiComposer();
    if (!composer) {
      setCueHudToast('未找到 ChatGPT 输入框');
      return;
    }
    setNativeValue(composer, text);
    composer.focus();
    await submitPrompt(composer);
  }

  function setCueHudToast(msg) {
    if (msg) {
      try { window.dispatchEvent(new CustomEvent('jy-cue-toast', { detail: { msg } })); } catch { /* ignore */ }
    }
    if (!cueHudShadow) return;
    const el = cueHudShadow.querySelector('.toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('show', Boolean(msg));
    clearTimeout(cueHudToastTimer);
    if (msg) {
      cueHudToastTimer = window.setTimeout(() => {
        el.classList.remove('show');
      }, 3600);
    }
  }

  let cueHudBusyTimer = 0;

  function setCueHudBusy(busy) {
    cueHudBusy = busy;
    if (!busy && cueHudBusyTimer) {
      clearTimeout(cueHudBusyTimer);
      cueHudBusyTimer = 0;
    }
    if (!cueHudShadow) return;
    cueHudShadow.querySelectorAll('[data-rate], [data-nav], [data-send-current]').forEach((el) => {
      el.disabled = busy;
    });
  }

  function sendCueHudCommand(payload, toastText, expectNextQuestion = false) {
    if (expectNextQuestion && cueHudBusy) return;
    if (expectNextQuestion) {
      setCueHudBusy(true);
      const isSendCurrent = payload?.type === 'send-current';
      showCuePrivacyCurtain(
        isSendCurrent ? '正在发送本题给 ChatGPT…' : '正在切换下一题…',
        isSendCurrent
          ? '已先遮挡参考答案与得分点，等 ChatGPT 拆解题意后自动显示'
          : '已先遮挡屏幕防止剧透，等待桌面端推送新题并由 ChatGPT 提问',
      );
      clearTimeout(cueHudBusyTimer);
      cueHudBusyTimer = window.setTimeout(() => {
        // Safety release in case Desktop is already at the last card or offline
        if (cueHudBusy) {
          setCueHudBusy(false);
          hideCuePrivacyCurtain();
          setCueHudToast('推送超时未收到响应，请确认 JackYun Desktop 处于 CUE 学习页后重试');
        }
      }, 10_000);
    }
    setCueHudToast(toastText || '正在同步到 JackYun Desktop…');
    chrome.runtime.sendMessage({ type: 'CUE_QUIZ_COMMAND', payload }).then((resp) => {
      if (!resp?.ok) {
        setCueHudBusy(false);
        hideCuePrivacyCurtain();
        setCueHudToast(resp?.error || '同步失败，请确认桌面端处于 CUE 学习页');
      }
    }).catch(() => {
      setCueHudBusy(false);
      hideCuePrivacyCurtain();
      setCueHudToast('无法连接 JackYun Companion');
    });
  }

  function syncCueHudTheme() {
    if (!cueHudShadow) return;
    const wrap = cueHudShadow.querySelector('.wrap');
    if (!wrap) return;
    wrap.classList.toggle('dark', isChatGptDarkTheme());
  }

  let cueHudPendingRate = null;

  function renderCueHudPendingRate() {
    if (!cueHudShadow) return;
    cueHudShadow.querySelectorAll('[data-rate]').forEach((btn) => {
      const isSelected = Boolean(
        cueHudPendingRate
        && btn.getAttribute('data-rate') === cueHudPendingRate.status
        && Number(btn.getAttribute('data-grade')) === cueHudPendingRate.grade
      );
      btn.classList.toggle('selected', isSelected);
    });
    const confirmRow = cueHudShadow.querySelector('.confirm-row');
    const confirmSendBtn = cueHudShadow.querySelector('.confirm-send-btn');
    const confirmOnlyBtn = cueHudShadow.querySelector('.confirm-only-btn');
    if (!confirmRow || !confirmSendBtn || !confirmOnlyBtn) return;
    if (!cueHudPendingRate) {
      confirmRow.classList.remove('show');
      return;
    }
    const isLast = cueHudState && Number(cueHudState.index) + 1 >= Number(cueHudState.total || 1);
    confirmSendBtn.textContent = isLast
      ? `确认「${cueHudPendingRate.label}」完成`
      : `确认「${cueHudPendingRate.label}」并发下一题 →`;
    confirmOnlyBtn.textContent = '仅记录';
    confirmRow.classList.add('show');
  }

  function ensureChatGptCueHud() {
    if (cueHudHost && cueHudShadow) {
      syncCueHudTheme();
      return;
    }
    cueHudHost = document.createElement('div');
    cueHudHost.id = 'jackyun-chatgpt-cue-hud';
    cueHudShadow = cueHudHost.attachShadow({ mode: 'closed' });
    cueHudShadow.innerHTML = `
      <style>
        :host { all: initial; }
        /* Sleek top-right floating capsule/card — never blocks composer or center chat */
        .wrap {
          position: fixed; top: 14px; right: 18px; z-index: 2147483640;
          width: 276px; max-width: calc(100vw - 28px);
          border-radius: 16px; border: 1px solid rgba(15, 23, 42, 0.1);
          background: rgba(255, 255, 255, 0.88); color: #0f172a;
          box-shadow: 0 10px 32px rgba(15, 23, 42, 0.12), 0 1px 2px rgba(15, 23, 42, 0.06);
          backdrop-filter: blur(20px) saturate(160%);
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
          font-size: 12px; line-height: 1.4; overflow: hidden;
          transition: width .18s ease, box-shadow .18s ease;
        }
        .wrap.min { width: auto; border-radius: 999px; }
        .wrap.min .body { display: none; }
        .hdr { display: flex; align-items: center; gap: 7px; padding: 8px 10px; border-bottom: 1px solid rgba(15, 23, 42, 0.07); cursor: pointer; user-select: none; }
        .wrap.min .hdr { border-bottom: none; padding: 6px 11px; }
        .dot { width: 7px; height: 7px; border-radius: 999px; background: #10b981; box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.18); flex-shrink: 0; }
        .title { font-weight: 650; font-size: 11.5px; color: #0f172a; flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .badge { font-size: 10.5px; font-weight: 700; padding: 1.5px 7px; border-radius: 999px; background: rgba(37, 99, 235, 0.1); color: #1d4ed8; font-variant-numeric: tabular-nums; }
        .icon-btn { border: none; background: transparent; color: #64748b; width: 22px; height: 22px; border-radius: 999px; cursor: pointer; font-size: 13px; display: grid; place-items: center; flex-shrink: 0; }
        .icon-btn:hover { background: rgba(15, 23, 42, 0.08); color: #0f172a; }
        .body { padding: 9px 10px 10px; display: flex; flex-direction: column; gap: 7px; }
        .sub { font-size: 10.5px; font-weight: 500; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .prompt-box { padding: 7px 9px; border-radius: 10px; background: rgba(15, 23, 42, 0.04); border: 1px solid rgba(15, 23, 42, 0.06); color: #0f172a; font-size: 11.5px; font-weight: 550; line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; }
        .grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; }
        .nav-row { display: grid; grid-template-columns: auto auto auto 1fr; gap: 5px; }
        .confirm-row { display: none; grid-template-columns: 1fr auto; gap: 5px; }
        .confirm-row.show { display: grid; }
        .chips { display: flex; flex-wrap: wrap; gap: 4px; }
        .btn { border: 1px solid rgba(15, 23, 42, 0.1); background: rgba(15, 23, 42, 0.04); color: #1e293b; border-radius: 9px; padding: 5px 7px; font-size: 11px; font-weight: 600; cursor: pointer; text-align: center; transition: background .12s, border-color .12s, transform .08s, box-shadow .12s; white-space: nowrap; }
        .btn:hover:not(:disabled) { background: rgba(15, 23, 42, 0.09); }
        .btn:active:not(:disabled) { transform: scale(0.97); }
        .btn:disabled { opacity: 0.45; cursor: not-allowed; }
        .btn.r1 { border-color: rgba(225, 29, 72, 0.25); background: rgba(244, 63, 94, 0.08); color: #be123c; }
        .btn.r2 { border-color: rgba(217, 119, 6, 0.25); background: rgba(245, 158, 11, 0.09); color: #b45309; }
        .btn.r3 { border-color: rgba(5, 150, 105, 0.25); background: rgba(16, 185, 129, 0.09); color: #047857; }
        .btn.r4 { border-color: rgba(2, 132, 199, 0.25); background: rgba(14, 165, 233, 0.09); color: #0369a1; }
        .btn.selected { box-shadow: 0 0 0 2px currentColor; transform: translateY(-0.5px); }
        .btn.confirm-send-btn { background: #10b981; border-color: #059669; color: #ffffff; font-weight: 700; }
        .btn.confirm-send-btn:hover:not(:disabled) { background: #059669; }
        .btn.send-cur { background: rgba(37, 99, 235, 0.1); border-color: rgba(37, 99, 235, 0.28); color: #1d4ed8; }
        .btn.send-cur:hover:not(:disabled) { background: rgba(37, 99, 235, 0.18); }
        .btn.chip { padding: 3.5px 8px; border-radius: 999px; font-size: 10.5px; font-weight: 550; }
        .btn.suggested { box-shadow: 0 0 0 2px #10b981, 0 0 12px rgba(16, 185, 129, 0.45); position: relative; }
        .btn.suggested::after { content: 'AI'; position: absolute; top: -6px; right: -4px; font-size: 8px; font-weight: 800; padding: 0.5px 3.5px; border-radius: 999px; background: #10b981; color: #fff; }
        .upgrade-row { display: none; }
        .upgrade-row.show { display: flex; }
        .btn.upgrade-pts-btn { width: 100%; background: rgba(139, 92, 246, 0.14); border-color: rgba(139, 92, 246, 0.36); color: #6d28d9; font-size: 10.5px; }
        .btn.upgrade-pts-btn:hover:not(:disabled) { background: rgba(139, 92, 246, 0.24); }
        .toast { display: none; padding: 5px 8px; border-radius: 8px; background: rgba(16, 185, 129, 0.12); color: #065f46; border: 1px solid rgba(16, 185, 129, 0.28); font-size: 10.5px; font-weight: 600; }
        .toast.show { display: block; }

        /* Dark theme */
        .wrap.dark { background: rgba(20, 24, 33, 0.86); color: #f1f5f9; border-color: rgba(255, 255, 255, 0.12); box-shadow: 0 14px 40px rgba(0, 0, 0, 0.45); }
        .wrap.dark .hdr { border-bottom-color: rgba(255, 255, 255, 0.08); }
        .wrap.dark .title { color: #f8fafc; }
        .wrap.dark .badge { background: rgba(59, 130, 246, 0.22); color: #93c5fd; }
        .wrap.dark .icon-btn { color: #94a3b8; }
        .wrap.dark .icon-btn:hover { background: rgba(255, 255, 255, 0.1); color: #ffffff; }
        .wrap.dark .sub { color: #94a3b8; }
        .wrap.dark .prompt-box { background: rgba(255, 255, 255, 0.05); border-color: rgba(255, 255, 255, 0.08); color: #f1f5f9; }
        .wrap.dark .btn { border-color: rgba(255, 255, 255, 0.12); background: rgba(255, 255, 255, 0.06); color: #e2e8f0; }
        .wrap.dark .btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.13); }
        .wrap.dark .btn.r1 { border-color: rgba(244, 63, 94, 0.4); background: rgba(244, 63, 94, 0.15); color: #fda4af; }
        .wrap.dark .btn.r2 { border-color: rgba(245, 158, 11, 0.4); background: rgba(245, 158, 11, 0.15); color: #fcd34d; }
        .wrap.dark .btn.r3 { border-color: rgba(16, 185, 129, 0.4); background: rgba(16, 185, 129, 0.15); color: #6ee7b7; }
        .wrap.dark .btn.r4 { border-color: rgba(56, 189, 248, 0.4); background: rgba(56, 189, 248, 0.15); color: #7dd3fc; }
        .wrap.dark .btn.confirm-send-btn { background: #10b981; border-color: #34d399; color: #052e16; }
        .wrap.dark .btn.send-cur { background: rgba(59, 130, 246, 0.2); border-color: rgba(59, 130, 246, 0.4); color: #93c5fd; }
        .wrap.dark .btn.upgrade-pts-btn { background: rgba(139, 92, 246, 0.22); border-color: rgba(167, 139, 250, 0.42); color: #ddd6fe; }
        .wrap.dark .toast { background: rgba(16, 185, 129, 0.16); color: #6ee7b7; border-color: rgba(16, 185, 129, 0.32); }
        .batch-mode-pane { display: none; flex-direction: column; gap: 7px; }
        .wrap.batch-mode .single-mode-pane { display: none; }
        .wrap.batch-mode .batch-mode-pane { display: flex; }
        .batch-slots { display: flex; flex-wrap: wrap; gap: 4px; }
        .slot-pill { font-size: 11px; font-weight: 600; padding: 3px 7px; border-radius: 7px; border: 1px solid rgba(15, 23, 42, 0.12); background: rgba(15, 23, 42, 0.04); color: #475569; cursor: pointer; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .slot-pill.g4 { border-color: rgba(14, 165, 233, 0.45); background: rgba(14, 165, 233, 0.14); color: #0369a1; }
        .slot-pill.g3 { border-color: rgba(16, 185, 129, 0.45); background: rgba(16, 185, 129, 0.14); color: #047857; }
        .slot-pill.g2 { border-color: rgba(245, 158, 11, 0.45); background: rgba(245, 158, 11, 0.15); color: #b45309; }
        .slot-pill.g1 { border-color: rgba(244, 63, 94, 0.45); background: rgba(244, 63, 94, 0.14); color: #be123c; }
        .wrap.dark .slot-pill { border-color: rgba(255, 255, 255, 0.12); background: rgba(255, 255, 255, 0.06); color: #cbd5e1; }
        .wrap.dark .slot-pill.g4 { border-color: rgba(56, 189, 248, 0.45); background: rgba(56, 189, 248, 0.16); color: #7dd3fc; }
        .wrap.dark .slot-pill.g3 { border-color: rgba(16, 185, 129, 0.45); background: rgba(16, 185, 129, 0.16); color: #6ee7b7; }
        .wrap.dark .slot-pill.g2 { border-color: rgba(245, 158, 11, 0.45); background: rgba(245, 158, 11, 0.16); color: #fcd34d; }
        .wrap.dark .slot-pill.g1 { border-color: rgba(244, 63, 94, 0.45); background: rgba(244, 63, 94, 0.16); color: #fda4af; }
        .batch-sync-bar { display: none; flex-direction: column; gap: 6px; padding: 8px; border-radius: 10px; border: 1px solid rgba(16, 185, 129, 0.4); background: rgba(16, 185, 129, 0.09); }
        .batch-sync-bar.show { display: flex; }
        .batch-sync-title { font-size: 11px; font-weight: 700; color: #047857; }
        .wrap.dark .batch-sync-title { color: #6ee7b7; }
        .batch-sync-tags { display: flex; flex-wrap: wrap; gap: 4px; }
        .sync-tag { font-size: 11px; font-weight: 600; padding: 3px 7px; border-radius: 7px; border: 1px solid currentColor; cursor: pointer; background: transparent; }
        .sync-tag.g4 { color: #0284c7; } .sync-tag.g3 { color: #059669; } .sync-tag.g2 { color: #d97706; } .sync-tag.g1 { color: #e11d48; } .sync-tag.g0 { color: #94a3b8; text-decoration: line-through; }
        .wrap.dark .sync-tag.g4 { color: #7dd3fc; } .wrap.dark .sync-tag.g3 { color: #6ee7b7; } .wrap.dark .sync-tag.g2 { color: #fcd34d; } .wrap.dark .sync-tag.g1 { color: #fda4af; }
        .batch-sync-actions { display: grid; grid-template-columns: 1fr auto; gap: 5px; }
        .batch-nav-row { display: grid; grid-template-columns: 1.4fr 1fr; gap: 5px; }
        .btn.next-batch-btn.ready { background: #10b981; border-color: #059669; color: #ffffff; }
        .wrap.dark .btn.next-batch-btn.ready { background: #10b981; border-color: #34d399; color: #052e16; }
      </style>
      <section class="wrap" role="region" aria-label="JackYun CUE 联动">
        <header class="hdr" title="点击折叠或展开">
          <span class="dot"></span>
          <span class="title">JackYun CUE</span>
          <span class="badge">1/1</span>
          <button class="icon-btn min-btn" type="button" title="折叠为胶囊">—</button>
          <button class="icon-btn close-btn" type="button" title="关闭">×</button>
        </header>
        <div class="body">
          <div class="sub"></div>
          <div class="single-mode-pane">
            <div class="prompt-box"></div>
            <div class="grid4" style="margin-top:6px;">
              <button type="button" class="btn r1" data-rate="unclear" data-grade="1">忘了</button>
              <button type="button" class="btn r2" data-rate="partial" data-grade="2">模糊</button>
              <button type="button" class="btn r3" data-rate="stable" data-grade="3">想起</button>
              <button type="button" class="btn r4" data-rate="stable" data-grade="4">秒过</button>
            </div>
            <div class="confirm-row" style="margin-top:6px;">
              <button type="button" class="btn confirm-send-btn"></button>
              <button type="button" class="btn confirm-only-btn">仅记录</button>
            </div>
            <div class="nav-row" style="margin-top:6px;">
              <button type="button" class="btn" data-nav="prev" title="切换到上一题（不自动发题）">←</button>
              <button type="button" class="btn" data-nav="skip" title="本轮稍后跳过（不自动发题）">跳过</button>
              <button type="button" class="btn" data-nav="next" title="切换到下一题（不自动发题）">→</button>
              <button type="button" class="btn send-cur" data-send-current="1">发本题给 AI</button>
            </div>
            <div class="chips" style="margin-top:6px;">
              <button type="button" class="btn chip" data-followup="grade">实质批改</button>
              <button type="button" class="btn chip" data-followup="example">通俗例子</button>
              <button type="button" class="btn chip" data-followup="pitfall">易错点</button>
            </div>
            <div class="upgrade-row" style="margin-top:6px;">
              <button type="button" class="btn upgrade-pts-btn"></button>
            </div>
          </div>
          <div class="batch-mode-pane">
            <div class="batch-slots"></div>
            <div class="batch-sync-bar">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <div class="batch-sync-title"></div>
                <button type="button" class="btn batch-delay-btn" style="padding:2px 6px;font-size:10px;white-space:nowrap;" title="切换自动同步倒计时（8秒 / 15秒 / 手动确认）">8s自动</button>
              </div>
              <div class="batch-sync-tags"></div>
              <div class="batch-sync-actions">
                <button type="button" class="btn confirm-send-btn batch-commit-btn">立即同步到 JackYun</button>
                <button type="button" class="btn batch-cancel-btn">取消</button>
              </div>
            </div>
            <div class="batch-nav-row" style="grid-template-columns: 1.2fr 0.9fr 0.8fr;">
              <button type="button" class="btn next-batch-btn">推送下一批</button>
              <button type="button" class="btn batch-continue-btn">继续下一波</button>
              <button type="button" class="btn batch-rescan-btn" title="重新扫描最新回复的评分；若 AI 漏写标签则催促补发">扫评分</button>
            </div>
          </div>
          <div class="toast" role="status"></div>
        </div>
      </section>
    `;

    syncCueHudTheme();

    const toggleMin = () => {
      cueHudMinimized = !cueHudMinimized;
      cueHudShadow.querySelector('.wrap')?.classList.toggle('min', cueHudMinimized);
    };
    cueHudShadow.querySelector('.min-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMin();
    });
    cueHudShadow.querySelector('.hdr')?.addEventListener('click', (e) => {
      if (e.target instanceof Element && e.target.closest('button')) return;
      toggleMin();
    });
    cueHudShadow.querySelector('.close-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      cueHudDismissed = true;
      cueHudPendingRate = null;
      cueHudHost?.remove();
      cueHudHost = null;
      cueHudShadow = null;
    });

    const commitPendingRate = (autoSendNext) => {
      if (!cueHudPendingRate) return;
      const { status, grade, label } = cueHudPendingRate;
      const isLast = cueHudState && Number(cueHudState.index) + 1 >= Number(cueHudState.total || 1);
      cueHudPendingRate = null;
      renderCueHudPendingRate();
      sendCueHudCommand(
        { type: 'rate', cueId: cueHudState?.cueId || '', status, grade, autoSendNext: autoSendNext && !isLast, advanceAfter: true },
        isLast ? `已记录「${label}」（本组最后一题）` : autoSendNext ? `已记录「${label}」，正在发下一题…` : `已记录「${label}」，已切到下一题`,
        autoSendNext && !isLast,
      );
    };

    // 2-step rating: 1st click selects status, 2nd click on same button (or confirm button) sends!
    cueHudShadow.querySelectorAll('[data-rate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const status = btn.getAttribute('data-rate');
        const grade = Number(btn.getAttribute('data-grade'));
        const label = String(btn.textContent || '').trim();
        if (cueHudPendingRate && cueHudPendingRate.status === status && cueHudPendingRate.grade === grade) {
          commitPendingRate(true);
          return;
        }
        cueHudPendingRate = { status, grade, label };
        renderCueHudPendingRate();
        setCueHudToast(`已选「${label}」，再点一次或点下方绿色按钮确认发送`);
      });
    });
    cueHudShadow.querySelector('.confirm-send-btn')?.addEventListener('click', () => commitPendingRate(true));
    cueHudShadow.querySelector('.confirm-only-btn')?.addEventListener('click', () => commitPendingRate(false));

    // Navigation only switches Desktop card & HUD preview — never auto-sends to ChatGPT
    cueHudShadow.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        cueHudPendingRate = null;
        renderCueHudPendingRate();
        const nav = btn.getAttribute('data-nav');
        const label = nav === 'prev' ? '上一题' : nav === 'skip' ? '稍后跳过' : '下一题';
        sendCueHudCommand(
          { type: nav, cueId: cueHudState?.cueId || '', autoSendNext: false },
          `已切换到${label}（未自动发题）`,
          false,
        );
      });
    });

    // Explicit button to send current card to ChatGPT when user wants it
    cueHudShadow.querySelector('[data-send-current]')?.addEventListener('click', () => {
      cueHudPendingRate = null;
      renderCueHudPendingRate();
      sendCueHudCommand(
        { type: 'send-current', cueId: cueHudState?.cueId || '' },
        '正在将本题发送给 ChatGPT 拆解…',
        true,
      );
    });
    const followups = {
      grade: '请重实质、不吹毛求疵地批改我刚才的口述作答：只要核心思路与主要步骤对了，允许口语化或略去次要细节，应果断给「想起(3)」或「秒过(4)」并顺手补充 1–2 句规范表述；仅当核心机制说错、漏了最关键一步或我主动要过提示才给「模糊(2)」，完全不会或答偏才给「忘了(1)」。末尾请附上：\n【建议自评】忘了(1) / 模糊(2) / 想起(3) / 秒过(4)',
      example: '这道题还是有点抽象，请举一个最直观的具体算式或生活类比（不要太长），帮我瞬间理解它在问什么。',
      pitfall: '请告诉我考场遇到这道 CUE 时最容易踩的 1–2 个坑，以及怎么一眼识别该用这个方法。',
    };
    cueHudShadow.querySelectorAll('[data-followup]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-followup');
        if (key && followups[key]) {
          void quickSendInChatGpt(followups[key]);
          setCueHudToast(`已发送追问：${btn.textContent}`);
        }
      });
    });
    cueHudShadow.querySelector('.upgrade-pts-btn')?.addEventListener('click', () => {
      if (!cueHudUpgradedPoints.length || !cueHudState?.cueId) return;
      const pts = [...cueHudUpgradedPoints];
      cueHudUpgradedPoints = [];
      renderCueHudAiSuggestions();
      sendCueHudCommand(
        { type: 'upgrade-points', cueId: cueHudState.cueId, markingPoints: pts },
        `已回传 ${pts.length} 条精炼得分点到桌面端！`,
        false,
      );
    });
    cueHudShadow.querySelector('.batch-commit-btn')?.addEventListener('click', () => {
      commitBatchSyncDraft();
    });
    cueHudShadow.querySelector('.batch-cancel-btn')?.addEventListener('click', () => {
      clearBatchSyncDraft();
      setCueHudToast('已取消本轮自动同步');
    });
    cueHudShadow.querySelector('.batch-delay-btn')?.addEventListener('click', () => {
      const choices = [8, 15, 0]; // 8s, 15s, 0 = manual only
      const curIdx = choices.indexOf(cueHudSyncDelaySec);
      cueHudSyncDelaySec = choices[(curIdx + 1) % choices.length];
      try { localStorage.setItem('jackyun_cue_sync_delay_v1', String(cueHudSyncDelaySec)); } catch { /* ignore */ }
      if (cueHudBatchDraft) {
        if (cueHudBatchTimer) { window.clearInterval(cueHudBatchTimer); cueHudBatchTimer = null; }
        if (cueHudSyncDelaySec === 0) {
          cueHudBatchDraft.paused = true;
          cueHudBatchDraft.countdown = 0;
        } else {
          cueHudBatchDraft.paused = false;
          cueHudBatchDraft.countdown = cueHudSyncDelaySec;
          startBatchCountdownTimer();
        }
        renderBatchHud();
      }
      setCueHudToast(cueHudSyncDelaySec === 0 ? '已切换为：手动点击确认后再同步' : `已切换为：${cueHudSyncDelaySec} 秒后自动同步`);
    });
    cueHudShadow.querySelector('.next-batch-btn')?.addEventListener('click', () => {
      clearBatchSyncDraft();
      sendCueHudCommand(
        { type: 'request-next-batch', aiStyle: cueHudState?.aiStyle || 'batch-qa' },
        '正在向 JackYun 请求下一批 CUE…',
        true,
      );
    });
    cueHudShadow.querySelector('.batch-continue-btn')?.addEventListener('click', () => {
      void quickSendInChatGpt('好的，请继续抛出本批剩下的题目（如果本批都考完了，直接告诉我即可）。');
      setCueHudToast('已催促 ChatGPT 继续本批提问');
    });
    cueHudShadow.querySelector('.batch-rescan-btn')?.addEventListener('click', () => {
      cueHudLastScannedReply = '';
      cueHudLastSyncedBatchSig = '';
      const found = scanChatGptCueFeedback(true);
      if (!found) {
        void quickSendInChatGpt('请补发一行本批最终评分同步标签，格式严格为：[[JY: #1=3, #2=4, ...]]');
        setCueHudToast('未检测到标签，已让 ChatGPT 补发 [[JY: ...]]');
      }
    });
    (document.documentElement || document.body).appendChild(cueHudHost);
  }

  let cueHudSuggestedGrade = 0;
  let cueHudUpgradedPoints = [];
  let cueHudLastSyncedSummary = null; // { count, items: [{ code, grade, label }], syncedAt }
  let cueHudLastScannedReply = '';
  let cueHudBatchDraft = null; // { sig, items: [{ slot, cueId, grade }], countdown, paused }
  let cueHudEditProposals = []; // [{ sig, cueId, code, reason, before, patch }]
  const dismissedEditProposalSigs = new Set();
  let cueHudBatchTimer = null;
  let cueHudLastSyncedBatchSig = '';
  let cueHudSyncDelaySec = (() => {
    try {
      const saved = Number(localStorage.getItem('jackyun_cue_sync_delay_v2'));
      if (saved === 0 || saved === 12 || saved === 20) return saved;
    } catch { /* ignore */ }
    return 12;
  })();

  function startBatchCountdownTimer() {
    if (cueHudBatchTimer) { window.clearInterval(cueHudBatchTimer); cueHudBatchTimer = null; }
    if (!cueHudBatchDraft || cueHudBatchDraft.paused || cueHudSyncDelaySec <= 0) return;
    cueHudBatchTimer = window.setInterval(() => {
      if (!cueHudBatchDraft || cueHudBatchDraft.paused) {
        if (cueHudBatchTimer) { window.clearInterval(cueHudBatchTimer); cueHudBatchTimer = null; }
        return;
      }
      cueHudBatchDraft.countdown -= 1;
      if (cueHudBatchDraft.countdown <= 0) {
        commitBatchSyncDraft();
      } else {
        renderBatchHud();
      }
    }, 1000);
  }

  const GRADE_LABELS = { 1: '忘了', 2: '模糊', 3: '想起', 4: '秒过', 0: '跳过' };

  function clearBatchSyncDraft() {
    if (cueHudBatchTimer) {
      window.clearInterval(cueHudBatchTimer);
      cueHudBatchTimer = null;
    }
    cueHudBatchDraft = null;
    renderBatchHud();
  }

  const pendingCueSkips = new Set();
  const handledSkipTags = new Set();
  const skipTagKey = item => 'jy-skip-tag:' + item.code + ':' + item.cueId;
  const cueLearningModePrompts = {
    quick: '【快速回忆】一次 3–5 张简短知识卡，先独立回忆；只检查必要定义、公式和适用条件。错了先锁首次评分，只给最小提示，不要求长讲解或新增变式。',
    feynman: '【深度费曼】每波 1–3 张，先让我用自己的话解释原理和适用条件，只追问必要遗漏，不提前剧透。根据独立表现评分。',
    weak: '【薄弱点专项】只复习本批已有薄弱卡。定位第一个概念或关系错误；提示救回不能改写首次档位，不自动出变式或新增卡。',
    exam: '【考前冲刺】知识点复习而非限时模考。保留英文考纲术语，聚焦必要定义、公式条件与易混点，先独立作答再反馈，不扩大考纲或新增题。',
  };
  const cueLearningModeRule = mode => cueLearningModePrompts[mode] || cueLearningModePrompts.feynman;
  const skipInstruction = '【暂缓规则】我明确说整张卡没学过、不重要或跳过时，输出 [[JY: 实际编号=SKIP]]，不评分、不讲解、不再提问此卡，继续其余题；部分未学先询问是否暂缓，不自动给通过。';
  async function changeBatchSkip(cueId, skip, notifyAi = false) {
    const item = cueHudState?.batchItems?.find(b => b.cueId === cueId);
    if (!item || item.ratedGrade || standaloneRatingInFlight || pendingCueSkips.has(cueId) || Boolean(item.skipped) === skip) return;
    pendingCueSkips.add(cueId);
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'CUE_QUIZ_COMMAND', payload: { type: skip ? 'batch-skip' : 'batch-unskip', cueId, code: item.code } });
      if (!resp?.ok || !resp.result?.sessionMeta) throw new Error(resp?.error || 'Mac 未确认');
      if (cueHudState?.batchItems?.some(b => b.cueId === cueId && b.code === item.code)) {
        cueHudState = { ...cueHudState, batchItems: cueHudState.batchItems.map(b => b.cueId === cueId ? { ...b, skipped: skip } : b) };
        if (cueHudBatchDraft) cueHudBatchDraft.items = cueHudBatchDraft.items.filter(b => b.cueId !== cueId);
        renderBatchHud();
        broadcastCueStateToWorkspace();
      }
      if (!skip) { try { sessionStorage.setItem(skipTagKey(item), '1'); } catch {} }
      setCueHudToast(skip ? '已暂缓今日复习，不计评分' : '已恢复为待复习');
      if (notifyAi && skip) void quickSendInChatGpt('请将 ' + item.code + ' 今日暂缓，不评分、不讲解、不再提问；继续其余未评卡。');
      return true;
    } catch (e) { setCueHudToast('暂缓操作未确认：' + e.message); return false; }
    finally { pendingCueSkips.delete(cueId); }
  }
  function parseBatchSkipCodes(text, items) {
    const codes = new Set();
    for (const tag of String(text || '').matchAll(/\[\[JY:\s*([^\]]+)\]\]/gi)) {
      for (const m of tag[1].matchAll(/(?:^|[,，;；]\s*)([BS]\d+-\d+)\s*=\s*SKIP(?=\s*(?:[,，;；]|$))/gi)) codes.add(m[1].toUpperCase());
    }
    return items.filter(b => codes.has(String(b.code).toUpperCase()));
  }

  let standaloneRatingInFlight = false;
  const standaloneRatingReceipts = new Map();
  function directRatingReceipt(item) {
    const key = String(item.code || '') + ':' + item.cueId + ':' + item.grade + ':' + JSON.stringify(item.pointRecall||null) + ':' + (item.manualNonce || '');
    if (!standaloneRatingReceipts.has(key)) {
      if (standaloneRatingReceipts.size > 250) standaloneRatingReceipts.delete(standaloneRatingReceipts.keys().next().value);
      standaloneRatingReceipts.set(key, {reviewId:'companion:'+crypto.randomUUID(), reviewedAt:new Date().toISOString()});
    }
    return standaloneRatingReceipts.get(key);
  }
  async function commitStandaloneRatings(draftItems, valid, sig) {
    if (standaloneRatingInFlight) return;
    standaloneRatingInFlight = true;
    const batch = cueHudState?.batchItems?.map(b => b.code + ':' + b.cueId).join(',');
    try {
      const ratings = valid.map(r => ({ ...r, ...directRatingReceipt(draftItems.find(it=>it.cueId===r.cueId) || r) }));
      const resp = await chrome.runtime.sendMessage({ type:'CUE_DIRECT_RATE', payload:{ ratings } });
      if (!resp?.ok) throw new Error(resp?.error || 'Mac 未确认');
      const ack = new Set(resp.result?.acknowledged || []);
      const confirmed = valid.filter(r => ack.has(r.cueId));
      if (cueHudState?.batchItems?.map(b=>b.code+':'+b.cueId).join(',') !== batch) return;
      const rm = new Map(confirmed.map(r=>[r.cueId,r]));
      cueHudState = { ...cueHudState, batchItems: cueHudState.batchItems.map(b => {
        const r=rm.get(b.cueId);
        return r ? {...b,ratedGrade:r.grade,hitPoints:r.hitPoints || [],missedPoints:r.missedPoints || [],pointRecall:r.pointRecall} : b;
      }) };
      if (cueHudBatchDraft) {
        cueHudBatchDraft.items = cueHudBatchDraft.items.filter(it => rm.get(it.cueId)?.grade !== it.grade);
        if (!cueHudBatchDraft.items.length) clearBatchSyncDraft();
      }
      if (confirmed.length) {
        cueHudLastSyncedSummary = {count:confirmed.length,syncedAt:Date.now(),items:draftItems.filter(it=>ack.has(it.cueId)).map(it=>({code:it.code,grade:it.grade,label:({1:'忘了',2:'模糊',3:'想起',4:'秒过'})[it.grade]}))};
        void chrome.runtime.sendMessage({ type:'CUE_QUIZ_SYNC_STATE', payload:{batchItems:cueHudState.batchItems} }).catch(()=>{});
      }
      if (confirmed.length === valid.length) {
        cueHudLastSyncedBatchSig = sig;
        setCueHudToast('已确认写入 '+confirmed.length+' 张评分');
      } else setCueHudToast('部分评分未确认，请点击同步重试；未确认卡不计完成');
    } catch(e) { setCueHudToast('评分尚未写入：'+e.message+'。已保留待同步记录'); }
    finally { standaloneRatingInFlight = false; renderBatchHud(); broadcastCueStateToWorkspace(); }
  }

  function commitBatchSyncDraft() {
    if (!cueHudBatchDraft) return;
    const draftItems = Array.isArray(cueHudBatchDraft.items) ? [...cueHudBatchDraft.items] : [];
    const valid = draftItems
      .filter((it) => it.grade >= 1 && it.grade <= 4 && !pendingCueSkips.has(it.cueId) && !cueHudState?.batchItems?.find(b => b.cueId === it.cueId)?.skipped)
      .map((it) => ({
        cueId: it.cueId,
        grade: it.grade,
        status: it.grade === 1 ? 'unclear' : it.grade === 2 ? 'partial' : 'stable',
        ...(it.note ? { note: it.note } : {}),
        ...(it.correction ? { correction: true, expectedGrade: cueHudState?.batchItems?.find(b=>b.cueId===it.cueId)?.ratedGrade } : {}),
        ...(it.pointRecall ? {pointRecall:it.pointRecall} : {}),
        hitPoints: Array.isArray(it.hitPoints) ? it.hitPoints : [],
        missedPoints: Array.isArray(it.missedPoints) ? it.missedPoints : [],
      }));
    const sig = cueHudBatchDraft.sig;
    const isStandalone = Boolean(cueHudState?.isStandalone);
    if (isStandalone && valid.length) { void commitStandaloneRatings(draftItems, valid, sig); return; }
    cueHudLastSyncedBatchSig = sig;
    clearBatchSyncDraft();
    if (!valid.length) return;
    // Optimistically update local batchItems so pills & marking-point checklist reflect synced grades immediately
    if (cueHudState && Array.isArray(cueHudState.batchItems)) {
      const rm = new Map(valid.map((v) => [v.cueId, v]));
      cueHudState = {
        ...cueHudState,
        batchItems: cueHudState.batchItems.map((it) => {
          const matched = rm.get(it.cueId);
          if (!matched) return it;
          const totalPts = Array.isArray(it.markingPoints) ? it.markingPoints.length : 0;
          const defaultAllHit = totalPts > 0 && matched.grade === 4 && !matched.hitPoints?.length && !matched.missedPoints?.length
            ? Array.from({ length: totalPts }, (_, idx) => idx + 1)
            : undefined;
          return {
            ...it,
            ratedGrade: matched.grade,
            hitPoints: matched.hitPoints?.length ? matched.hitPoints : defaultAllHit || [],
            missedPoints: matched.missedPoints || [],
            pointRecall:matched.pointRecall,
          };
        }),
      };
      renderBatchHud();
    }
    const GRADE_NAMES = { 1: '忘了', 2: '模糊', 3: '想起', 4: '秒过' };
    cueHudLastSyncedSummary = {
      count: valid.length,
      items: draftItems.filter((it) => it.grade >= 1 && it.grade <= 4).map((it) => ({
        code: it.code || `#${it.slot}`,
        grade: it.grade,
        label: GRADE_NAMES[it.grade] || '',
      })),
      syncedAt: Date.now(),
    };
    sendCueHudCommand(
      { type: 'batch-rate', ratings: valid },
      `✓ 已同步 ${valid.length} 题评分到 JackYun`,
      false,
    );
    broadcastCueStateToWorkspace();
  }

  function syncFloatingHudOverlap() {
    if (!cueHudHost) return;
    // Always hide legacy floating HUD on chatgpt.com (replaced by the docked JackYun Platform workspace)
    cueHudHost.style.display = host === 'chatgpt.com' ? 'none' : '';
  }

  function broadcastCueStateToWorkspace() {
    syncFloatingHudOverlap();
    try {
      window.dispatchEvent(new CustomEvent('jy-cue-state-sync', {
        detail: {
          state: cueHudState,
          draft: cueHudBatchDraft ? { ...cueHudBatchDraft, items: cueHudBatchDraft.items.map((x) => ({ ...x })) } : null,
          editProposals: cueHudEditProposals.map((p) => ({ ...p, patch: { ...p.patch }, before: { ...p.before } })),
          syncDelaySec: cueHudSyncDelaySec,
          lastSynced: cueHudLastSyncedSummary,
        },
      }));
    } catch { /* ignore */ }
  }

  function syncPendingPatchCountToDesktop() {
    try {
      chrome.runtime.sendMessage({
        type: 'CUE_QUIZ_SYNC_STATE',
        payload: { pendingPatchCount: cueHudEditProposals.length },
      })?.catch?.(() => {});
    } catch {}
  }

  if (host === 'chatgpt.com') {
    window.addEventListener('jy-workspace-toggle', () => {
      syncFloatingHudOverlap();
      broadcastCueStateToWorkspace();
    });
    window.addEventListener('jy-cue-action', (ev) => {
      const d = ev?.detail || {};
      if (d.action === 'commit') commitBatchSyncDraft();
      else if (d.action === 'skip-slot' && d.cueId) void changeBatchSkip(d.cueId, true, true);
      else if (d.action === 'restore-slot' && d.cueId) void changeBatchSkip(d.cueId, false);
      else if (d.action === 'cancel') { clearBatchSyncDraft(); setCueHudToast('已取消本轮自动同步'); }
      else if (d.action === 'confirm-edit-proposal' && d.sig) {
        const prop = cueHudEditProposals.find((p) => p.sig === d.sig);
        if (!prop) return;
        chrome.runtime.sendMessage({
          type: 'CUE_APPLY_PATCH',
          payload: { cueId: prop.cueId, code: prop.code, patch: prop.patch, reason: prop.reason },
        }, (res) => {
          if (chrome.runtime.lastError || !res?.ok) {
            setCueHudToast(`修改 ${prop.code} 失败：${res?.error || '请确认 JackYun Desktop 运行中'}`);
            return;
          }
          dismissedEditProposalSigs.add(prop.sig);
          cueHudEditProposals = cueHudEditProposals.filter((p) => p.sig !== prop.sig);
          if (cueHudState && Array.isArray(cueHudState.batchItems)) {
            cueHudState = {
              ...cueHudState,
              batchItems: cueHudState.batchItems.map((it) =>
                it.cueId === prop.cueId
                  ? {
                      ...it,
                      ...(prop.patch.prompt ? { prompt: prop.patch.prompt } : {}),
                      ...(prop.patch.answer ? { answer: prop.patch.answer } : {}),
                      ...(Array.isArray(prop.patch.markingPoints) && prop.patch.markingPoints.length
                        ? { markingPoints: prop.patch.markingPoints }
                        : {}),
                    }
                  : it
              ),
            };
          }
          syncPendingPatchCountToDesktop();
          renderBatchHud();
          setCueHudToast(`✓ 已确认更新 ${prop.code} 到 JackYun 题库`);
        });
      } else if (d.action === 'dismiss-edit-proposal' && d.sig) {
        dismissedEditProposalSigs.add(d.sig);
        cueHudEditProposals = cueHudEditProposals.filter((p) => p.sig !== d.sig);
        syncPendingPatchCountToDesktop();
        renderBatchHud();
        setCueHudToast('已忽略该修改建议');
      }
      else if (d.action === 'cycle-delay') {
        const choices = [12, 20, 0];
        const curIdx = choices.indexOf(cueHudSyncDelaySec);
        cueHudSyncDelaySec = choices[(curIdx + 1) % choices.length];
        try { localStorage.setItem('jackyun_cue_sync_delay_v2', String(cueHudSyncDelaySec)); } catch { /* ignore */ }
        if (cueHudBatchDraft) {
          if (cueHudBatchTimer) { window.clearInterval(cueHudBatchTimer); cueHudBatchTimer = null; }
          if (cueHudSyncDelaySec === 0) { cueHudBatchDraft.paused = true; cueHudBatchDraft.countdown = 0; }
          else { cueHudBatchDraft.paused = false; cueHudBatchDraft.countdown = cueHudSyncDelaySec; startBatchCountdownTimer(); }
        }
        renderBatchHud();
      } else if (d.action === 'clear-slot-grade' && d.cueId) {
        if (cueHudBatchDraft && Array.isArray(cueHudBatchDraft.items)) {
          cueHudBatchDraft.items = cueHudBatchDraft.items.filter((it) => it.cueId !== d.cueId);
          if (cueHudBatchDraft.items.length === 0) cueHudBatchDraft = null;
        }
        if (cueHudState && Array.isArray(cueHudState.batchItems)) {
          const item = cueHudState.batchItems.find((b) => b.cueId === d.cueId);
          if (item) {
            cueHudState = {
              ...cueHudState,
              batchItems: cueHudState.batchItems.map((b) => {
                if (b.cueId !== d.cueId) return b;
                const copy = { ...b };
                delete copy.ratedGrade;
                delete copy.hitPoints;
                delete copy.missedPoints;
                delete copy.pointRecall;
                return copy;
              }),
            };
            renderBatchHud();
            if (!cueHudState.isStandalone) {
              sendCueHudCommand({ type: 'clear-rating', cueId: d.cueId }, `已重置 ${item.code || `#${item.slot}`} 为未评`, false);
            }
          }
        }
      } else if (d.action === 'edit-slot-grade' && d.cueId) {
        // Allow user to edit/override ANY card's grade even AFTER it was auto-confirmed!
        if (cueHudState && Array.isArray(cueHudState.batchItems)) {
          const item = cueHudState.batchItems.find((b) => b.cueId === d.cueId);
          if (item && !item.skipped && !pendingCueSkips.has(item.cueId)) {
            const order = [4, 3, 2, 1];
            const cur = Number(item.ratedGrade) || 0;
            const nextGrade = cur ? order[(order.indexOf(cur) + 1) % order.length] : 3;
            const nextStatus = nextGrade === 1 ? 'unclear' : nextGrade === 2 ? 'partial' : 'stable';
            if (cueHudState.isStandalone) {
              if (standaloneRatingInFlight) { setCueHudToast('正在确认评分，请稍候'); return; }
              const updated = {...item,grade:nextGrade,hitPoints:nextGrade===4?(item.markingPoints||[]).map((_,i)=>i+1):[],missedPoints:[],pointRecall:undefined,manual:true,correction:Boolean(cur),manualNonce:String(Date.now())};
              const remaining = (cueHudBatchDraft?.items || []).filter(b=>b.cueId!==item.cueId);
              cueHudBatchDraft = {sig:'manual:'+Date.now(),items:[...remaining,updated],countdown:0,paused:true};
              commitBatchSyncDraft();
              return;
            }
            cueHudState = {
              ...cueHudState,
              batchItems: cueHudState.batchItems.map((b) => (b.cueId === d.cueId ? { ...b, ratedGrade: nextGrade } : b)),
            };
            // Keep any active draft in sync so clicking a card never conflicts with pending draft grades
            if (cueHudBatchDraft && Array.isArray(cueHudBatchDraft.items)) {
              cueHudBatchDraft.items = cueHudBatchDraft.items.map((it) => (it.cueId === d.cueId ? { ...it, grade: nextGrade } : it));
            }
            renderBatchHud();
            const ratingPayload = [{ cueId: d.cueId, grade: nextGrade, status: nextStatus, correction: Boolean(cur), hitPoints: nextGrade === 4 ? (item.markingPoints || []).map((_,i)=>i+1) : [], missedPoints: [] }];
            sendCueHudCommand({ type: 'batch-rate', ratings: ratingPayload }, `正在同步改档：${item.code || `#${item.slot}`} → ${GRADE_LABELS[nextGrade]}`, false);
          }
        }
      } else if (d.action === 'cycle-tag' && cueHudBatchDraft) {
        const entry = cueHudBatchDraft.items.find((it) => Number(it.slot) === Number(d.slot));
        if (entry) {
          if (cueHudBatchTimer) { window.clearInterval(cueHudBatchTimer); cueHudBatchTimer = null; }
          cueHudBatchDraft.paused = true;
          const order = [4, 3, 2, 1, 0];
          entry.grade = order[(order.indexOf(entry.grade) + 1) % order.length];
          renderBatchHud();
        }
      } else if (d.action === 'next-batch') {
        // Auto-commit any unclicked pending ratings FIRST and give Desktop 350ms to persist them
        // BEFORE requesting the next batch so Desktop never re-picks the just-finished cards!
        const hadDraft = Boolean(cueHudBatchDraft && cueHudBatchDraft.items?.length);
        if (hadDraft) commitBatchSyncDraft();
        const fireNext = () => {
          sendCueHudCommand({ type: 'request-next-batch', aiStyle: cueHudState?.aiStyle || 'feynman' }, '正在请求下一批全新 CUE…', true);
        };
        if (hadDraft) window.setTimeout(fireNext, 350);
        else fireNext();
      } else if (d.action === 'continue') {
        if (cueHudBatchDraft && cueHudBatchDraft.items?.length) commitBatchSyncDraft();
        const unrated = Array.isArray(cueHudState?.batchItems)
          ? cueHudState.batchItems.filter((b) => !b.skipped && !pendingCueSkips.has(b.cueId) && !(b.ratedGrade >= 1 && b.ratedGrade <= 4))
          : [];
        if (unrated.length > 0) {
          const lines = unrated.map((item) => {
            const code = item.code || `#${item.slot}`;
            const head = `[${code}] [${item.subjectName || '未分类'}${item.unit ? ' · ' + item.unit : ''}] ${item.prompt || ''}`;
            const mps = Array.isArray(item.markingPoints) && item.markingPoints.length
              ? `\n   关键得分点（保密·按 M1/M2… 编号核对）：${item.markingPoints.slice(0, 6).map((p, idx) => `M${idx + 1}:${p}`).join(' | ')}`
              : '';
            return head + mps;
          });
          const sampleCode = unrated[0].code || `#${unrated[0].slot}`;
          const msg = [
            `【JackYun AI 主导复习 · 继续本批剩余 ${unrated.length} 题】`,
            '请继续按我们的费曼引导规则向我提问以下尚未定分的题目（不要剧透答案）：',
            '三色采分点必须逐点区分：M+ 独立答出（含无信息的中立澄清），M~ 给出实际提示后自己答出/不熟练，M- 经尝试和提示仍不能答出或只重复你给出的答案。三类互斥，未核实不标红；输出全部三类，空类用 0（如 [[JY: 实际编号=C|M+1|M~2|M-3]]，无红点写 M-0）。提示后答出不算首次独立成功，但不得标红；若先发过评分，核对原话及后续提示完成情况，用 JY_CORRECT 更新采分点且不虚增独立档位。',
          skipInstruction,
            '如果我指出首次评分有误，核对首次原话后用 [[JY_CORRECT: 实际编号=A|M+1,2]] 更正原评分；教学后复测只在正文说明，不再次输出 JY 或 JY_CORRECT。',
            cueLearningModeRule(cueHudState?.learningMode),
            '1. **英文学科必须保留英文提问 & 讲错必给英文考场表达**：凡是英文原题/A-Level 学科，发问必须保留英文题干或核心英文术语（可附简短中文辅助，严禁纯中文发问）；讲解错题/定义时必须给「中文原理解释 + 英文考场标准定义/答案 + 核心英文关键词」。',
            '2. **逐句核对原话 + OWTE 意译得分 + 区分未学内容**：严禁把我说对的观点反诬为“误区”；除严格定义题外，只要大白话逻辑等价即算 `M+`；若我明确说某点「老师没教/没学过」，属于未学内容，询问是否暂缓而非自动定分。',
            '3. **多轮苏格拉底追问（不急着判死刑）**：我用语音转文字作答，若疑似识别错字、没说全、或只差半步，可无剧透连续追问 1–3 轮帮我自己想出，未定分前不输出 `[[JY: ...]]`。',
            '4. **严格明确的 A/B/C/D 评分标准（提示救回不算对 + 用户指定档位绝对优先）**：A=首次独立全对无提示无概念错；B=无概念错且未靠你给公式/思路提示，仅漏说1个次要细节经中立追问自己补全；C=概念混淆/选错方向，或**经你给公式/原理提示才改对**（提示救回的得分点必须记入 `M~`，绝不算 `M+`、绝不给 B/满分！）；D=不会/方向全错。**只要我明确说「这题给我评 A/B/C/D」，无条件以我为准**！',
            '5. **讲透再刹车 & CUE 修改提案**：有错漏时先按讲解前表现锁分并写 `[[JY: ' + sampleCode + '=C(错因)|M+1|M-2]]`，对照原话讲透（含英文考场标准表达与关键词）后停住等我确认再进下一题。若发现 CUE 题目/答案/采分点本身有误、太死板或含未学超纲点，先说明原因再附 `[[JY_EDIT: ' + sampleCode + ' | prompt=新题干 | answer=新答案 | points=点1; 点2 | reason=原因]]`（需我二次确认才入库）。',
            '',
            '--- 本批剩余未评 CUE 题库（参考答案先保密）---',
            lines.join('\n\n'),
          ].join('\n');
          void quickSendInChatGpt(msg);
        } else {
          void quickSendInChatGpt('本批卡片均已评分或暂缓，请结束本批，不要再次提问暂缓卡。');
        }
      } else if (d.action === 'ask-slot' && (d.code || d.slot)) {
        const label = d.code || `#${d.slot}`;
        const matched = Array.isArray(cueHudState?.batchItems)
          ? cueHudState.batchItems.find((b) => (b.code && b.code === d.code) || Number(b.slot) === Number(d.slot))
          : null;
        const promptHint = matched?.prompt ? `（${matched.prompt}）` : '';
        void quickSendInChatGpt(`请单独讲一下 ${label}${promptHint}，我想再确认一下它的核心要点。`);
      } else if (d.action === 'rescan') {
        cueHudLastScannedReply = '';
        cueHudLastSyncedBatchSig = '';
        const scanResult = scanChatGptCueFeedback(true);
        if (scanResult === 'already-synced') {
          setCueHudToast('已扫描最新 [[JY: ...]] 标签，当前所有评分均已同步 ✓');
        } else if (!scanResult) {
          const sampleCode = cueHudState?.batchItems?.[0]?.code || 'B1-1';
          const sampleCode2 = cueHudState?.batchItems?.[1]?.code || 'B1-2';
          void quickSendInChatGpt(`请补发一行本批最终评分同步标签，严格使用字母档位（A=秒过/B=想起/C=模糊/D=忘了）和唯一编号格式：[[JY: ${sampleCode}=B, ${sampleCode2}=A]]`);
        }
      } else if (d.action === 'send-chat' && typeof d.text === 'string' && d.text.trim()) {
        if (cueHudBatchDraft && cueHudBatchDraft.items?.length) commitBatchSyncDraft();
        void quickSendInChatGpt(d.text.trim());
      } else if (d.action === 'finish-session') {
        // Auto-commit any pending unclicked ratings BEFORE finishing & saving the session!
        if (cueHudBatchDraft && cueHudBatchDraft.items?.length) commitBatchSyncDraft();
        if (cueHudState?.isStandalone) {
          if (standaloneRatingInFlight || cueHudBatchDraft?.items?.length) { setCueHudToast('还有待确认评分，请同步后再结束'); return; }
          chrome.runtime.sendMessage({ type:'CUE_QUIZ_SYNC_STATE', payload:{active:false} }).then(resp=>{
            if (!resp?.ok) throw new Error(resp?.error || 'Mac 未确认');
            cueHudState=null; cueHudLastSyncedSummary=null;
            broadcastCueStateToWorkspace(); setCueHudToast('本批已结束，进度已保存');
          }).catch(e=>setCueHudToast('结束未确认：'+e.message));
        } else {
          sendCueHudCommand({ type: 'finish-session' }, '正在通知桌面端打卡保存本轮记录…', false);
          cueHudState = null;
          broadcastCueStateToWorkspace();
        }
      } else if (d.action === 'start-standalone-batch' && Array.isArray(d.cues) && d.cues.length > 0) {
        if (standaloneRatingInFlight || cueHudBatchDraft?.items?.length) { setCueHudToast('还有待确认评分，请先同步'); return; }
        const picked = d.cues.slice(0, 10);
        const batchNum = (Number(localStorage.getItem('jackyun_standalone_batch_seq') || '0') || 0) + 1;
        try { localStorage.setItem('jackyun_standalone_batch_seq', String(batchNum)); } catch { /* ignore */ }
        const batchItems = picked.map((c, i) => ({
          slot: i + 1,
          code: `S${batchNum}-${i + 1}`,
          cueId: c.id,
          subjectName: c.subjectName || '',
          unit: c.unit || '',
          prompt: c.prompt || '',
          ...(c.subtitle ? { subtitle: c.subtitle } : {}),
          ...(c.answer ? { answer: c.answer } : {}),
          ...(Array.isArray(c.markingPoints) && c.markingPoints.length ? { markingPoints: c.markingPoints.slice(0, 6) } : {}),
        }));
        const cardsBlock = picked.map((c, i) => {
          const code = `S${batchNum}-${i + 1}`;
          const lines = [`[${code}] [${c.subjectName || '未分类'}${c.unit ? ' · ' + c.unit : ''}] ${c.prompt}`];
          if (c.subtitle) lines.push(`   补充：${c.subtitle}`);
          if (c.answer) lines.push(`   参考答案（保密）：${c.answer}`);
          if (Array.isArray(c.markingPoints) && c.markingPoints.length) {
            lines.push(`   关键得分点（保密·按 M1/M2… 编号核对）：${c.markingPoints.slice(0, 6).map((p, idx) => `M${idx + 1}:${p}`).join(' | ')}`);
          }
          if (Array.isArray(c.weakPoints) && c.weakPoints.length) lines.push(`   上次易错提醒（保密）：${c.weakPoints.join('；')}`);
          return lines.join('\n');
        }).join('\n\n');
        const promptText = [
          `【JackYun AI 主导 CUE 复习 · 直连批次 S${batchNum}（共 ${picked.length} 题）】`,
          '目标是帮我**真正搞懂并考场拿满分**，不是机械走过场。不需要角色扮演，保持自然、像靠谱私教一样的直接交流。',
          '',
          '【1. 英文学科必须双语提问（严禁把英文题翻成纯中文问！）】：',
          '- 凡是英文原题或 A-Level / IAL 学科（如 Computer Science / Physics / Math / IELTS），**提问时必须保留英文原题干或关键英文专业术语**（例如 `Developer interface`、`Query processor`、`Referential integrity`、`UNIQUE constraint`），可在下面附 1 句简短中文辅助理解，**严禁把定义题或专业术语全部翻成中文问**！',
          '- 每道题给出具体场景/前提条件，明确指出要我回答哪 1–2 个具体点，绝不剧透答案或得分点原文。短概念题每波 2–3 题，难题/推导题每波 1–2 题。',
          '',
          '【2. 认真核对原话 · OWTE 意译得分 · 区分「老师没教/超纲」与「遗忘」】：',
          '- **严禁曲解或反诬我原话**：评分和讲解前必须逐字核对我刚才说的内容，我已经答对的观点（例如我已明确说出「减少冗余不一定查询更快」）绝不能反过来写成“你的误区”！',
          '- **真实考场 OWTE 原则**：除明确要求 `Define / 严格定义` 的题需要关键术语准确外，其余解释/原理题**只要我用大白话说出等价核心逻辑即算命中 `M+`**，次要半句只做考场加分提醒不死板判 `✗`。',
          '- **未学/超纲内容不扣分**：如果我明确说某个知识点或符号「老师没教 / 我们没学过」（如 `ON UPDATE CASCADE`、扩展符号），这属于尚未教授的内容而非遗忘，先确认是否暂缓，不自动给通过；也可用下方 `[[JY_EDIT: ...]]` 提议把超纲点移出或标为选学。',
          '- 我用语音转文字作答，若方向对、只差半步或疑似识别错字，**可无剧透连续追问/引导 1–3 轮**帮我自己悟出，未定分前不输出 `[[JY: ...]]`。',
          '',
          '【3. 讲透再刹车（英文题必须同时给英文考场标准表达 + 关键词）】：',
          '- 只要本轮有任意一题没拿到 A（答错/混淆/漏关键点）：',
          '  ① 先按讲解前独立表现锁分并写入 `[[JY: ...]]`；',
          '  ② **先对照我的原话点名哪里错了/漏了什么**（不冷冰冰只甩评分标准）；',
          '  ③ **英文学科必须同时给：中文白话原理解释 + 英文考场标准定义/标准答案（Mark Scheme 级别可直接照写）+ 核心英文关键词 + 1 个例子 + 1 句口诀**；',
          '  ④ **【硬性刹车】凡本轮有需讲解的错漏，本条回复必须在此停住**，问我「明白了吗？」等我确认后再抛下一组新题。',
          '',
          '【4. 严格明确的 A / B / C / D 四档评分标准（绝不与题面得分混用 · 提示救回不算对）】：',
          '- **【铁律 · 提示救回 ≠ 独立掌握】**：凡是我**先选错/答错概念、靠你给出公式/原理/思路提示后才改对的得分点**，一律算独立作答失败，**必须记入 `M~` 纳入后续间隔复习，严禁标为 `M+` 或给满分**！只要核心点是靠提示改对的，最高只能评 **C（模糊）**，**严禁评 B 或 A**！',
          '- **A（秒过）**：首次独立回答即命中全部核心得分点（100% 或仅极微小表述差异），无须追问、无提示、无概念错误；',
          '- **B（想起）**：**没有任何概念错误、也未靠你给公式/思路提示**，仅首次表达漏说 1 个次要细节，经一句中立追问（如“还有补充吗？”）自己补全，或首次独立命中 ≥ 75% 核心得分点；',
          '- **C（模糊）**：首次独立只答对部分（约 30%–70%）、存在概念混淆/选错方向，或**先答错后经你给出提示才改对**（改对的点记 `M~`）；',
          '- **D（忘了）**：完全答不上来 / 方向全错 / 直接说“不会”，需你完整从零讲解。',
          '- **【最高铁律 · 用户指定档位绝对优先】**：只要我明确说「这题给我评 A / B / C / D」或「我觉得这题算秒过/想起/模糊/忘了」，**无条件以我指定的档位为准**，立刻按我要求的档位输出 `[[JY: ...]]`！',
          `每轮只要有**刚刚最终定分**的题，就在回复最后一行用本批唯一编号（S${batchNum}-1..S${batchNum}-${picked.length}）写入同步标签（仍在追问未定分则不写）：`,
          `[[JY: S${batchNum}-1=A|M+1,2,3|M~0|M-0, S${batchNum}-2=C(混淆实际与最大静摩擦)|M+1|M~2|M-3]]`,
          '',
          '【5. 发现 CUE 题目/答案/采分点本身有误或过于死板时（提议修改 · 需我二次确认）】：',
          '- 如果讨论中发现某张 CUE 题干有歧义、参考答案有误/过时、或采分点不合理，先在正文跟我聊清楚问题与修改建议；',
          '- 并在回复末尾附上修改提案标签（只写需要改的字段，采分点用英文分号 `;` 隔开），右侧工作台会弹出**二次确认对比卡片**，等我点同意后才会写入题库：',
          `[[JY_EDIT: S${batchNum}-1 | prompt=改进后的题干 | answer=改进后的参考答案 | points=采分点1; 采分点2; 采分点3 | reason=修改原因]]`,
          '',
          '三色采分点必须逐点区分：M+ 独立答出（含无信息的中立澄清），M~ 给出实际提示后自己答出/不熟练，M- 经尝试和提示仍不能答出或只重复你给出的答案。三类互斥，未核实不标红；输出全部三类，空类用 0（如 [[JY: 实际编号=C|M+1|M~2|M-3]]，无红点写 M-0）。提示后答出不算首次独立成功，但不得标红；若先发过评分，核对原话及后续提示完成情况，用 JY_CORRECT 更新采分点且不虚增独立档位。',
          skipInstruction,
          '如果首次评分有误，核对首次原话后用 [[JY_CORRECT: 实际编号=A|M+1,2]] 更正；教学后复测只在正文说明，不再次输出评分标签。',
          cueLearningModeRule(d.learningMode),
          '以上模式只改变提问节奏与选卡范围；与长讲解规则冲突时，以先独立尝试、最小必要提示、明确请求才完整讲解为准；同一张卡首次评分不得因提示后成功而提高。',
          '--- 本批 CUE 题库（参考答案先保密）---',
          cardsBlock,
          '',
          '请按上面规范，清晰地向我发起第一波提问！',
        ].join('\n');
        const previousState = cueHudState;
        cueHudState = {
          active: true,
          isStandalone: true,
          learningMode: Object.hasOwn(cueLearningModePrompts,d.learningMode) ? d.learningMode : 'feynman',
          learningPlan:d.learningPlan,
          sessionMode: 'ai-batch',
          aiStyle: 'feynman',
          cueId: picked[0].id,
          subjectName: picked[0].subjectName || '今日到期复习',
          unit: picked[0].unit || `${picked.length} 题`,
          index: 0,
          total: picked.length,
          batchItems,
          remainingCount: Math.max(0, Number(d.totalDue || picked.length) - picked.length),
          updatedAt: Date.now(),
        };
        ensureChatGptCueHud();
        renderBatchHud();
        // Sync standalone batch to JackYun Desktop so right-hand /float/feynman mirrors it immediately
        try {
          chrome.runtime.sendMessage({
            type: 'CUE_QUIZ_SYNC_STATE',
            payload: {
              active: true,
              sessionMode: 'ai-batch',
              batchNumber: batchNum,
              learningMode:cueHudState.learningMode,
              learningPlan:cueHudState.learningPlan || null,
              subjectName: cueHudState.subjectName,
              unit: cueHudState.unit,
              batchItems,
              activeCodes: batchItems.slice(0, 2).map((b) => b.code),
              remainingCount: cueHudState.remainingCount,
            },
          }).then(resp => {
            if (!resp?.ok || !resp.result?.sessionMeta?.active) throw new Error(resp?.error || 'Mac 未确认批次');
            void quickSendInChatGpt(promptText);
          }).catch(e => {
            cueHudState = previousState; renderBatchHud(); broadcastCueStateToWorkspace();
            setCueHudToast('未能开始复习：'+e.message);
          });
        } catch(e) { cueHudState=previousState; renderBatchHud(); setCueHudToast('未能开始复习'); }
      } else if (d.action === 'pull-state') {
        broadcastCueStateToWorkspace();
      }
    });
  }

  function renderBatchHud() {
    broadcastCueStateToWorkspace();
    if (!cueHudShadow || !cueHudState) return;
    const isBatch = cueHudState.sessionMode === 'ai-batch' && Array.isArray(cueHudState.batchItems) && cueHudState.batchItems.length > 0;
    const wrap = cueHudShadow.querySelector('.wrap');
    if (wrap) wrap.classList.toggle('batch-mode', isBatch);
    if (!isBatch) return;

    const items = cueHudState.batchItems;
    const ratedCount = items.filter((it) => it.ratedGrade >= 1 && it.ratedGrade <= 4).length;
    const skippedCount = items.filter(it => it.skipped).length;
    const badge = cueHudShadow.querySelector('.badge');
    if (badge) badge.textContent = `${ratedCount}/${items.length}`;
    const titleEl = cueHudShadow.querySelector('.title');
    if (titleEl) titleEl.textContent = 'JackYun AI 主导';

    const slotsEl = cueHudShadow.querySelector('.batch-slots');
    if (slotsEl) {
      slotsEl.textContent = '';
      for (const item of items) {
        const g = item.ratedGrade || 0;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `slot-pill${g ? ` g${g}` : ''}`;
        btn.title = `#${item.slot}${item.isRetry ? ' [错题回炉]' : ''} ${item.prompt || ''}${g ? ` (${GRADE_LABELS[g]})` : ' (待评 · 点击向 AI 提问此题)'}`;
        btn.textContent = `#${item.slot}${item.isRetry ? '↻' : ''}${g ? ` ${GRADE_LABELS[g]}` : ''}`;
        btn.addEventListener('click', () => {
          void quickSendInChatGpt(`请单独讲一下 #${item.slot}，我想再确认一下它的核心要点。`);
          setCueHudToast(`已向 ChatGPT 追问 #${item.slot}`);
        });
        slotsEl.appendChild(btn);
      }
    }

    const nextBtn = cueHudShadow.querySelector('.next-batch-btn');
    if (nextBtn) {
      const rem = Number(cueHudState.remainingCount) || 0;
      const allDone = ratedCount + skippedCount >= items.length;
      nextBtn.classList.toggle('ready', allDone);
      nextBtn.textContent = allDone
        ? (rem > 0 ? `推送下一批（剩 ${rem} 题）` : '推送下一批')
        : (rem > 0 ? `换下一批（剩 ${rem} 题）` : '推送下一批');
    }

    const syncBar = cueHudShadow.querySelector('.batch-sync-bar');
    const syncTitle = cueHudShadow.querySelector('.batch-sync-title');
    const syncTags = cueHudShadow.querySelector('.batch-sync-tags');
    const delayBtn = cueHudShadow.querySelector('.batch-delay-btn');
    if (delayBtn) delayBtn.textContent = cueHudSyncDelaySec === 0 ? '手动确认' : `${cueHudSyncDelaySec}s自动`;
    if (!syncBar || !syncTitle || !syncTags) return;

    if (!cueHudBatchDraft || !cueHudBatchDraft.items.length) {
      syncBar.classList.remove('show');
      return;
    }
    syncBar.classList.add('show');
    syncTitle.textContent = cueHudSyncDelaySec === 0
      ? `识别到 ${cueHudBatchDraft.items.length} 题评分 · 点标签可改档，确认后同步`
      : cueHudBatchDraft.paused
        ? `已暂停倒计时 · 点击标签改档后点下方同步`
        : `识别到 ${cueHudBatchDraft.items.length} 题评分 · ${cueHudBatchDraft.countdown}s 后自动同步（点标签可改）`;
    syncTags.textContent = '';
    for (const entry of cueHudBatchDraft.items) {
      const tag = document.createElement('button');
      tag.type = 'button';
      tag.className = `sync-tag g${entry.grade}`;
      tag.textContent = `#${entry.slot} ${GRADE_LABELS[entry.grade]}`;
      tag.title = '点击切换评分档位（秒过→想起→模糊→忘了→跳过）';
      tag.addEventListener('click', () => {
        if (!cueHudBatchDraft) return;
        // Pause auto-sync countdown when user starts editing
        if (cueHudBatchTimer) {
          window.clearInterval(cueHudBatchTimer);
          cueHudBatchTimer = null;
        }
        cueHudBatchDraft.paused = true;
        const order = [4, 3, 2, 1, 0];
        const nextIdx = (order.indexOf(entry.grade) + 1) % order.length;
        entry.grade = order[nextIdx];
        renderBatchHud();
      });
      syncTags.appendChild(tag);
    }
  }

  function renderCueHudAiSuggestions() {
    if (!cueHudShadow) return;
    cueHudShadow.querySelectorAll('[data-rate]').forEach((btn) => {
      const g = Number(btn.getAttribute('data-grade'));
      btn.classList.toggle('suggested', cueHudSuggestedGrade > 0 && g === cueHudSuggestedGrade);
    });
    const row = cueHudShadow.querySelector('.upgrade-row');
    const upBtn = cueHudShadow.querySelector('.upgrade-pts-btn');
    if (row && upBtn) {
      if (cueHudUpgradedPoints.length > 0) {
        upBtn.textContent = `一键升级本卡得分点（${cueHudUpgradedPoints.length} 条）`;
        row.classList.add('show');
      } else {
        row.classList.remove('show');
      }
    }
  }

  function parseBatchRatingsFromText(text, batchItems) {
    const parsed = [];
    const seenCueIds = new Set();
    const parseNums = (raw) =>
      String(raw || '')
        .split(/[,，、\s]+/)
        .map((n) => Number(n.replace(/^M/i, '')))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 12);
    const pushItem = (matchedItem, grade, note = '', mpTail = '', isExplicitLetter = false) => {
      if (!matchedItem || !matchedItem.cueId || matchedItem.skipped || pendingCueSkips.has(matchedItem.cueId) || seenCueIds.has(matchedItem.cueId) || !(grade >= 1 && grade <= 4)) return;
      seenCueIds.add(matchedItem.cueId);
      const cleanNote = String(note || '').trim().slice(0, 80);
      const hitMatch = String(mpTail || '').match(/\|\s*M\+([0-9,，、M\s]+)/i);
      const missMatch = String(mpTail || '').match(/\|\s*M-([0-9,，、M\s]+)/i);
      const hintMatch = String(mpTail || '').match(/\|\s*M[~～]([0-9,，、M\s]+)/i);
      let hitPoints = hitMatch ? parseNums(hitMatch[1]) : [];
      let missedPoints = missMatch ? parseNums(missMatch[1]) : [];
      const totalPts = Array.isArray(matchedItem.markingPoints) ? matchedItem.markingPoints.length : 0;
      let normalizedGrade = grade;
      let pointRecall;
      if (hintMatch && totalPts > 0) {
        const valid=ns=>[...new Set(ns.filter(n=>n<=totalPts))].sort((a,b)=>a-b);
        missedPoints=valid(missedPoints);
        const hinted=valid(parseNums(hintMatch[1])).filter(n=>!missedPoints.includes(n));
        hitPoints=valid(hitPoints).filter(n=>!missedPoints.includes(n)&&!hinted.includes(n));
        pointRecall={total:totalPts,independent:hitPoints,hinted,missed:missedPoints};
        if(missedPoints.length===totalPts) normalizedGrade=1;
        else if(hinted.length||missedPoints.length) normalizedGrade=hitPoints.length||hinted.length?2:Math.min(2,grade);
      }
      if (totalPts > 0) {
        // Only apply raw-mark confusion guards for LEGACY numeric ratings (1-4).
        // When ChatGPT outputs an explicit letter grade (A/B/C/D) — e.g. user override or out-of-syllabus pass —
        // ALWAYS respect the letter grade verbatim without downgrading!
        if (!isExplicitLetter && !pointRecall) {
          // Guard 1: If 100% of marking points were hit with 0 missed (e.g. 2/2 or 1/1),
          // ChatGPT often wrote the raw mark count (=2 or =1) instead of FSRS grade 4.
          if (missedPoints.length === 0 && hitPoints.length >= totalPts && normalizedGrade < 3) {
            normalizedGrade = 4;
          }
          // Guard 2: If marking points were missed (e.g. 4/6 where ChatGPT wrote =4 for 4 marks),
          // it cannot be grade 4 ("秒过"). Clamp cleanly by hit ratio.
          if (missedPoints.length > 0 && normalizedGrade === 4) {
            const ratio = hitPoints.length / totalPts;
            normalizedGrade = ratio >= 0.65 ? 3 : hitPoints.length > 0 ? 2 : 1;
          }
        }
        if (normalizedGrade === 4 && !pointRecall && !hitPoints.length && !missedPoints.length) {
          hitPoints = Array.from({ length: totalPts }, (_, idx) => idx + 1);
        }
      }
      parsed.push({
        slot: matchedItem.slot,
        code: matchedItem.code || `#${matchedItem.slot}`,
        cueId: matchedItem.cueId,
        grade: normalizedGrade,
        ...(cleanNote ? { note: cleanNote } : {}),
        ...(pointRecall ? {pointRecall} : {}),
        ...(hitPoints.length ? { hitPoints } : {}),
        ...(missedPoints.length ? { missedPoints } : {}),
      });
    };
    const toGrade = (rawVal) => {
      const v = String(rawVal || '').trim().toUpperCase();
      if (v === 'D' || v === '1' || v === '忘了' || v === 'AGAIN') return 1;
      if (v === 'C' || v === '2' || v === '模糊' || v === 'HARD') return 2;
      if (v === 'A' || v === '4' || v === '秒过' || v === 'EASY') return 4;
      return 3; // B / 3 / 想起 / GOOD
    };

    // Tier 1: explicit [[JY: ...]] protocol — supports A/B/C/D (preferred) & legacy 1-4: B5-1=A|M+1,2 or B5-2=C(错因)|M+1|M-2
    const normalizedText = String(text || '')
      .replace(/【【/g, '[[')
      .replace(/】】/g, ']]')
      .replace(/[–—−]/g, '-');
    const jyMatches = [...normalizedText.matchAll(/\[\[\s*JY(_CORRECT)?\s*[:：]([^\]]+)\]\]/gi)];
    for (const lastJy of jyMatches.reverse()) {
      // Collapse line-breaks inside [[JY: ...]] (e.g. "B3-\n12=A" -> "B3-12=A") so wrapped codes never fail to match
      const seg = lastJy[2]
        .replace(/[*`]/g, '')
        .replace(/\r?\n/g, ' ')
        .replace(/([BS]\d+)\s*-\s*(\d+)/gi, '$1-$2');
      // 1a. Match unique batch codes like B5-1=A|M+1,2,3 or S2-3=C(错因)|M+1|M-2
      for (const m of seg.matchAll(/([BS]\d+-\d+)\s*[=:：]\s*(A|B|C|D|1|2|3|4|忘了|模糊|想起|秒过|AGAIN|HARD|GOOD|EASY)(?:\s*[（(]([^)）]{1,60})[)）])?((?:\s*\|\s*M[+~～-][0-9,，、M\s]+)*)/gi)) {
        const token = m[1].toUpperCase();
        const matched = batchItems.find((b) => String(b.code || '').toUpperCase() === token);
        const isLetter = !/^[1-4]$/.test(String(m[2] || '').trim());
        if (matched) pushItem(matched, toGrade(m[2]), m[3] || '', m[4] || '', isLetter);
      }
      // 1b. If no unique batch code matched, allow legacy #1=A|M+1|M-2 format
      if (parsed.length === 0) {
        for (const m of seg.matchAll(/#(\d+)\s*[=:：]\s*(A|B|C|D|1|2|3|4|忘了|模糊|想起|秒过|AGAIN|HARD|GOOD|EASY)(?:\s*[（(]([^)）]{1,60})[)）])?((?:\s*\|\s*M[+~～-][0-9,，、M\s]+)*)/gi)) {
          const slot = Number(m[1]);
          const matched = batchItems.find((b) => Number(b.slot) === slot);
          const isLetter = !/^[1-4]$/.test(String(m[2] || '').trim());
          if (matched) pushItem(matched, toGrade(m[2]), m[3] || '', m[4] || '', isLetter);
        }
      }
          }
    if (jyMatches.length) {
      parsed._hadExplicitJy = true;
      const prose = normalizedText.replace(/\[\[\s*JY(?:_CORRECT)?\s*[:：][^\]]+\]\]/gi,'');
      for (const entry of parsed) {
        const direct = jyMatches.some(m => m[1] && m[2].toUpperCase().replace(/\s+/g,'').includes(entry.code.toUpperCase()+'='));
        const correction = /(?:已修正|更正|纠正|改判|修正本次|重新评定|误判|评分有误|误评|改为|改成|correct(?:ed|ion)|misgrad)/i.test(prose);
        const retest = /(?:复测|重测|复练|回炉|教学后重答|retest|after teaching)/i.test(prose);
        const targeted = parsed.length === 1 || prose.toUpperCase().includes(entry.code.toUpperCase());
        entry.correction = direct || (correction && targeted && !retest);
        entry.retest = !entry.correction && retest && targeted;
      }
      return parsed;
    }

    // Tier 2: fallback for ChatGPT headings / tables like "B5-2 — 4/4" or "#2 — 4/4"
    for (const m of text.matchAll(/([BS]\d+-\d+)(?:[^#\n]{0,20}?)\b([1-4])\s*\/\s*4\b/gi)) {
      const token = m[1].toUpperCase();
      const matched = batchItems.find((b) => String(b.code || '').toUpperCase() === token);
      if (matched) pushItem(matched, Number(m[2]));
    }
    if (parsed.length === 0) {
      for (const m of text.matchAll(/#(\d+)(?:[^#]{0,18}?)\b([1-4])\s*\/\s*4\b/g)) {
        const matched = batchItems.find((b) => Number(b.slot) === Number(m[1]));
        if (matched) pushItem(matched, Number(m[2]));
      }
    }
    if (parsed.length === 0) {
      for (const m of text.matchAll(/#(\d+)\s*[—–\-:：|\s]{1,6}(忘了|模糊|想起|秒过)/g)) {
        const matched = batchItems.find((b) => Number(b.slot) === Number(m[1]));
        if (matched) pushItem(matched, toGrade(m[2]));
      }
    }
    return parsed.filter((p) => {
      const existing = batchItems.find((b) => b.cueId === p.cueId);
      return !existing || Number(existing.ratedGrade || 0) !== p.grade;
    });
  }

  function parseCueEditProposalsFromText(text, batchItems) {
    if (!text || !Array.isArray(batchItems) || !batchItems.length) return [];
    const norm = String(text || '')
      .replace(/【【/g, '[[')
      .replace(/】】/g, ']]')
      .replace(/[–—−]/g, '-');
    const out = [];
    for (const m of norm.matchAll(/\[\[\s*JY_EDIT\s*[:：]([^\]]+)\]\]/gi)) {
      const body = String(m[1] || '').trim();
      const parts = body.split('|').map((s) => s.trim()).filter(Boolean);
      if (parts.length < 2) continue;
      const rawCode = parts[0].replace(/[*`]/g, '').trim().toUpperCase();
      const matched = batchItems.find(
        (b) => String(b.code || '').toUpperCase() === rawCode || `#${b.slot}` === rawCode,
      );
      if (!matched || !matched.cueId) continue;
      const patch = {};
      let reason = '';
      for (const seg of parts.slice(1)) {
        const eqIdx = seg.search(/[=:：]/);
        if (eqIdx <= 0) continue;
        const k = seg.slice(0, eqIdx).trim().toLowerCase();
        const v = seg.slice(eqIdx + 1).trim();
        if (!v) continue;
        if (k === 'prompt' || k === 'question' || k === '题干') patch.prompt = v.slice(0, 1200);
        else if (k === 'answer' || k === '参考答案' || k === '答案') patch.answer = v.slice(0, 4000);
        else if (k === 'subtitle' || k === '补充') patch.subtitle = v.slice(0, 400);
        else if (k === 'points' || k === 'markingpoints' || k === 'mp' || k === '采分点' || k === '得分点') {
          const pts = v.split(/[;；\n]+/).map((s) => s.replace(/^M\d+[:：.\s]*/i, '').trim()).filter(Boolean).slice(0, 10);
          if (pts.length) patch.markingPoints = pts;
        } else if (k === 'reason' || k === '原因' || k === '说明') {
          reason = v.slice(0, 180);
        }
      }
      if (!patch.prompt && !patch.answer && !patch.subtitle && !(patch.markingPoints && patch.markingPoints.length)) continue;
      const sig = `${matched.cueId}:${JSON.stringify(patch)}`;
      if (dismissedEditProposalSigs.has(sig)) continue;
      out.push({
        sig,
        cueId: matched.cueId,
        code: matched.code || `#${matched.slot}`,
        reason: reason || 'ChatGPT 建议优化该 CUE 内容',
        before: {
          prompt: matched.prompt || '',
          answer: matched.answer || '',
          markingPoints: Array.isArray(matched.markingPoints) ? matched.markingPoints : [],
        },
        patch,
      });
    }
    return out;
  }

  function prettifySyncTagsInChatGpt() {
    if (host !== 'chatgpt.com') return;
    const nodes = document.querySelectorAll(
      '[data-message-author-role="assistant"] p, [data-message-author-role="assistant"] li, '
      + '[data-turn-role="assistant"] p, [data-turn-role="assistant"] li, '
      + 'article[data-turn="assistant"] p, article[data-turn="assistant"] li'
    );
    for (const el of nodes) {
      if (el.dataset.jySyncBeautified === '1') continue;
      const txt = el.textContent || '';
      const hasSync = /\[\[\s*JY\s*[:：][^\]]+\]\]/i.test(txt);
      const hasEdit = /\[\[\s*JY_EDIT\s*[:：][^\]]+\]\]/i.test(txt);
      if (!hasSync && !hasEdit) continue;
      el.dataset.jySyncBeautified = '1';
      el.dataset.jyRawSyncText = txt;
      const cleaned = txt
        .replace(/\[\[\s*JY_EDIT\s*[:：][^\]]+\]\]/gi, '')
        .replace(/\[\[\s*JY\s*[:：][^\]]+\]\]/gi, '')
        .trim();
      el.textContent = '';
      if (cleaned) {
        const span = document.createElement('span');
        span.textContent = cleaned + ' ';
        el.appendChild(span);
      }
      if (hasSync) {
        const badge = document.createElement('span');
        badge.setAttribute('data-jy-sync-pill', '1');
        badge.title = 'JackYun 评分与得分点同步标记（点击查看原始记录）';
        badge.style.cssText =
          'display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:500;' +
          'border:1px solid rgba(16,185,129,0.28);background:rgba(16,185,129,0.10);color:#059669;cursor:pointer;vertical-align:middle;margin-right:4px;';
        badge.textContent = '✓ 已同步 JackYun';
        badge.addEventListener('click', () => {
          badge.textContent = badge.textContent === '✓ 已同步 JackYun' ? (el.dataset.jyRawSyncText || '✓ 已同步 JackYun') : '✓ 已同步 JackYun';
        });
        el.appendChild(badge);
      }
      if (hasEdit) {
        const eBadge = document.createElement('span');
        eBadge.setAttribute('data-jy-edit-pill', '1');
        eBadge.title = 'AI 已生成 CUE 修改建议，请在右侧 JackYun 面板二次确认';
        eBadge.style.cssText =
          'display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;' +
          'border:1px solid rgba(245,158,11,0.35);background:rgba(245,158,11,0.12);color:#d97706;cursor:pointer;vertical-align:middle;';
        eBadge.textContent = '✎ 已生成 CUE 修改提案（待右侧确认）';
        el.appendChild(eBadge);
      }
    }
  }

  function findLatestNonUserJyTagInDom() {
    const root = document.querySelector('main, [data-app-shell-main-pane]') || document.body;
    if (!root) return '';
    const candidates = [...root.querySelectorAll('p, li, code, pre, div[data-jy-raw-sync-text], span[data-jy-raw-sync-text]')];
    let lastTag = '';
    for (const el of candidates) {
      if (el.closest('[data-message-author-role="user"], [data-turn-role="user"], article[data-turn="user"], #jackyun-chatgpt-cue-hud, #jackyun-ai-automation-overlay, form, [data-composer-body]')) {
        continue;
      }
      const raw = el.getAttribute('data-jy-raw-sync-text') || el.textContent || '';
      if (!/\[\[\s*JY\s*[:：][^\]]+\]\]/i.test(raw)) continue;
      // Skip our own instruction prompt if echoed
      if (raw.includes('严格使用字母档位') || raw.includes('唯一编号格式')) continue;
      const matches = [...raw.matchAll(/\[\[\s*JY\s*[:：][^\]]+\]\]/gi)];
      if (matches.length) lastTag = matches.at(-1)[0];
    }
    return lastTag;
  }

  function latestChatGptAssistantTexts() {
    // Query all known assistant turn containers so ChatGPT DOM changes never hide [[JY: ...]]
    const direct = dedupeNestedElements([
      ...document.querySelectorAll(
        '[data-message-author-role="assistant"], [data-turn-role="assistant"], article[data-turn="assistant"], [data-message-role="assistant"]'
      ),
    ]);
    const pool = direct.length ? direct : assistantResponses();
    const list = pool.slice(-4).map((el) => {
      const base = cleanElementText(el);
      const rawTags = [...el.querySelectorAll('[data-jy-raw-sync-text]')].map((n) => n.getAttribute('data-jy-raw-sync-text') || '').join('\n');
      return rawTags ? `${base}\n${rawTags}` : base;
    }).filter(Boolean);
    const domJy = findLatestNonUserJyTagInDom();
    if (domJy && !list.some((t) => t.includes(domJy))) {
      list.push(domJy);
    }
    return list;
  }

  let lastSyncedActiveCodesSig = '';
  function syncActiveWaveCodesToDesktop(text) {
    if (!cueHudState?.active || !Array.isArray(cueHudState.batchItems) || cueHudState.batchItems.length === 0) return;
    const validCodes = new Set(cueHudState.batchItems.map((b) => String(b.code || '').toUpperCase()).filter(Boolean));
    if (validCodes.size === 0) return;
    // Strip [[JY: ...]] sync lines before detecting which questions ChatGPT is currently asking
    const prose = String(text || '').replace(/\[\[\s*JY\s*:[^\]]+\]\]/gi, '');
    const mentioned = [];
    for (const m of prose.matchAll(/\b([BS]\d+-\d+)\b/gi)) {
      const code = m[1].toUpperCase();
      if (validCodes.has(code) && !mentioned.includes(code)) mentioned.push(code);
    }
    if (mentioned.length === 0) return;
    // If ChatGPT both graded older cards AND introduced new unrated cards, focus the unrated wave
    const unratedMentioned = mentioned.filter((code) => {
      const item = cueHudState.batchItems.find((b) => String(b.code || '').toUpperCase() === code);
      return item && !(item.ratedGrade >= 1 && item.ratedGrade <= 4);
    });
    const activeCodes = (unratedMentioned.length > 0 ? unratedMentioned : mentioned).slice(0, 6);
    const sig = activeCodes.join(',');
    if (sig === lastSyncedActiveCodesSig) return;
    lastSyncedActiveCodesSig = sig;
    try {
      chrome.runtime.sendMessage({
        type: 'CUE_QUIZ_SYNC_STATE',
        payload: { activeCodes },
      })?.catch?.(() => {});
    } catch {}
  }

  function scanChatGptCueFeedback(force = false) {
    if (host !== 'chatgpt.com' || !cueHudState?.active) return false;
    const texts = latestChatGptAssistantTexts();
    if (!texts.length) return false;
    // Prefer the most recent assistant message that actually contains [[JY: ...]], otherwise the very latest message
    const textWithJy = [...texts].reverse().find((t) => /\[\[\s*JY(?:_CORRECT)?\s*[:：][^\]]+\]\]/i.test(t));
    const text = textWithJy || texts.at(-1) || '';
    if (!text) return false;
    // Do not rewrite streaming assistant DOM or claim that an unconfirmed tag is synced.
    syncActiveWaveCodesToDesktop(texts.at(-1) || text);
    const scanKey = text + '\n' + (cueHudState.batchItems||[]).map(b=>b.code+':'+b.cueId+':'+(b.ratedGrade||0)).join(',');
    if (!force && scanKey === cueHudLastScannedReply) return false;
    cueHudLastScannedReply = scanKey;

    // 0. AI-Batch Mode: parse [[JY_EDIT: ...]] CUE patch proposals (2-step confirmation) AND [[JY: ...]] ratings
    if (cueHudState.sessionMode === 'ai-batch' && Array.isArray(cueHudState.batchItems) && cueHudState.batchItems.length > 0) {
      for (const item of parseBatchSkipCodes(texts.at(-1) || text, cueHudState.batchItems)) {
        const key = item.code + ':' + item.cueId;
        if (!handledSkipTags.has(key) && !sessionStorage.getItem(skipTagKey(item))) {
          handledSkipTags.add(key);
          if (!item.skipped && !item.ratedGrade) void changeBatchSkip(item.cueId, true).then(ok => { if (!ok) handledSkipTags.delete(key); });
        }
      }
      const combinedForEdits = texts.join('\n');
      const foundEdits = parseCueEditProposalsFromText(combinedForEdits, cueHudState.batchItems);
      if (foundEdits.length > 0) {
        const existingSigs = new Set(cueHudEditProposals.map((p) => p.sig));
        let addedAny = false;
        for (const prop of foundEdits) {
          if (!existingSigs.has(prop.sig)) {
            cueHudEditProposals = [...cueHudEditProposals.filter((p) => p.cueId !== prop.cueId), prop];
            addedAny = true;
          }
        }
        if (addedAny) {
          syncPendingPatchCountToDesktop();
          renderBatchHud();
        }
      }
      // Scan ALL recent assistant messages in chronological order so Wave 1 + Wave 2 + Wave 3 grades
      // are NEVER lost when a new wave arrives; later messages override earlier grades for the same cueId.
      const mergedMap = new Map();
      let hadAnyExplicitJy = false;
      for (const msgText of texts) {
        const one = parseBatchRatingsFromText(msgText, cueHudState.batchItems);
        if (one._hadExplicitJy) hadAnyExplicitJy = true;
        for (const entry of one) {
          mergedMap.set(entry.cueId, entry);
        }
      }
      // Also preserve any unclicked pending draft items that are not overwritten by newer grades
      if (cueHudBatchDraft && Array.isArray(cueHudBatchDraft.items)) {
        for (const oldEntry of cueHudBatchDraft.items) {
          if (oldEntry.manual || !mergedMap.has(oldEntry.cueId)) {
            const existing = cueHudState.batchItems.find((b) => b.cueId === oldEntry.cueId);
            if (existing && !existing.skipped && !pendingCueSkips.has(existing.cueId) && Number(existing.ratedGrade || 0) !== oldEntry.grade) {
              mergedMap.set(oldEntry.cueId, oldEntry);
            }
          }
        }
      }
      const parsed = Array.from(mergedMap.values()).filter(p => {
        const current = cueHudState.batchItems.find(b=>b.cueId===p.cueId);
        // An explicit correction of the original assessment is not another practice attempt.
        // Ignore ordinary recaps/retakes; never let old tags replay over a confirmed correction.
        return current && !current.skipped && !p.retest && (!current.ratedGrade || p.manual || (p.correction && (Number(current.ratedGrade) !== p.grade || (p.pointRecall && JSON.stringify(p.pointRecall)!==JSON.stringify(current.pointRecall))))) && !pendingCueSkips.has(p.cueId);
      }).sort((a,b)=>Number(a.slot)-Number(b.slot));
      if (parsed.length > 0) {
        // Dedupe strictly by actual grade/marking-point content (NEVER by text.length, which changes every second while streaming!)
        const sig = parsed
          .map((p) => `${p.cueId}=${p.grade}:${(p.hitPoints || []).join('.')}:${(p.missedPoints || []).join('.')}:${p.pointRecall?JSON.stringify(p.pointRecall):'legacy'}`)
          .sort()
          .join(',');
        if (force || (sig !== cueHudLastSyncedBatchSig && (!cueHudBatchDraft || cueHudBatchDraft.sig !== sig))) {
          cueHudBatchDraft = {
            sig,
            items: parsed,
            countdown: 0,
            paused: false,
          };
          // Auto-commit straight to JackYun silently — user can click any card in the list anytime to override its grade
          commitBatchSyncDraft();
          return true;
        }
      }
      if (hadAnyExplicitJy) return 'already-synced';
      return false;
    }

    // 1. Parse 【建议自评】... (1/2/3/4 or 忘了/模糊/想起/秒过)
    let nextGrade = 0;
    const gradeMatch = text.match(/【\s*建议自评\s*】[^\n]{0,40}/);
    if (gradeMatch) {
      const seg = gradeMatch[0];
      if (/[（(]?\s*1\s*[)）]?|忘了/.test(seg)) nextGrade = 1;
      else if (/[（(]?\s*2\s*[)）]?|模糊/.test(seg)) nextGrade = 2;
      else if (/[（(]?\s*4\s*[)）]?|秒过/.test(seg)) nextGrade = 4;
      else if (/[（(]?\s*3\s*[)）]?|想起/.test(seg)) nextGrade = 3;
    }
    if (nextGrade > 0) cueHudSuggestedGrade = nextGrade;

    // 2. Parse 【建议升级得分点】 bullet lines
    const upIdx = text.search(/【\s*建议升级得分点\s*】/);
    if (upIdx >= 0) {
      const after = text.slice(upIdx).replace(/^【\s*建议升级得分点\s*】[:：\s]*/, '');
      const lines = after.split(/\r?\n/).map((l) => l.trim());
      const pts = [];
      for (const line of lines) {
        if (!line) { if (pts.length) break; continue; }
        if (/^【/.test(line)) break;
        const m = line.match(/^(?:[-•*]|\d+[.)、])\s*(.+)$/);
        if (m && m[1].trim().length >= 3) {
          pts.push(m[1].trim().slice(0, 220));
          if (pts.length >= 6) break;
        } else if (pts.length) {
          break;
        }
      }
      if (pts.length > 0) cueHudUpgradedPoints = pts;
    }
    renderCueHudAiSuggestions();
  }

  function showChatGptCueHud(meta, toast) {
    if (host !== 'chatgpt.com' || !meta?.active) return;
    const prevState = cueHudState;
    const isIncomingBatch = meta.sessionMode === 'ai-batch' && Array.isArray(meta.batchItems) && meta.batchItems.length > 0;
    const isSameBatch = Boolean(
      isIncomingBatch
      && prevState?.sessionMode === 'ai-batch'
      && Array.isArray(prevState.batchItems)
      && prevState.batchItems.length === meta.batchItems.length
      && prevState.batchItems.every((it, idx) => it.cueId === meta.batchItems[idx]?.cueId && it.code === meta.batchItems[idx]?.code),
    );
    // CRITICAL: In ai-batch mode, MERGE local ratedGrade/hitPoints/missedPoints instead of letting
    // Desktop poll responses wipe out local grades or destroy an active pending score draft!
    let nextState = { ...meta, isStandalone: /^S\d/.test(meta.batchItems?.[0]?.code || '') };
    if (isSameBatch) {
      const prevMap = new Map(prevState.batchItems.map((b) => [b.cueId, b]));
      nextState = {
        ...meta,
        isStandalone: prevState.isStandalone || /^S\d/.test(meta.batchItems[0]?.code || ''),
        batchItems: meta.batchItems.map((incoming) => {
          const prev = prevMap.get(incoming.cueId);
          if (!prev) return incoming;
          const hasIncomingGrade = incoming.ratedGrade >= 1 && incoming.ratedGrade <= 4;
          const hasPrevGrade = prev.ratedGrade >= 1 && prev.ratedGrade <= 4;
          return {
            ...incoming,
            ratedGrade: incoming.skipped ? undefined : (hasIncomingGrade ? incoming.ratedGrade : (hasPrevGrade ? prev.ratedGrade : incoming.ratedGrade)),
            pointRecall: incoming.pointRecall || (hasIncomingGrade && incoming.ratedGrade!==prev.ratedGrade ? undefined : prev.pointRecall),
            hitPoints: Array.isArray(incoming.hitPoints) ? incoming.hitPoints : (hasIncomingGrade && incoming.ratedGrade !== prev.ratedGrade ? [] : prev.hitPoints),
            missedPoints: Array.isArray(incoming.missedPoints) ? incoming.missedPoints : (hasIncomingGrade && incoming.ratedGrade !== prev.ratedGrade ? [] : prev.missedPoints),
          };
        }),
      };
    }
    const changedCard = Boolean(
      prevState
      && !isSameBatch
      && (prevState.cueId !== meta.cueId || prevState.sessionMode !== meta.sessionMode),
    );
    cueHudDismissed = false;
    cueHudState = nextState;
    ensureChatGptCueHud();
    if (!cueHudShadow) return;
    if (changedCard) {
      cueHudPendingRate = null;
      cueHudSuggestedGrade = 0;
      cueHudUpgradedPoints = [];
      clearBatchSyncDraft();
      renderCueHudPendingRate();
      renderCueHudAiSuggestions();
    }
    const isBatch = meta.sessionMode === 'ai-batch' && Array.isArray(meta.batchItems) && meta.batchItems.length > 0;
    const titleEl = cueHudShadow.querySelector('.title');
    if (titleEl) titleEl.textContent = isBatch ? 'JackYun AI 主导' : 'JackYun CUE';
    const badge = cueHudShadow.querySelector('.badge');
    if (badge && !isBatch) badge.textContent = `${(Number(meta.index) || 0) + 1}/${Math.max(1, Number(meta.total) || 1)}`;
    const sub = cueHudShadow.querySelector('.sub');
    if (sub) sub.textContent = [meta.subjectName, meta.unit].filter(Boolean).join(' · ') || 'JackYun Desktop 实时联动中';
    const box = cueHudShadow.querySelector('.prompt-box');
    if (box) box.textContent = meta.cardPrompt || '等待推送下一张 CUE…';
    renderBatchHud();
    if (toast) setCueHudToast(toast);
  }

  // Lightweight live poll while on supported pages so Desktop CUE quiz & Web AI relay respond in ~1-2s
  if (host === 'chatgpt.com') {
    const pollBridge = () => {
      if (document.hidden) return;
      try {
        scanChatGptCueFeedback();
        chrome.runtime.sendMessage({ type: 'CUE_QUIZ_PULL' }).then((resp) => {
          const meta = resp?.result?.sessionMeta;
          if (meta?.active && !cueHudDismissed) {
            if (
              !cueHudState
              || cueHudState.cueId !== meta.cueId
              || cueHudState.index !== meta.index
              || cueHudState.total !== meta.total
              || cueHudState.sessionMode !== meta.sessionMode
              || cueHudState.updatedAt !== meta.updatedAt
            ) {
              const isBatch = meta.sessionMode === 'ai-batch';
              const syncToast = cueHudState && !isBatch && cueHudState.cueId !== meta.cueId
                ? `已同步桌面端进度：第 ${(Number(meta.index) || 0) + 1}/${Math.max(1, Number(meta.total) || 1)} 题`
                : '';
              showChatGptCueHud(meta, syncToast);
            }
          } else if (meta && !meta.active && cueHudHost && !cueHudState?.isStandalone) {
            // Do NOT destroy an active standalone ChatGPT session when Desktop Schedule isn't open!
            cueHudHost.remove();
            cueHudHost = null;
            cueHudShadow = null;
            cueHudState = null;
          }
        }).catch(() => {});
      } catch { /* ignore extension reload */ }
    };
    window.setTimeout(pollBridge, 500);
    window.setInterval(pollBridge, 1200);
  }

  // Trigger Web AI relay pull on any supported study/AI page while visible
  const pollWebAiRelay = () => {
    if (document.hidden) return;
    try {
      chrome.runtime.sendMessage({ type: 'WEB_AI_PULL' }).catch(() => {});
    } catch { /* ignore extension reload */ }
  };
  window.setTimeout(pollWebAiRelay, 800);
  window.setInterval(pollWebAiRelay, 2200);
})();
