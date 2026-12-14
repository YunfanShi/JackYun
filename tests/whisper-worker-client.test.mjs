import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preloadBuiltinWhisper } from '../overlays/desktop-local-whisper-stt.ts';

test('Whisper reports scoped progress, cancels preload, and recovers from a worker error', async (t) => {
  const workers = [];
  class FakeWorker extends EventTarget {
    requests = [];
    terminated = false;
    constructor() {
      super();
      workers.push(this);
    }
    postMessage(request) {
      this.requests.push(request);
    }
    terminate() {
      this.terminated = true;
    }
    emit(request, reply) {
      this.dispatchEvent(new MessageEvent('message', { data: { id: request.id, ...reply } }));
    }
  }
  t.mock.method(globalThis, 'setTimeout', () => 0);
  const originalWorker = globalThis.Worker;
  globalThis.Worker = FakeWorker;
  t.after(() => {
    if (originalWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = originalWorker;
  });

  const id = 'onnx-community/whisper-base';
  const controller = new AbortController();
  const progress = [];
  const first = preloadBuiltinWhisper(id, true, (event) => progress.push(event), controller.signal);
  const [worker] = workers;
  const [request] = worker.requests;
  worker.emit({ id: 'unrelated-job' }, { type: 'progress', progress: 80 });
  worker.emit(request, { type: 'progress', status: 'progress_total', loaded: 3, total: 6, progress: 50 });
  assert.equal(progress.length, 1);
  assert.deepEqual(progress[0], { status: 'progress_total', file: '', loaded: 3, total: 6, progress: 50 });
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal(worker.terminated, true);

  const failed = preloadBuiltinWhisper(id, true);
  workers[1].dispatchEvent(new Event('error'));
  await assert.rejects(failed, /Whisper 无法启动/);
  assert.equal(workers[1].terminated, true);

  const retry = preloadBuiltinWhisper(id, true);
  workers[2].emit(workers[2].requests[0], { type: 'ready' });
  await retry;
});
