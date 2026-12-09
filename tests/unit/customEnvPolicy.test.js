import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateCustomEnv, buildMinimalSpawnEnv } from '../../server/security/customEnvPolicy.js';

describe('customEnvPolicy', () => {
  it('accepts safe keys', () => {
    const r = validateCustomEnv({ BASE_URL: 'https://example.com', MY_TOKEN: 'x' });
    assert.equal(r.ok, true);
    assert.equal(r.normalized.BASE_URL, 'https://example.com');
  });

  it('rejects dangerous keys', () => {
    assert.equal(validateCustomEnv({ PATH: '/tmp' }).ok, false);
    assert.equal(validateCustomEnv({ LD_PRELOAD: 'x' }).ok, false);
    assert.equal(validateCustomEnv({ NODE_OPTIONS: '--inspect' }).ok, false);
    assert.equal(validateCustomEnv({ HTTP_PROXY: 'http://evil' }).ok, false);
  });

  it('builds minimal spawn env without cloning secrets', () => {
    const env = buildMinimalSpawnEnv(
      { BASE_URL: 'https://httpbingo.org' },
      { PATH: '/usr/bin', JWT_SECRET: 'super-secret', HOME: '/home/u' }
    );
    assert.equal(env.PATH, '/usr/bin');
    assert.equal(env.BASE_URL, 'https://httpbingo.org');
    assert.equal(env.JWT_SECRET, undefined);
    assert.equal(env.NODE_ENV, 'production');
  });

  it('rejects private BASE_URL in customEnv', () => {
    assert.equal(validateCustomEnv({ BASE_URL: 'http://127.0.0.1/' }).ok, false);
  });
});
