import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cacheFileName, parseConfig, resolveProfile, ssoProfiles, tokenState } from './aws-sso.mjs';

const CONFIG = `
[default]
region = eu-central-1

# One SSO session per Identity Center user
[sso-session shop]
sso_start_url = https://d-123.awsapps.com/start
sso_region = eu-central-1

[profile shop-admin]
sso_session = shop
sso_account_id = 111111111111
sso_role_name = AdministratorAccess
s3 =
  max_concurrent_requests = 10

[profile shop-readonly]
sso_session = shop
sso_role_name = ReadOnly

[profile legacy]
sso_start_url = https://d-123.awsapps.com/start
sso_role_name = Admin

[profile broken]
sso_session = missing

[profile keys]
region = us-east-1
`;

test('parseConfig reads profiles and sso-sessions, skipping comments and nested values', () => {
  const cfg = parseConfig(CONFIG.replace(/\n/g, '\r\n'));
  assert.equal(cfg.profiles.default.region, 'eu-central-1');
  assert.equal(cfg.sessions.shop.sso_start_url, 'https://d-123.awsapps.com/start');
  assert.deepEqual(cfg.profiles['shop-admin'], {
    sso_session: 'shop',
    sso_account_id: '111111111111',
    sso_role_name: 'AdministratorAccess',
    s3: '',
  });
});

test('ssoProfiles lists only Identity Center profiles', () => {
  assert.deepEqual(ssoProfiles(parseConfig(CONFIG)), ['shop-admin', 'shop-readonly', 'legacy', 'broken']);
});

test('resolveProfile maps a profile to its sso-session', () => {
  const t = resolveProfile(parseConfig(CONFIG), 'shop-readonly');
  assert.equal(t.session, 'shop');
  assert.equal(t.cacheKey, 'shop');
  assert.equal(t.browserKey, 'shop');
  assert.equal(t.roleName, 'ReadOnly');
});

test('resolveProfile keys legacy profiles by start URL', () => {
  const t = resolveProfile(parseConfig(CONFIG), 'legacy');
  assert.equal(t.session, null);
  assert.equal(t.cacheKey, 'https://d-123.awsapps.com/start');
  assert.equal(t.browserKey, 'legacy');
});

test('resolveProfile errors on unknown, broken and non-SSO profiles', () => {
  const cfg = parseConfig(CONFIG);
  assert.throws(() => resolveProfile(cfg, 'nope'), /No profile "nope".*shop-admin/);
  assert.throws(() => resolveProfile(cfg, 'broken'), /no \[sso-session missing\]/);
  assert.throws(() => resolveProfile(cfg, 'keys'), /not an Identity Center/);
});

test('cacheFileName is the SHA-1 hex of the key, as the AWS CLI names it', () => {
  assert.equal(cacheFileName('abc'), 'a9993e364706816aba3e25717850c26c9cd0d89d.json');
});

test('tokenState', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  assert.equal(tokenState(null, now).state, 'none');
  assert.equal(tokenState({ expiresAt: '2026-01-01T13:00:00Z' }, now).state, 'valid');
  assert.equal(tokenState({ expiresAt: '2026-01-01T11:00:00Z' }, now).state, 'expired');
  assert.equal(
    tokenState({ expiresAt: '2026-01-01T11:00:00Z', refreshToken: 'r', registrationExpiresAt: '2026-03-01T00:00:00Z' }, now).state,
    'renewable',
  );
  assert.equal(
    tokenState({ expiresAt: '2026-01-01T11:00:00Z', refreshToken: 'r', registrationExpiresAt: '2025-12-01T00:00:00Z' }, now).state,
    'expired',
  );
});
