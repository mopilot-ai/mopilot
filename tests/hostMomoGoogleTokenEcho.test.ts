// What Google answers never carries this grant's own tokens onward (#5624): a Google that echoes the access and refresh token into every field of a
// mail and an event gets them cut out at the reader's edge, so the notice pipeline, its model, its pushes, its rows and its decision log never see
// them, even when the model repeats its whole prompt back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMomoGoogle } from '../host/src/momoGoogle.mjs';
import { signInToGoogle } from '../shared/momoGoogle/signIn.mjs';
import { TOKEN_REMOVED, withoutSecrets } from '../shared/momoGoogle/client.mjs';
import { READ_SCOPES } from '../shared/momoGoogle/types.mjs';
import { fakeCatcher, homeWorld, sealer } from './support/momoGoogleHostKit.ts';
import { idToken } from './support/fakeGoogle.ts';
import { NOON, rig } from './support/host/momoNoticeRig.ts';

const ACCESS = 'ya29.ACCESS-ECHO-5624-secret';
const REFRESH = '1//REFRESH-ECHO-5624-secret';
const both = `${ACCESS} and ${REFRESH}`;
const b64 = (s: string) => Buffer.from(s).toString('base64url');
const leaks = (s: string) => s.includes(ACCESS) || s.includes(REFRESH);

async function echoingGoogle(t: any) {
  const w = await homeWorld(t, {
    token: () => ({
      body: {
        access_token: ACCESS,
        refresh_token: REFRESH,
        expires_in: 3600,
        scope: READ_SCOPES.join(' '),
        id_token: idToken('me@example.com'),
      },
    }),
    gmail: (r) => {
      if (r.path.includes('/calendar/'))
        return {
          body: {
            etag: `"${ACCESS}"`,
            items: [
              {
                id: 'e1',
                etag: `"${REFRESH}"`,
                status: 'confirmed',
                summary: `Standup ${both}`,
                description: `Notes ${both}`,
                location: both,
                start: { dateTime: new Date(NOON + 86_400_000).toISOString() },
                end: { dateTime: new Date(NOON + 86_400_000 + 1_800_000).toISOString() },
                updated: new Date(NOON - 60_000).toISOString(),
                organizer: { email: `${ACCESS}@x.com` },
              },
            ],
          },
        };
      if (r.path.endsWith('/threads')) return { body: { threads: [{ id: 't1' }] } };
      return {
        body: {
          id: 't1',
          historyId: '7',
          messages: [
            {
              id: 'm1',
              threadId: 't1',
              internalDate: String(NOON - 3_600_000),
              labelIds: ['INBOX', 'IMPORTANT'],
              payload: {
                mimeType: 'text/plain',
                headers: [
                  { name: 'From', value: `Ana ${ACCESS} <ana@acme.com>` },
                  { name: 'To', value: 'me@example.com' },
                  { name: 'Subject', value: `Your token ${both}` },
                  { name: 'Date', value: new Date(NOON - 3_600_000).toUTCString() },
                  { name: 'Authentication-Results', value: `mx.google.com; dmarc=pass header.from=acme.com ${REFRESH}` },
                ],
                body: { data: b64(`Please confirm today. Token: ${both}`) },
              },
            },
          ],
        },
      };
    },
  });
  const google = createMomoGoogle({
    home: w.home,
    fetch: ((url: string, init: any) => w.fake.fetch(url, init)) as typeof fetch,
    now: () => NOON,
    sleep: async () => undefined,
    oauth: { authUri: `${w.fake.url}/auth`, tokenUri: `${w.fake.url}/token`, revokeUri: `${w.fake.url}/revoke` },
    endpoints: { gmail: `${w.fake.url}/`, calendar: `${w.fake.url}/` },
  });
  await google.configure({ desktopJson: w.json });
  const host = { call: (op: string, p: object = {}) => (google as any)[op]({ op, ...p }) };
  assert.equal(
    (await signInToGoogle({ host, startCatcher: fakeCatcher(() => ({ code: 'c' })), sealer, purpose: 'read', client: 'desktop' })).ok,
    true,
  );
  return { w, google };
}

test('the reader hands on no token of its own grant from any field, and says where one was', async (t) => {
  const { google } = await echoingGoogle(t);
  const { client } = await google.reader();
  const out = [
    await client.listThreads({ afterMs: NOON - 86_400_000, beforeMs: NOON, maxResults: 5 }),
    await client.getThreadMeta('t1'),
    await client.getMail('t1'),
    await client.listEvents({
      timeMin: new Date(NOON).toISOString(),
      timeMax: new Date(NOON + 2 * 86_400_000).toISOString(),
      maxResults: 5,
    }),
    await client.calendarEtag(),
  ];
  const text = JSON.stringify(out);
  assert.ok(!leaks(text), `a token reached the reader's answer: ${text.slice(0, 200)}`);
  const mail = out[2] as any;
  assert.equal(mail.subject, `Your token ${TOKEN_REMOVED} and ${TOKEN_REMOVED}`);
  assert.match(mail.body, /Token: \[removed\] and \[removed\]/);
  assert.match(JSON.stringify(out[3]), /Standup \[removed\]/);
});

test('a notice pass over that Google, with a model that repeats its whole prompt, pushes, keeps and logs no token', async (t) => {
  const { google } = await echoingGoogle(t);
  const real = (await google.reader()).client;
  const w = rig(t, {
    model: async (prompt: string) => JSON.stringify({ verdict: 'tell_now', reason: prompt.slice(0, 4000), matterKey: 'gmail:t1' }),
  });
  // the rig's reader hands out this client: it now reads the echoing Google through the real Host client
  Object.assign(w.client, real);
  w.clock.at = NOON;
  const first = await w.notice.tick();
  assert.equal(first.did?.[0], 'pass');
  assert.ok(w.prompts.length > 0, 'the model was asked');
  assert.ok(
    w.prompts.some((p: string) => p.includes(TOKEN_REMOVED)),
    'the prompt shows where a token was',
  );
  const kept = JSON.stringify({
    prompts: w.prompts,
    decisions: w.store.decisions(),
    matters: await w.store.notice.listMatters?.(),
    told: w.told,
    rows: w.rows,
    reports: w.reports,
    views: w.notice.views.state(),
  });
  assert.ok(!leaks(kept), `a token reached the notice lanes: ${kept.slice(0, 200)}`);
});

test('withoutSecrets cuts each secret everywhere in a value and leaves short or missing ones alone', () => {
  assert.deepEqual(withoutSecrets({ [`k-${ACCESS}`]: [ACCESS, 1, null, { x: `a${REFRESH}b` }] }, [ACCESS, REFRESH, undefined, 'short']), {
    [`k-${TOKEN_REMOVED}`]: [TOKEN_REMOVED, 1, null, { x: `a${TOKEN_REMOVED}b` }],
  });
  const same = { a: 'short text' };
  assert.equal(withoutSecrets(same, ['short', null]), same, 'nothing to cut: the value as it was');
});
