(function () {
  'use strict';

  function detectModuleId() {
    var match = window.location.pathname.match(/^\/__desktop\/v1\/modules\/([a-z][a-z0-9-]{0,63})\//);
    return match ? match[1] : null;
  }

  async function postJson(url, body) {
    var res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    var data = await res.json();
    if (!res.ok) throw new Error((data && data.error) || 'Desktop SDK request failed');
    return data.result;
  }

  var moduleId = detectModuleId();

  window.JackYunDesktop = Object.freeze({
    sdkVersion: '1.0.0',
    moduleId: moduleId,
    storage: Object.freeze({
      list: function () {
        if (!moduleId) return Promise.reject(new Error('Unknown module context'));
        return postJson('/__desktop/v1/modules/' + moduleId + '/storage', { action: 'list' });
      },
      get: function (key) {
        if (!moduleId) return Promise.reject(new Error('Unknown module context'));
        return postJson('/__desktop/v1/modules/' + moduleId + '/storage', { action: 'get', key: key });
      },
      set: function (key, value) {
        if (!moduleId) return Promise.reject(new Error('Unknown module context'));
        return postJson('/__desktop/v1/modules/' + moduleId + '/storage', { action: 'set', key: key, value: value });
      },
      remove: function (key) {
        if (!moduleId) return Promise.reject(new Error('Unknown module context'));
        return postJson('/__desktop/v1/modules/' + moduleId + '/storage', { action: 'remove', key: key });
      },
    }),
    cues: Object.freeze({
      search: function (params) {
        if (!moduleId) return Promise.reject(new Error('Unknown module context'));
        return postJson('/__desktop/v1/modules/' + moduleId + '/cues', Object.assign({ action: 'query' }, params || {}));
      },
      stats: function () {
        if (!moduleId) return Promise.reject(new Error('Unknown module context'));
        return postJson('/__desktop/v1/modules/' + moduleId + '/cues', { action: 'stats' });
      },
    }),
    system: Object.freeze({
      health: async function () {
        var res = await fetch('/__desktop/v1/health');
        var data = await res.json();
        if (!res.ok) throw new Error((data && data.error) || 'Health check failed');
        return data.result;
      },
    }),
  });
})();
