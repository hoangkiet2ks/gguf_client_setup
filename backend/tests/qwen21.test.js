const test = require('node:test');
const assert = require('node:assert/strict');
const { buildWorkflow } = require('../comfy/graphs/qwen');
const { createModelCatalog } = require('../modules/models/model-catalog');
const { UNET, VAE, CLIP, LORA } = require('../comfy/graphs/qwen21');
const input = { imageFilename: 'fixture.png', prompt: 'Change background', seed: 123, filenamePrefix: 'app/test', steps: 8, denoise: 0.72, cfg: 5 };

test('Omni Turbo binds its own components and samples the aligned encoder latent', () => {
  const graph = buildWorkflow({ ...input, unetName: UNET, clipName: 'old', vaeName: 'old' });
  assert.equal(graph[10].inputs.unet_name, UNET);
  assert.equal(graph[3].inputs.clip_name, CLIP);
  assert.equal(graph[4].inputs.vae_name, VAE);
  assert.equal(graph[11].inputs.lora_name, LORA);
  assert.equal(graph[5].class_type, 'TextEncodeQwenImage21');
  assert.equal(graph[5].inputs.resolution, 1024);
  assert.equal(graph[13].inputs.width, 1024);
  assert.equal(graph[13].inputs.height, 1024);
  assert.deepEqual(graph[5].inputs['images.image_1'], ['2', 0]);
  assert.equal(graph[5].inputs['images.image_2'], undefined);
  assert.deepEqual(graph[14].inputs, {
    model: ['13', 0], positive: ['5', 0], negative: ['5', 1], latent_image: ['5', 2],
    seed: 123, steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'simple', denoise: 1,
  });
  assert.equal(graph[16].inputs.filename_prefix, input.filenamePrefix);
});

test('Second reference is optional, Rapid remains the default', () => {
  const graph = buildWorkflow({ ...input, unetName: UNET, faceReferenceFilename: 'ref.png' });
  assert.equal(graph[6].inputs.image, 'ref.png');
  assert.deepEqual(graph[5].inputs['images.image_2'], ['6', 0]);
  assert.equal(buildWorkflow(input)[68].class_type, 'TextEncodeQwenImageEditPlus');
});

test('No incomplete Qwen 2.1 installation is selectable', () => {
  const catalog = createModelCatalog(__dirname, { root21: __dirname });
  assert.equal(catalog.list().unet.includes(UNET), false);
  assert.throws(() => catalog.resolveAll({ unetName: UNET }), { status: 400 });
});
