import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertTargetUrlAllowed,
  isPrivateOrSpecialIp,
} from '../../server/security/targetPolicy.js';

describe('targetPolicy', () => {
  const prev = { ...process.env };

  after(() => {
    for (const k of Object.keys(process.env)) {
      if (!(k in prev)) {
        delete process.env[k];
      }
    }
    Object.assign(process.env, prev);
  });

  before(() => {
    delete process.env.TARGET_ALLOW_PRIVATE;
    delete process.env.TARGET_ALLOWLIST;
    delete process.env.TARGET_DENYLIST;
  });

  it('allows public https URLs', () => {
    const r = assertTargetUrlAllowed('https://httpbingo.org/get');
    assert.equal(r.ok, true);
  });

  it('blocks private IPs by default', () => {
    assert.equal(isPrivateOrSpecialIp('127.0.0.1'), true);
    assert.equal(isPrivateOrSpecialIp('10.0.0.5'), true);
    assert.equal(assertTargetUrlAllowed('http://127.0.0.1/').ok, false);
    assert.equal(assertTargetUrlAllowed('http://169.254.169.254/latest').ok, false);
  });

  it('blocks localhost hostname', () => {
    assert.equal(assertTargetUrlAllowed('http://localhost:8080/').ok, false);
  });

  it('honors TARGET_ALLOWLIST', () => {
    process.env.TARGET_ALLOWLIST = 'api.example.com';
    assert.equal(assertTargetUrlAllowed('https://api.example.com/v1').ok, true);
    assert.equal(assertTargetUrlAllowed('https://evil.com/').ok, false);
    delete process.env.TARGET_ALLOWLIST;
  });
});
