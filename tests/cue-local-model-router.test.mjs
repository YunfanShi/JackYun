import test from 'node:test';
import assert from 'node:assert/strict';
import { rankLocalModelsForTask } from '../overlays/desktop-local-model-router.ts';

test('CUE router accepts desktop discovery models and respects loaded model details', () => {
  const result = rankLocalModelsForTask([
    { online: true, port: 1234, name: 'LM Studio', protocol: 'openai',
      models: ['unloaded-model', 'loaded-model', 'embedding'],
      modelDetails: [{ id: 'unloaded-model', state: 'not-loaded' }, { id: 'loaded-model', state: 'loaded' }, { id: 'embedding', kind: 'embedding' }] },
    { online: false, port: 11434, models: ['offline'] },
  ], 'fast-compare');
  assert.equal(result.picked.id, 'loaded-model');
  assert.deepEqual(result.models.map((model) => model.id), ['loaded-model', 'unloaded-model']);
  assert.equal(result.picked.port, 1234);
  assert.equal(rankLocalModelsForTask([{ online: true, port: 1234, models: ['legacy-model'] }], 'cue-coach').picked.id, 'legacy-model');
  assert.equal(rankLocalModelsForTask([{ online: true, port: 1234, models: ['a', 'b'] }], 'cue-coach', '1234::b').picked.id, 'b');
});

test('shared discovery filters malformed and duplicate entries and preserves unknown vision capability', () => {
  const result = rankLocalModelsForTask([
    { online: true, port: 1234, modelDetails: [
      null, { id: 33 }, { id: 'duplicate' }, { id: 'duplicate', loaded: true, kind: 'vision' },
      { id: 'text', kind: 'chat' }, { id: 'unknown', kind: 'unknown' },
    ] },
    { online: true, port: 1235, models: ['legacy'] },
    { online: true, port: -1, models: ['invalid-port'] },
  ], 'deep-chat', '');
  assert.equal(result.models.length, 4);
  assert.deepEqual(Object.fromEntries(result.models.map(model => [model.id, model.visionCapability])), {
    duplicate: 'yes', text: 'no', unknown: 'unknown', legacy: 'unknown',
  });
  assert.equal(result.picked.id, 'duplicate');
});
