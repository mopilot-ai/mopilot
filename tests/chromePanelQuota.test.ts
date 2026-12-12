// Projects exhausted-plan failures as history rows without mistaking an HTTP status for quota.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { rowsOf } = require('../electron/capabilities/browser/chromePanelLive.cjs');

test('a provider-classified exhausted turn gets a limit row, but generic 400 and short throttles do not', () => {
  const failed = (error: object, items: object[] = []) => ({ id: 'turn', sourceSession: 's', status: 'failed', error, items });
  assert.equal(rowsOf([failed({ codexErrorInfo: 'usageLimitExceeded', message: 'HTTP 400' })]).rows[0]?.limit, true);
  assert.equal(rowsOf([failed({ message: 'API Error: 400 {"code":"usage_limit_reached"}' })]).rows[0]?.limit, true);
  for (const status of [400, 401, 403, 429]) {
    const error = {
      codexErrorInfo: { responseStreamConnectionFailed: { httpStatusCode: status } },
      message: 'Request failed',
      additionalDetails: '{"error":{"type":"usage_limit_reached"}}',
    };
    assert.equal(rowsOf([failed(error)]).rows[0]?.limit ?? false, status === 400 || status === 429);
  }
  assert.equal(rowsOf([failed({ message: 'HTTP 400', additionalDetails: '{"type":"insufficient_quota"}' })]).rows[0]?.limit, true);
  assert.deepEqual(rowsOf([failed({ message: 'HTTP 400: invalid attachment' })]).rows, []);
  assert.deepEqual(
    rowsOf([failed({ message: 'HTTP 400 {"error":{"code":"invalid_request_error","details":{"input":{"type":"insufficient_quota"}}}}' })])
      .rows,
    [],
  );
  assert.deepEqual(rowsOf([failed({ codexErrorInfo: 'rateLimitExceeded', message: 'Try again in 10s' })]).rows, []);
  const existing = { type: 'statusNote', kind: 'limit', id: 'typed', text: 'You have hit your usage limit.' };
  assert.equal(rowsOf([failed({ message: 'Usage limit reached' }, [existing])]).rows.length, 1);
});
