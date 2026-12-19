import test from 'node:test';
import assert from 'node:assert/strict';
import { replayForm, chatFavorites } from '../src/features/chat/resultActions.mjs';

test('replay uses the archived input and original settings with a separate turn ID', () => {
  const turn = {
    id: 'old-turn', source: 'earlier-result.png', output: 'old-turn-result.png',
    prompt: 'Sửa màu nền', meta: { denoise: 0, seed: 123, steps: 4, cfg: 1 },
    models: { unetName: 'model', clipName: 'encoder', vaeName: 'decoder' },
  };
  assert.deepEqual(Object.fromEntries(replayForm(turn, 'new-turn')), {
    turnId: 'new-turn', source: turn.source, prompt: turn.prompt, denoise: '0',
    unet: 'model', clip: 'encoder', vae: 'decoder',
  });
  assert.throws(() => replayForm({ ...turn, source: '' }, 'new-turn'));
  assert.throws(() => replayForm({ ...turn, meta: {} }, 'new-turn'));
});

test('gallery hearts match the exact turn including its counter, not a similar prefix', () => {
  const images = ['Chat_test-10_00001_.png', 'Chat_test-1_00002_.png', 'Pool_test-1_00001_.png']
    .map(filename => ({ filename }));
  const index = chatFavorites({ images, favorites: [images[0].filename] });
  assert.deepEqual(index['test-1'], { filename: images[1].filename, liked: false });
  assert.deepEqual(index['test-10'], { filename: images[0].filename, liked: true });
  assert.equal(Object.keys(index).length, 2);
});
