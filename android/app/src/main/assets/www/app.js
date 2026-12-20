(() => {
  'use strict';

  const STORAGE_KEY = 'jackyun_android_state_v1';
  const GITHUB_REPO = 'YunfanShi/JackYun';
  const GITHUB_BRANCH = 'main';
  const CURRENT_VERSION = '0.4.5';

  const bridge = window.JackYunAndroid || null;

  function loadState() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {}
    return {
      cards: [
        {
          id: 'demo-1',
          front: '什么是 FSRS 间隔重复算法？',
          back: 'Free Spaced Repetition Scheduler：基于记忆稳定性与可提取性，在遗忘临界点前安排复习，提高长期记忆效率。',
          tag: '入门',
          intervalDays: 1,
          ease: 2.5,
          dueAt: Date.now(),
        },
      ],
      tasks: [
        { id: 'task-1', title: '体验 JackYun Android 离线工作台', priority: 'high', done: false, createdAt: Date.now() },
        { id: 'task-2', title: '前往「插件」标签从 GitHub 安装官方插件', priority: 'normal', done: false, createdAt: Date.now() },
      ],
      notes: [
        {
          id: 'note-1',
          title: '欢迎使用 JackYun Android',
          body: '# 欢迎使用 JackYun Android\n\n- 离线模式下支持 CUE 记忆卡、任务、笔记、番茄钟、AI 助手与 GitHub 插件。\n- 在「连接」页输入局域网或自托管 JackYun Web 地址即可直连完整工作台。',
          updatedAt: Date.now(),
        },
      ],
      focusMinutesToday: 0,
      aiConfig: { baseUrl: '', model: 'gpt-4o-mini', apiKey: '' },
      aiMessages: [{ role: 'assistant', content: '你好！我是 JackYun AI 助手。点击右上角「接口配置」可连接局域网 Ollama 或任意 OpenAI 兼容模型。' }],
      installedPlugins: {},
      serverUrl: bridge ? bridge.getServerUrl() : '',
    };
  }

  let state = loadState();
  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {}
  }

  function toast(msg) {
    if (bridge && typeof bridge.showToast === 'function') {
      bridge.showToast(String(msg));
    } else {
      console.log('[JackYun]', msg);
    }
  }

  function notify(title, body) {
    if (bridge && typeof bridge.showNotification === 'function') {
      bridge.showNotification(title, body);
    } else {
      toast(`${title}: ${body}`);
    }
  }

  function compareSemver(a, b) {
    const pa = String(a || '0.0.0').replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b || '0.0.0').replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    }
    return 0;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Navigation
  function switchTab(tab) {
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.dataset.view === tab));
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    if (tab === 'dashboard') renderDashboard();
    if (tab === 'cue') renderCue();
    if (tab === 'tasks') renderTasks();
    if (tab === 'notes') renderNotes();
    if (tab === 'ai') renderAi();
    if (tab === 'plugins' && !pluginCatalogLoaded) loadGitHubPlugins();
    if (tab === 'settings') renderSettings();
  }

  document.getElementById('bottomNav').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (btn) switchTab(btn.dataset.tab);
  });

  document.querySelectorAll('[data-jump]').forEach((el) => {
    el.addEventListener('click', () => switchTab(el.dataset.jump));
  });

  document.getElementById('quickSyncBtn').addEventListener('click', () => switchTab('settings'));

  // 1. Dashboard
  function renderDashboard() {
    const now = Date.now();
    const dueCount = state.cards.filter((c) => (c.dueAt || 0) <= now).length;
    const openTasks = state.tasks.filter((t) => !t.done).length;
    document.getElementById('statCueDue').textContent = String(dueCount);
    document.getElementById('statTasksOpen').textContent = String(openTasks);
    document.getElementById('statNotesCount').textContent = String(state.notes.length);
    document.getElementById('statFocusMins').textContent = `${state.focusMinutesToday || 0}m`;

    const hour = new Date().getHours();
    const greet = hour < 12 ? '早上好，开启高效学习' : hour < 18 ? '下午好，保持专注节奏' : '晚上好，回顾今日收获';
    document.getElementById('greetingTitle').textContent = greet;
  }

  // 2. CUE Flashcards
  let flippedCardId = null;
  document.getElementById('addCardToggleBtn').addEventListener('click', () => {
    document.getElementById('addCardForm').classList.toggle('hidden');
  });
  document.getElementById('cancelCardBtn').addEventListener('click', () => {
    document.getElementById('addCardForm').classList.add('hidden');
  });
  document.getElementById('addCardForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const front = document.getElementById('cardFrontInput').value.trim();
    const back = document.getElementById('cardBackInput').value.trim();
    const tag = document.getElementById('cardTagInput').value.trim() || '默认';
    if (!front || !back) return;
    state.cards.unshift({
      id: `card-${Date.now()}`,
      front,
      back,
      tag,
      intervalDays: 1,
      ease: 2.5,
      dueAt: Date.now(),
    });
    saveState();
    e.target.reset();
    document.getElementById('addCardForm').classList.add('hidden');
    renderCue();
    renderDashboard();
    toast('卡片已保存');
  });

  function rateCard(cardId, rating) {
    const card = state.cards.find((c) => c.id === cardId);
    if (!card) return;
    const dayMs = 86400 * 1000;
    if (rating === 1) {
      card.intervalDays = 0.01;
      card.ease = Math.max(1.3, (card.ease || 2.5) - 0.2);
      card.dueAt = Date.now() + 10 * 60 * 1000;
    } else if (rating === 2) {
      card.intervalDays = Math.max(1, Math.round((card.intervalDays || 1) * 1.2));
      card.dueAt = Date.now() + card.intervalDays * dayMs;
    } else if (rating === 3) {
      card.intervalDays = Math.max(1, Math.round((card.intervalDays || 1) * (card.ease || 2.5)));
      card.dueAt = Date.now() + card.intervalDays * dayMs;
    } else {
      card.intervalDays = Math.max(2, Math.round((card.intervalDays || 1) * (card.ease || 2.5) * 1.3));
      card.ease = Math.min(3.2, (card.ease || 2.5) + 0.15);
      card.dueAt = Date.now() + card.intervalDays * dayMs;
    }
    flippedCardId = null;
    saveState();
    renderCue();
    renderDashboard();
  }

  function renderCue() {
    const now = Date.now();
    const due = state.cards.filter((c) => (c.dueAt || 0) <= now);
    const reviewArea = document.getElementById('cueReviewArea');
    if (due.length === 0) {
      reviewArea.innerHTML = `<div class="glass-card"><p class="muted">🎉 今日待复习卡片已全部完成！</p></div>`;
    } else {
      const card = due[0];
      const isFlipped = flippedCardId === card.id;
      reviewArea.innerHTML = `
        <div class="flashcard">
          <div class="badge">${escapeHtml(card.tag || '默认')} · 剩余 ${due.length} 张</div>
          <div class="flashcard-front mt-8">${escapeHtml(card.front)}</div>
          ${
            isFlipped
              ? `<div class="flashcard-back">${escapeHtml(card.back)}</div>
                 <div class="rate-row">
                   <button class="danger-sm" data-rate="1">重来</button>
                   <button class="ghost-btn" data-rate="2">困难</button>
                   <button class="primary-sm" data-rate="3">良好</button>
                   <button class="ghost-btn" data-rate="4">简单</button>
                 </div>`
              : `<button class="primary-sm" id="flipCardBtn" type="button">显示答案</button>`
          }
        </div>`;
      const flipBtn = document.getElementById('flipCardBtn');
      if (flipBtn) {
        flipBtn.addEventListener('click', () => {
          flippedCardId = card.id;
          renderCue();
        });
      }
      reviewArea.querySelectorAll('[data-rate]').forEach((btn) => {
        btn.addEventListener('click', () => rateCard(card.id, Number(btn.dataset.rate)));
      });
    }

    document.getElementById('cueTotalCount').textContent = String(state.cards.length);
    const list = document.getElementById('cueList');
    list.innerHTML = state.cards
      .map(
        (c) => `
      <div class="item-card">
        <div class="row-between">
          <span class="item-title">${escapeHtml(c.front)}</span>
          <button class="danger-sm" data-del-card="${escapeHtml(c.id)}" type="button">删除</button>
        </div>
        <div class="item-meta">${escapeHtml(c.tag || '默认')} · ${escapeHtml(c.back.slice(0, 60))}</div>
      </div>`,
      )
      .join('');
    list.querySelectorAll('[data-del-card]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.cards = state.cards.filter((c) => c.id !== btn.dataset.delCard);
        saveState();
        renderCue();
        renderDashboard();
      });
    });
  }

  // 3. Tasks
  let taskFilter = 'all';
  document.querySelectorAll('[data-task-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      taskFilter = btn.dataset.taskFilter;
      document.querySelectorAll('[data-task-filter]').forEach((b) => b.classList.toggle('active', b === btn));
      renderTasks();
    });
  });

  document.getElementById('addTaskForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const title = document.getElementById('taskTitleInput').value.trim();
    const priority = document.getElementById('taskPriorityInput').value;
    if (!title) return;
    state.tasks.unshift({ id: `t-${Date.now()}`, title, priority, done: false, createdAt: Date.now() });
    saveState();
    document.getElementById('taskTitleInput').value = '';
    renderTasks();
    renderDashboard();
  });

  function renderTasks() {
    const filtered = state.tasks.filter((t) => {
      if (taskFilter === 'open') return !t.done;
      if (taskFilter === 'done') return t.done;
      return true;
    });
    const list = document.getElementById('taskList');
    list.innerHTML = filtered.length
      ? filtered
          .map(
            (t) => `
          <div class="item-card">
            <div class="row-between">
              <label class="row-gap" style="flex:1;cursor:pointer;">
                <input type="checkbox" data-toggle-task="${escapeHtml(t.id)}" ${t.done ? 'checked' : ''} />
                <span class="item-title ${t.done ? 'task-done' : ''}">${escapeHtml(t.title)}</span>
              </label>
              ${t.priority === 'high' ? '<span class="badge warn">重要</span>' : ''}
              <button class="danger-sm" data-del-task="${escapeHtml(t.id)}" type="button">删除</button>
            </div>
          </div>`,
          )
          .join('')
      : '<div class="glass-card"><p class="muted">暂无匹配任务</p></div>';

    list.querySelectorAll('[data-toggle-task]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const task = state.tasks.find((t) => t.id === cb.dataset.toggleTask);
        if (task) {
          task.done = cb.checked;
          saveState();
          renderTasks();
          renderDashboard();
        }
      });
    });
    list.querySelectorAll('[data-del-task]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tasks = state.tasks.filter((t) => t.id !== btn.dataset.delTask);
        saveState();
        renderTasks();
        renderDashboard();
      });
    });
  }

  // 4. Notes
  let editingNoteId = null;
  document.getElementById('newNoteBtn').addEventListener('click', () => {
    editingNoteId = null;
    document.getElementById('noteTitleInput').value = '';
    document.getElementById('noteBodyInput').value = '';
    document.getElementById('noteEditorCard').classList.remove('hidden');
  });
  document.getElementById('closeNoteBtn').addEventListener('click', () => {
    document.getElementById('noteEditorCard').classList.add('hidden');
  });
  document.getElementById('saveNoteBtn').addEventListener('click', () => {
    const title = document.getElementById('noteTitleInput').value.trim() || '未命名笔记';
    const body = document.getElementById('noteBodyInput').value;
    if (editingNoteId) {
      const existing = state.notes.find((n) => n.id === editingNoteId);
      if (existing) {
        existing.title = title;
        existing.body = body;
        existing.updatedAt = Date.now();
      }
    } else {
      state.notes.unshift({ id: `n-${Date.now()}`, title, body, updatedAt: Date.now() });
    }
    saveState();
    document.getElementById('noteEditorCard').classList.add('hidden');
    renderNotes();
    renderDashboard();
    toast('笔记已保存');
  });
  document.getElementById('deleteNoteBtn').addEventListener('click', () => {
    if (!editingNoteId) {
      document.getElementById('noteEditorCard').classList.add('hidden');
      return;
    }
    state.notes = state.notes.filter((n) => n.id !== editingNoteId);
    editingNoteId = null;
    saveState();
    document.getElementById('noteEditorCard').classList.add('hidden');
    renderNotes();
    renderDashboard();
  });
  document.getElementById('noteSearchInput').addEventListener('input', renderNotes);

  function renderNotes() {
    const q = (document.getElementById('noteSearchInput').value || '').trim().toLowerCase();
    const list = state.notes.filter(
      (n) => !q || n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q),
    );
    const el = document.getElementById('noteList');
    el.innerHTML = list.length
      ? list
          .map(
            (n) => `
          <div class="item-card" data-open-note="${escapeHtml(n.id)}" style="cursor:pointer;">
            <div class="item-title">${escapeHtml(n.title)}</div>
            <div class="item-meta">${escapeHtml(n.body.slice(0, 90))}</div>
          </div>`,
          )
          .join('')
      : '<div class="glass-card"><p class="muted">没有找到笔记</p></div>';
    el.querySelectorAll('[data-open-note]').forEach((card) => {
      card.addEventListener('click', () => {
        const note = state.notes.find((n) => n.id === card.dataset.openNote);
        if (!note) return;
        editingNoteId = note.id;
        document.getElementById('noteTitleInput').value = note.title;
        document.getElementById('noteBodyInput').value = note.body;
        document.getElementById('noteEditorCard').classList.remove('hidden');
      });
    });
  }

  // 5. Pomodoro Focus + Web Audio Noise
  let focusPresetMins = 25;
  let focusRemainingSec = 25 * 60;
  let focusInterval = null;
  let audioCtx = null;
  let noiseNode = null;

  function updateTimerUi() {
    const m = String(Math.floor(focusRemainingSec / 60)).padStart(2, '0');
    const s = String(focusRemainingSec % 60).padStart(2, '0');
    document.getElementById('timerDisplay').textContent = `${m}:${s}`;
    document.getElementById('timerToggleBtn').textContent = focusInterval ? '暂停专注' : '开始专注';
  }

  document.querySelectorAll('[data-mins]').forEach((btn) => {
    btn.addEventListener('click', () => {
      clearInterval(focusInterval);
      focusInterval = null;
      focusPresetMins = Number(btn.dataset.mins) || 25;
      focusRemainingSec = focusPresetMins * 60;
      document.querySelectorAll('[data-mins]').forEach((b) => b.classList.toggle('active', b === btn));
      updateTimerUi();
    });
  });

  document.getElementById('timerToggleBtn').addEventListener('click', () => {
    if (focusInterval) {
      clearInterval(focusInterval);
      focusInterval = null;
    } else {
      focusInterval = setInterval(() => {
        if (focusRemainingSec > 0) {
          focusRemainingSec -= 1;
          updateTimerUi();
        } else {
          clearInterval(focusInterval);
          focusInterval = null;
          state.focusMinutesToday = (state.focusMinutesToday || 0) + focusPresetMins;
          saveState();
          renderDashboard();
          notify('JackYun 专注完成', `太棒了！你刚刚完成了 ${focusPresetMins} 分钟专注。`);
          focusRemainingSec = focusPresetMins * 60;
          updateTimerUi();
        }
      }, 1000);
    }
    updateTimerUi();
  });

  document.getElementById('timerResetBtn').addEventListener('click', () => {
    clearInterval(focusInterval);
    focusInterval = null;
    focusRemainingSec = focusPresetMins * 60;
    updateTimerUi();
  });

  function setNoise(mode) {
    if (noiseNode) {
      try { noiseNode.stop(); } catch {}
      noiseNode.disconnect();
      noiseNode = null;
    }
    if (mode === 'off') return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const bufferSize = audioCtx.sampleRate * 2;
    const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      if (mode === 'pink') {
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.963 * b1 + white * 0.2965164;
        b2 = 0.57 * b2 + white * 1.0526913;
        data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.06;
      } else {
        data[i] = white * 0.05;
      }
    }
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(audioCtx.destination);
    src.start();
    noiseNode = src;
  }

  document.querySelectorAll('[data-noise]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-noise]').forEach((b) => b.classList.toggle('active', b === btn));
      setNoise(btn.dataset.noise);
    });
  });

  // 6. AI Chat
  document.getElementById('toggleAiConfigBtn').addEventListener('click', () => {
    const card = document.getElementById('aiConfigCard');
    card.classList.toggle('hidden');
    document.getElementById('aiBaseUrlInput').value = state.aiConfig.baseUrl || '';
    document.getElementById('aiModelInput').value = state.aiConfig.model || 'gpt-4o-mini';
    document.getElementById('aiKeyInput').value = state.aiConfig.apiKey || '';
  });

  document.getElementById('saveAiConfigBtn').addEventListener('click', () => {
    let baseUrl = document.getElementById('aiBaseUrlInput').value.trim().replace(/\/+$/, '');
    if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
      baseUrl = `https://${baseUrl}`;
    }
    state.aiConfig = {
      baseUrl,
      model: document.getElementById('aiModelInput').value.trim() || 'gpt-4o-mini',
      apiKey: document.getElementById('aiKeyInput').value.trim(),
    };
    saveState();
    document.getElementById('aiConfigCard').classList.add('hidden');
    toast('AI 配置已保存');
  });

  function renderAi() {
    const box = document.getElementById('aiChatMessages');
    box.innerHTML = state.aiMessages
      .map((m) => `<div class="chat-msg ${m.role === 'user' ? 'user' : 'assistant'}">${escapeHtml(m.content)}</div>`)
      .join('');
    box.scrollTop = box.scrollHeight;
  }

  document.getElementById('aiChatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('aiPromptInput');
    const prompt = input.value.trim();
    if (!prompt) return;
    input.value = '';
    state.aiMessages.push({ role: 'user', content: prompt });
    renderAi();

    if (!state.aiConfig.baseUrl) {
      state.aiMessages.push({
        role: 'assistant',
        content: '请先点击右上角「接口配置」填写 OpenAI 兼容地址或局域网 Ollama 地址，或在「连接」页直连 JackYun Web 服务器使用内置本地 AI。',
      });
      saveState();
      renderAi();
      return;
    }

    state.aiMessages.push({ role: 'assistant', content: '思考中...' });
    renderAi();
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (state.aiConfig.apiKey) headers.Authorization = `Bearer ${state.aiConfig.apiKey}`;
      const res = await fetch(`${state.aiConfig.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: state.aiConfig.model || 'gpt-4o-mini',
          messages: state.aiMessages.slice(-10, -1),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const reply = data?.choices?.[0]?.message?.content || '（空响应）';
      state.aiMessages[state.aiMessages.length - 1] = { role: 'assistant', content: reply };
    } catch (err) {
      state.aiMessages[state.aiMessages.length - 1] = {
        role: 'assistant',
        content: `请求失败：${err.message || err}`,
      };
    }
    saveState();
    renderAi();
  });

  // 7. GitHub Plugin Store
  let pluginCatalog = [];
  let pluginCatalogLoaded = false;

  async function loadGitHubPlugins() {
    const statusEl = document.getElementById('pluginSyncStatus');
    statusEl.textContent = '拉取中...';
    const rawUrl = `https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}/plugins/registry.json`;
    try {
      const res = await fetch(rawUrl, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      pluginCatalog = Array.isArray(data.plugins) ? data.plugins : [];
      pluginCatalogLoaded = true;
      const updates = pluginCatalog.filter((p) => {
        const inst = state.installedPlugins[p.id];
        return inst && compareSemver(p.version, inst.version) > 0;
      }).length;
      statusEl.textContent = updates > 0 ? `${updates} 个可更新` : `共 ${pluginCatalog.length} 个插件`;
      renderPlugins();
    } catch (err) {
      statusEl.textContent = '拉取失败';
      document.getElementById('pluginList').innerHTML = `<div class="glass-card"><p class="muted">无法连接 GitHub：${escapeHtml(err.message || err)}</p></div>`;
    }
  }

  async function installOrUpdatePlugin(plugin) {
    const base = plugin.rawBaseUrl || `https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}/plugins/${plugin.id}`;
    const entry = plugin.entry || 'index.html';
    toast(`正在从 GitHub 下载 ${plugin.name}...`);
    try {
      const res = await fetch(`${base}/${entry}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`);
      const html = await res.text();
      state.installedPlugins[plugin.id] = {
        id: plugin.id,
        name: plugin.name,
        version: plugin.version,
        description: plugin.description || '',
        entry,
        html,
        installedAt: Date.now(),
      };
      saveState();
      renderPlugins();
      toast(`${plugin.name} v${plugin.version} 已安装`);
    } catch (err) {
      toast(`安装失败：${err.message || err}`);
    }
  }

  function renderPlugins() {
    const el = document.getElementById('pluginList');
    if (!pluginCatalog.length) {
      el.innerHTML = '<div class="glass-card"><p class="muted">点击右上角「检查更新」加载 GitHub 插件目录</p></div>';
      return;
    }
    el.innerHTML = pluginCatalog
      .map((p) => {
        const inst = state.installedPlugins[p.id];
        const hasUpdate = inst && compareSemver(p.version, inst.version) > 0;
        const platforms = Array.isArray(p.platforms) ? p.platforms : ['macos', 'web', 'android'];
        const supportsAndroid = platforms.includes('android') || platforms.includes('web');
        const statusBadge = hasUpdate
          ? `<span class="badge warn">可更新 v${escapeHtml(inst.version)} → v${escapeHtml(p.version)}</span>`
          : inst
            ? `<span class="badge ok">已安装 v${escapeHtml(inst.version)}</span>`
            : `<span class="badge">v${escapeHtml(p.version)}</span>`;
        return `
          <div class="item-card">
            <div class="row-between">
              <span class="item-title">${escapeHtml(p.name)}</span>
              ${statusBadge}
            </div>
            <div class="item-meta">${escapeHtml(p.description || '')}</div>
            <div class="row-gap">
              ${platforms.map((pf) => `<span class="badge">${escapeHtml(pf)}</span>`).join('')}
            </div>
            <div class="row-gap mt-8">
              ${
                supportsAndroid
                  ? `<button class="primary-sm" data-install-plugin="${escapeHtml(p.id)}" type="button">${hasUpdate ? '更新' : inst ? '重新下载' : '安装'}</button>`
                  : `<span class="item-meta">需 macOS 桌面端或连接服务器运行</span>`
              }
              ${inst ? `<button class="ghost-btn" data-run-plugin="${escapeHtml(p.id)}" type="button">运行</button>` : ''}
              ${inst ? `<button class="danger-sm" data-del-plugin="${escapeHtml(p.id)}" type="button">卸载</button>` : ''}
            </div>
          </div>`;
      })
      .join('');

    el.querySelectorAll('[data-install-plugin]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const plugin = pluginCatalog.find((x) => x.id === btn.dataset.installPlugin);
        if (plugin) installOrUpdatePlugin(plugin);
      });
    });
    el.querySelectorAll('[data-run-plugin]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const inst = state.installedPlugins[btn.dataset.runPlugin];
        if (!inst) return;
        document.getElementById('pluginModalTitle').textContent = `${inst.name} v${inst.version}`;
        document.getElementById('pluginSandboxFrame').srcdoc = inst.html;
        document.getElementById('pluginModal').classList.remove('hidden');
      });
    });
    el.querySelectorAll('[data-del-plugin]').forEach((btn) => {
      btn.addEventListener('click', () => {
        delete state.installedPlugins[btn.dataset.delPlugin];
        saveState();
        renderPlugins();
        toast('插件已卸载');
      });
    });
  }

  document.getElementById('refreshPluginsBtn').addEventListener('click', loadGitHubPlugins);
  document.getElementById('updateAllPluginsBtn').addEventListener('click', async () => {
    if (!pluginCatalogLoaded) await loadGitHubPlugins();
    const toUpdate = pluginCatalog.filter((p) => {
      const inst = state.installedPlugins[p.id];
      return inst && compareSemver(p.version, inst.version) > 0;
    });
    if (!toUpdate.length) {
      toast('所有已安装插件均为最新版本');
      return;
    }
    for (const p of toUpdate) {
      await installOrUpdatePlugin(p);
    }
    toast(`已更新 ${toUpdate.length} 个插件`);
  });

  document.getElementById('closePluginModalBtn').addEventListener('click', () => {
    document.getElementById('pluginModal').classList.add('hidden');
    document.getElementById('pluginSandboxFrame').srcdoc = '';
  });

  // 8. Settings & Server Connect
  function renderSettings() {
    document.getElementById('serverUrlInput').value = state.serverUrl || '';
  }

  document.getElementById('connectServerBtn').addEventListener('click', () => {
    let url = document.getElementById('serverUrlInput').value.trim();
    if (!url) return toast('请输入服务器地址');
    if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
    state.serverUrl = url;
    saveState();
    if (bridge && typeof bridge.connectServer === 'function') {
      bridge.connectServer(url);
    } else {
      window.location.href = url;
    }
  });

  document.getElementById('backOfflineBtn').addEventListener('click', () => {
    state.serverUrl = '';
    saveState();
    if (bridge && typeof bridge.useOfflineMode === 'function') {
      bridge.useOfflineMode();
    } else {
      toast('当前已在离线模式');
    }
  });

  document.getElementById('exportBackupBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `jackyun-android-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    toast('备份已导出');
  });

  document.getElementById('importBackupInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object') throw new Error('格式无效');
      state = { ...state, ...parsed };
      saveState();
      renderDashboard();
      toast('备份已恢复');
    } catch (err) {
      toast(`导入失败：${err.message || err}`);
    }
  });

  document.getElementById('checkAppUpdateBtn').addEventListener('click', async () => {
    const resEl = document.getElementById('updateCheckResult');
    resEl.textContent = '正在检查 GitHub Releases...';
    try {
      const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rel = await res.json();
      const latest = String(rel.tag_name || '').replace(/^v/, '');
      if (latest && compareSemver(latest, CURRENT_VERSION) > 0) {
        resEl.innerHTML = `发现新版本 <strong>v${escapeHtml(latest)}</strong>！<button class="primary-sm mt-8" id="openReleaseBtn" type="button">前往下载 APK</button>`;
        document.getElementById('openReleaseBtn').addEventListener('click', () => {
          const url = rel.html_url || `https://github.com/${GITHUB_REPO}/releases/latest`;
          if (bridge && typeof bridge.openExternalUrl === 'function') bridge.openExternalUrl(url);
          else window.open(url, '_blank');
        });
      } else {
        resEl.textContent = `当前已是最新版本 (v${CURRENT_VERSION})`;
      }
    } catch (err) {
      resEl.textContent = `检查更新失败：${err.message || err}`;
    }
  });

  // Initial render
  renderDashboard();
  updateTimerUi();
})();
