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

function validateToolArgs(parameters, rawArgs) {
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? { ...rawArgs } : {};
  if (!parameters || typeof parameters !== 'object') return { ok: true, args };
  const required = Array.isArray(parameters.required) ? parameters.required : [];
  const props = parameters.properties && typeof parameters.properties === 'object' ? parameters.properties : {};
  const errors = [];

  for (const reqKey of required) {
    const val = args[reqKey];
    if (val === undefined || val === null || (typeof val === 'string' && val.trim() === '')) {
      errors.push(`缺少必填参数「${reqKey}」`);
    }
  }

  for (const [key, schema] of Object.entries(props)) {
    if (!(key in args) || args[key] === undefined || args[key] === null) continue;
    let val = args[key];
    if (schema.type === 'number' || schema.type === 'integer') {
      if (typeof val === 'string' && val.trim() !== '' && Number.isFinite(Number(val))) {
        val = Number(val);
        args[key] = val;
      }
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        errors.push(`参数「${key}」应为数字`);
        continue;
      }
    } else if (schema.type === 'boolean') {
      if (val === 'true') { val = true; args[key] = true; }
      else if (val === 'false') { val = false; args[key] = false; }
      if (typeof val !== 'boolean') {
        errors.push(`参数「${key}」应为布尔值`);
        continue;
      }
    } else if (schema.type === 'string' && typeof val !== 'string') {
      errors.push(`参数「${key}」应为字符串`);
      continue;
    } else if (schema.type === 'array' && !Array.isArray(val)) {
      errors.push(`参数「${key}」应为数组`);
      continue;
    } else if (schema.type === 'object' && (typeof val !== 'object' || Array.isArray(val))) {
      errors.push(`参数「${key}」应为对象`);
      continue;
    }
    if (Array.isArray(schema.enum) && !schema.enum.includes(val)) {
      errors.push(`参数「${key}」的值「${String(val)}」不在允许范围 [${schema.enum.join(', ')}] 内`);
    }
  }

  return errors.length > 0 ? { ok: false, error: `工具参数校验失败：${errors.join('；')}`, args } : { ok: true, args };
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
    const validation = validateToolArgs(tool.parameters, args);
    if (!validation.ok) {
      this.emit('tool:validation_failed', { name, error: validation.error });
      throw new Error(validation.error);
    }
    const started = Date.now();
    const result = await tool.execute(validation.args, context);
    const durationMs = Date.now() - started;
    if (typeof tool.validateResult === 'function') {
      const outCheck = tool.validateResult(result);
      if (outCheck !== true && typeof outCheck === 'string' && outCheck) {
        this.emit('tool:output_invalid', { name, error: outCheck });
        throw new Error(`工具输出校验失败：${outCheck}`);
      }
    }
    this.emit('tool:executed', { name, durationMs });
    return { tool: name, owner: tool.owner, durationMs, result };
  }
}

module.exports = { CordisKernel, PluginContext, validateToolArgs };
