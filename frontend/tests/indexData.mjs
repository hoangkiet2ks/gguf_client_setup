import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/react-query';
import { galleryIndex, snapshot, favoriteChange, removeImage, restoreIndex } from '../src/shared/storage/indexData.mjs';
import { chatFavorites } from '../src/features/chat/resultActions.mjs';

const filename = 'Chat_abc_0001_.png';
const gallery = () => galleryIndex({
  images: [{ filename, bytes: 9, modifiedAt: 2, meta: { prompt: 'private', unet: 'model' }, url: 'private' }],
  albums: [{ id: '1', name: 'demo', images: [filename], path: 'private' }],
  token: 'private',
});

test('device index omits turn history, full prompts, media links and auth', () => {
  const list = snapshot('chats', [{ id: 'a', title: 'demo', turns: ['private'], busy: true, token: 'private' }]);
  assert.equal(list[0].busy, undefined);
  assert.doesNotMatch(JSON.stringify([gallery(), list]), /private/);
  assert.throws(() => snapshot('chat', {}));
  assert.throws(() => galleryIndex({}));
});

test('favorite changes and deletion propagate to chat, album and picker', () => {
  const original = gallery();
  const liked = favoriteChange(filename, true)(original);
  assert.equal(chatFavorites(liked).abc.liked, true);
  assert.deepEqual(favoriteChange(filename, true)(liked).favorites, [filename]);
  assert.deepEqual(favoriteChange(filename, false)(liked).favorites, []);
  const next = removeImage(filename)(liked);
  assert.equal(chatFavorites(next).abc, undefined);
  assert.deepEqual(next.albums[0].images, []);
  assert.deepEqual(next.favorites, []);
  assert.deepEqual(original.albums[0].images, [filename]);
});

test('slow Room read cannot overwrite authoritative empty list after deletion', async () => {
  const client = new QueryClient();
  const restoring = restoreIndex(client, 'chats', async () => '[{"id":"old"}]');
  client.setQueryData(['chats'], []);
  await restoring;
  assert.deepEqual(client.getQueryData(['chats']), []);
  client.clear();
});

test('startup snapshot remains stale and simultaneous gallery readers share one fetch', async () => {
  const client = new QueryClient();
  const queryKey = ['gallery'];
  await restoreIndex(client, 'gallery', async () => JSON.stringify(gallery()));
  assert.equal(client.getQueryState(queryKey).dataUpdatedAt, 1);
  let reads = 0;
  const options = { queryKey, staleTime: 15000, queryFn: async () => {
    reads++;
    return galleryIndex({ images: [] });
  }};
  await Promise.all([client.fetchQuery(options), client.fetchQuery(options), client.fetchQuery(options)]);
  assert.equal(reads, 1);
  assert.deepEqual(client.getQueryData(queryKey).images, []);
  client.clear();
});
