'use strict';

/**
 * Cordis-inspired "Everything is a Plugin" micro-kernel for JackYun Desktop.
 * Provides service dependency injection, scoped plugin lifecycle (fork/dispose),
 * typed event bus, and a unified Agent Tool Registry so plugins and built-in
 * modules compose cleanly without tight coupling.
 */
class PluginContext {
  constructor(kernel, name = 'root', parent = null) {
    this.kernel = kernel;
    this.name = name;
    this.parent = parent;
    this.disposables = [];
    this.children = new Set();
    this.disposed = false;
  }

  fork(name) {
    const child = new PluginContext(this.kernel, name, this);
    this.children.add(child);
    return child;
  }

  effect(disposeFn) {
    if (this.disposed) {
      try { disposeFn(); } catch {}
      return () => {};
    }
    this.disposables.push(disposeFn);
    return disposeFn;
  }

  provide(serviceName, instance, meta = {}) {
    const key = String(serviceName || '').trim();
    if (!key) throw new Error('Service name is required');
    this.kernel._registerService(key, instance, { ...meta, owner: this.name });
    return this.effect(() => this.kernel._unregisterService(key, instance));
  }

  service(serviceName) {
    return this.kernel.services.get(serviceName)?.instance ?? null;
  }

  on(eventName, listener) {
    const set = this.kernel._getEventSet(eventName);
    set.add(listener);
    return this.effect(() => set.delete(listener));
  }

  emit(eventName, payload) {
    return this.kernel.emit(eventName, payload);
  }

  registerTool(toolDef) {
    const name = String(toolDef?.name || '').trim();
    if (!name || typeof toolDef?.execute !== 'function') {
      throw new Error('Tool requires a valid name and execute function');
    }
    this.kernel._registerTool(name, {
      name,
      description: String(toolDef.description || ''),
      parameters: toolDef.parameters || { type: 'object', properties: {} },
      owner: this.name,
      execute: toolDef.execute,
    });
    return this.effect(() => this.kernel._unregisterTool(name));
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const child of [...this.children]) child.dispose();
    this.children.clear();
    while (this.disposables.length > 0) {
      const fn = this.disposables.pop();
      try { fn(); } catch {}
    }
    if (this.parent) this.parent.children.delete(this);
  }
}

class CordisKernel {
  constructor() {
    this.services = new Map();
    this.events = new Map();
    this.tools = new Map();
    this.plugins = new Map();
    this.root = new PluginContext(this, 'kernel');
  }

  _getEventSet(eventName) {
    let set = this.events.get(eventName);
    if (!set) {
      set = new Set();
      this.events.set(eventName, set);
    }
    return set;
  }

  _registerService(name, instance, meta) {
    this.services.set(name, { name, instance, meta, registeredAt: new Date().toISOString() });
    this.emit('service:ready', { name, owner: meta.owner });
  }

  _unregisterService(name, instance) {
    const cur = this.services.get(name);
    if (cur && cur.instance === instance) {
      this.services.delete(name);
      this.emit('service:disposed', { name });
    }
  }

  _registerTool(name, tool) {
    this.tools.set(name, tool);
    this.emit('tool:registered', { name, owner: tool.owner });
  }

  _unregisterTool(name) {
    this.tools.delete(name);
  }

  plugin(name, applyFn, config = {}) {
    if (this.plugins.has(name)) {
      this.disposePlugin(name);
    }
    const ctx = this.root.fork(name);
    this.plugins.set(name, { name, ctx, startedAt: new Date().toISOString() });
    applyFn(ctx, config);
    this.emit('plugin:mounted', { name });
    return ctx;
  }

  disposePlugin(name) {
    const entry = this.plugins.get(name);
    if (!entry) return false;
    entry.ctx.dispose();
    this.plugins.delete(name);
    this.emit('plugin:disposed', { name });
    return true;
  }

  emit(eventName, payload) {
    const set = this.events.get(eventName);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(payload); } catch {}
    }
  }

  listServices() {
    return [...this.services.values()].map((s) => ({
      name: s.name,
      owner: s.meta?.owner || 'kernel',
      description: s.meta?.description || '',
      registeredAt: s.registeredAt,
    }));
  }

  listPlugins() {
    return [...this.plugins.values()].map((p) => ({
      name: p.name,
      startedAt: p.startedAt,
    }));
  }

  listTools() {
    return [...this.tools.values()].map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
      owner: t.owner,
    }));
  }

  async executeTool(name, args = {}, context = {}) {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`未找到已注册的工具：${name}`);
    const started = Date.now();
    const result = await tool.execute(args || {}, context);
    const durationMs = Date.now() - started;
    this.emit('tool:executed', { name, durationMs });
    return { tool: name, owner: tool.owner, durationMs, result };
  }
}

module.exports = { CordisKernel, PluginContext };
