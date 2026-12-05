(function () {
  'use strict';

  var pending = Object.create(null);
  var seq = 0;

  window.addEventListener('message', function (event) {
    var msg = event && event.data;
    if (!msg || msg.type !== 'jackyun-sdk-res' || typeof msg.requestId !== 'string') return;
    var entry = pending[msg.requestId];
    if (!entry) return;
    delete pending[msg.requestId];
    if (msg.ok) entry.resolve(msg.result);
    else entry.reject(new Error(msg.error || 'Desktop SDK request failed'));
  });

  function callHost(channel, body, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var requestId = 'req-' + (++seq) + '-' + Date.now();
      var ms = timeoutMs || (channel === 'ai' ? 120000 : channel === 'backend' ? 35000 : 15000);
      var timer = setTimeout(function () {
        if (pending[requestId]) {
          delete pending[requestId];
          reject(new Error('Desktop SDK request timed out'));
        }
      }, ms);
      pending[requestId] = {
        resolve: function (value) {
          clearTimeout(timer);
          resolve(value);
        },
        reject: function (err) {
          clearTimeout(timer);
          reject(err);
        },
      };
      window.parent.postMessage(
        {
          type: 'jackyun-sdk-req',
          requestId: requestId,
          channel: channel,
          body: body || {},
        },
        '*',
      );
    });
  }

  window.JackYunDesktop = Object.freeze({
    sdkVersion: '2.0.0',
    sandboxed: true,
    storage: Object.freeze({
      list: function () {
        return callHost('storage', { action: 'list' });
      },
      get: function (key) {
        return callHost('storage', { action: 'get', key: key });
      },
      set: function (key, value) {
        return callHost('storage', { action: 'set', key: key, value: value });
      },
      remove: function (key) {
        return callHost('storage', { action: 'remove', key: key });
      },
    }),
    cues: Object.freeze({
      search: function (params) {
        return callHost('cues', Object.assign({ action: 'query' }, params || {}));
      },
      stats: function () {
        return callHost('cues', { action: 'stats' });
      },
    }),
    lan: Object.freeze({
      status: function () {
        return callHost('lan', { action: 'status' });
      },
      start: function (port) {
        return callHost('lan', { action: 'start', port: port });
      },
      stop: function () {
        return callHost('lan', { action: 'stop' });
      },
      files: function () {
        return callHost('lan', { action: 'files-list' });
      },
      sendText: function (text, from) {
        return callHost('lan', { action: 'files-text', text: text, from: from || 'Mac' });
      },
      uploadFile: function (name, mime, base64, from) {
        return callHost('lan', { action: 'files-upload', name: name, mime: mime, base64: base64, from: from || 'Mac' }, 30000);
      },
      deleteFile: function (id) {
        return callHost('lan', { action: 'files-delete', id: id });
      },
      broadcast: function (channel, payload) {
        return callHost('lan', { action: 'broadcast', channel: channel, payload: payload });
      },
    }),
    power: Object.freeze({
      status: function () {
        return callHost('power', { action: 'status' });
      },
      start: function (minutes) {
        return callHost('power', { action: 'start', minutes: minutes || 0 });
      },
      stop: function () {
        return callHost('power', { action: 'stop' });
      },
    }),
    ai: Object.freeze({
      discover: function (customPort) {
        return callHost('ai', { action: 'discover', customPort: customPort || undefined }, 10000);
      },
      chat: function (params) {
        return callHost('ai', Object.assign({ action: 'chat' }, params || {}), 120000);
      },
    }),
    backend: Object.freeze({
      status: function () {
        return callHost('backend', { action: 'status' });
      },
      start: function () {
        return callHost('backend', { action: 'start' });
      },
      stop: function () {
        return callHost('backend', { action: 'stop' });
      },
      fetch: function (path, options) {
        var opts = options || {};
        return callHost('backend', {
          action: 'fetch',
          path: path || '/',
          method: opts.method || 'GET',
          body: opts.body,
        });
      },
    }),
    system: Object.freeze({
      health: function () {
        return callHost('health', {});
      },
    }),
  });
})();
