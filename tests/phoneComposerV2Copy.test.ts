// The rebuilt composer's words come from the phone's catalogs (plan R6, D14): every key has English and Chinese, a language switch changes the lines at once, and a plural key picks its form.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const copyPath = '../mobile/src/ui/composer/copy';
const i18nPath = '../mobile/src/ui/i18n';
const { copy, COPY_KEYS, catalogKey } = await import(copyPath);
const { showLocale, missingKeys } = await import(i18nPath);
after(() => showLocale('en'));

test('every composer key is in both catalogs: no key falls back to English or shows its own name', async () => {
  for (const locale of ['en', 'zh-Hans'] as const) {
    await showLocale(locale);
    missingKeys.length = 0;
    for (const key of COPY_KEYS) {
      const line = copy(key, { value: 'v', name: 'n', count: 2, percent: 5, window: 'w', reason: 'r', project: 'p' });
      assert.ok(line && !line.includes('composerUi.'), `${locale} ${key}`);
    }
    assert.deepEqual(missingKeys, []);
  }
});

test('switching the language changes the composer’s lines at once, and variables are filled', async () => {
  await showLocale('en');
  assert.equal(copy('composer.send'), 'Send message');
  assert.equal(copy('composer.menu.computer', { name: 'Studio' }), 'Computer · Studio');
  await showLocale('zh-Hans');
  assert.equal(copy('composer.send'), '发送消息');
  assert.equal(copy('composer.menu.computer', { name: 'Studio' }), '电脑 · Studio');
});

test('a dotted key becomes the catalog’s camel-case key and a plural suffix stays', () => {
  assert.equal(catalogKey('composer.queued.a11y.edit'), 'composerUi.queuedA11yEdit');
  assert.equal(catalogKey('composer.menu.attach_other'), 'composerUi.menuAttach_other');
  assert.equal(catalogKey('composer.send'), 'composerUi.send');
});
