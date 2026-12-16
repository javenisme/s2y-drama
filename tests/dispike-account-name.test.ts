import test from 'node:test';
import assert from 'node:assert/strict';
import { accountFirstName } from '../web/src/dispike/accountName.ts';
test('account label prefers first name and falls back to the profile name without changing identity', () => {
  assert.equal(accountFirstName({ user_metadata: { first_name: ' Ada ', full_name: 'Different Name' } }), 'Ada');
  assert.equal(accountFirstName({ user_metadata: { given_name: 'Lin', display_name: 'Different Name' } }), 'Lin');
  assert.equal(accountFirstName({ user_metadata: { display_name: 'Javen Chen' } }), 'Javen');
  assert.equal(accountFirstName({ user_metadata: { full_name: '王小明' } }), '王小明');
  assert.equal(accountFirstName({ user_metadata: { first_name: 3, full_name: ' ', name: 'Ada Lovelace' } }), 'Ada');
  assert.equal(accountFirstName({ email: 'hello@example.test' }), 'hello');
  assert.equal(accountFirstName(undefined), undefined);
});
