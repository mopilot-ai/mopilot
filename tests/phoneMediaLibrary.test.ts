// The media adapter's file picker, behind Files in the composer's + menu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../tests/support/phone/register.ts';
const mediaModulePath = '../mobile/src/platform/media.ts';
const { nativeMedia } = await import(mediaModulePath);
const g = globalThis as any;

test('files from the document picker keep their name and type; a cancel gives none; only images get a thumbnail address', async () => {
  g.__phoneMedia = {
    documentResult: {
      canceled: false,
      assets: [
        { uri: 'file:///a.pdf', name: 'a.pdf', mimeType: 'application/pdf' },
        { uri: 'file:///b.png', name: 'b.png', mimeType: 'image/png' },
        { uri: 'file:///c', name: 'c' },
      ],
    },
  };
  assert.deepEqual(await nativeMedia.files(), [
    { name: 'a.pdf', mime: 'application/pdf', base64: 'bytes-of:file:///a.pdf' },
    { name: 'b.png', mime: 'image/png', base64: 'bytes-of:file:///b.png', uri: 'file:///b.png' },
    { name: 'c', mime: 'application/octet-stream', base64: 'bytes-of:file:///c' },
  ]);
  assert.deepEqual(g.__phoneMedia.documentOptions, { multiple: true, copyToCacheDirectory: true });
  g.__phoneMedia = { documentResult: { canceled: true, assets: null } };
  assert.deepEqual(await nativeMedia.files(), []);
});
