// What is greyed out while others see the screen, and what stays visible (shared/privateDetails.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPrivate, isAccountName, maskPrivate, MASK } from '../shared/privateDetails.mjs';

const found = (text: string, names?: string[]) => findPrivate(text, names).map(([a, b]) => text.slice(a, b));

test('hides mail, keys, phones, addresses, home names and account names', () => {
  const cases: [string, string][] = [
    ['write to ann.lee+x@example.co.uk.', 'ann.lee+x@example.co.uk'],
    ['key sk-ant-api03-Ab3dEf6hIj9kLm2nOp5q.', 'sk-ant-api03-Ab3dEf6hIj9kLm2nOp5q'],
    ['OPENAI=sk-proj-Ab3dEf6hIj9kLm2nOp5qRs', 'sk-proj-Ab3dEf6hIj9kLm2nOp5qRs'],
    ['ghp_Ab3dEf6hIj9kLm2nOp5qRs8t', 'ghp_Ab3dEf6hIj9kLm2nOp5qRs8t'],
    ['github_pat_11ABCDE0123456789_Ab3dEf6hIj9k', 'github_pat_11ABCDE0123456789_Ab3dEf6hIj9k'],
    ['AIzaSyA1b2C3d4E5f6G7h8I9j0', 'AIzaSyA1b2C3d4E5f6G7h8I9j0'],
    ['id AKIAIOSFODNN7EXAMPLE', 'AKIAIOSFODNN7EXAMPLE'],
    ['Bearer eyJhbGciOiJI.eyJzdWIiOiIx.SflKxwRJSMeKK', 'eyJhbGciOiJI.eyJzdWIiOiIx.SflKxwRJSMeKK'],
    ['call +1 (415) 555-0132 now', '+1 (415) 555-0132'],
    ['call +442079460958', '+442079460958'],
    ['call +33 1 23 45 67', '+33 1 23 45 67'],
    ['call (415) 555-0132', '(415) 555-0132'],
    ['call 415-555-0132', '415-555-0132'],
    ['call 138 1234 5678', '138 1234 5678'],
    ['ssh 10.0.12.7:22', '10.0.12.7'],
    ['at 2001:db8::8a2e:370:7334 now', '2001:db8::8a2e:370:7334'],
    ['at 2001:0db8:0000:0000:0000:8a2e:0370:7334', '2001:0db8:0000:0000:0000:8a2e:0370:7334'],
    ['cd /Users/annlee/work', 'annlee'],
    ['in /home/bob.', 'bob'],
    ['C:\\Users\\Ann Lee\\Desktop', 'Ann Lee'],
    ['"C:\\\\Users\\\\ann"', 'ann'],
  ];
  for (const [text, hidden] of cases) assert.deepEqual(found(text), [hidden], text);
  assert.deepEqual(found('Signed in as Ann Lee (annlee).', ['Ann Lee', 'annlee', 'an']), ['Ann Lee', 'annlee']);
});

test('leaves ordinary code and numbers visible', () => {
  for (const text of [
    '2026-12-25 12:30:45 +05:30',
    'version 1.2.3.4 and v10.0.0.1 and 140.0.7339.41',
    'commit a2fcd9d914c3d3cbafa9 port 5173 line 1024:17',
    'lines +12345678 -200, total 4155550132',
    'listen on 127.0.0.1, 0.0.0.0, ::1 and ::',
    'std::vector a::b Foo::Bad dead::beef 00:1a:2b:3c:4d:5e 1::2::3 12345:: 1:::2',
    'sk-loading-spinner-wrapper-large risk-assessment-Ab3dEf6hIj9kLm2nOp5q',
    'npm i react@18.3.1, icon@2x.png, git@github.com:org/repo.git',
    '/Users/Shared/x /home/$USER /Users/<name> C:\\Users\\Public\\a ./home/...',
    '555-123-456 and 111.222.3333',
  ])
    assert.deepEqual(found(text, ['an']), [], text);
});

test('masks every hit, and overlapping hits once', () => {
  assert.equal(maskPrivate('a@b.io, 10.1.2.3!'), `${MASK}, ${MASK}!`);
  assert.equal(maskPrivate('mail ann@b.io', ['ann', 'ann@b']), `mail ${MASK}`);
  assert.equal(maskPrivate('nothing'), 'nothing');
});

test('a name of two Chinese characters is hidden; a Latin one needs three', () => {
  const chinese = '\u674e\u56db';
  assert.deepEqual(found(`\u4f60\u597d ${chinese}\uff0c`, [chinese]), [chinese]);
  assert.deepEqual(found(`signed in: ${chinese}`, [chinese, '\u674e']), [chinese]);
  assert.equal(isAccountName('jd'), false);
  assert.equal(isAccountName('ann'), true);
});

test('a common word that is an account name greys nothing', () => {
  const text = 'npm run dev; ran the dev server as admin, then Test user';
  assert.deepEqual(found(text, ['dev', 'admin', 'Test', 'user', '\u7ba1\u7406\u5458', 'no-reply']), []);
  // its whole address and its home folder are still private
  assert.deepEqual(found('dev@acme.com in /Users/admin/x', ['dev', 'admin']), ['dev@acme.com', 'admin']);
});
