import {describe, expect, it} from 'vitest';

import {hashPassword, verifyPassword} from '../src/lib/password.js';
import {signPayload, verifySignature} from '../src/lib/signature.js';
import {assertPublicUrl, isPrivateAddress} from '../src/lib/ssrf.js';

describe('webhook signatures', () => {
  it('signs and verifies payloads within tolerance', () => {
    const secret = 'whsec_test_secret';
    const body = JSON.stringify({event: 'video.ready'});
    const nowSec = 1_700_000_000;
    const header = signPayload(secret, body, nowSec);

    expect(verifySignature(secret, body, header, {now: nowSec * 1000})).toBe(true);
    expect(verifySignature(secret, body, header, {now: (nowSec + 600) * 1000})).toBe(false);
    expect(verifySignature('wrong', body, header, {now: nowSec * 1000})).toBe(false);
  });
});

describe('SSRF protection', () => {
  it('detects private IPv4 and IPv6 addresses', () => {
    expect(isPrivateAddress('127.0.0.1')).toBe(true);
    expect(isPrivateAddress('10.0.0.1')).toBe(true);
    expect(isPrivateAddress('169.254.169.254')).toBe(true);
    expect(isPrivateAddress('192.168.1.10')).toBe(true);
    expect(isPrivateAddress('::1')).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
  });

  it('rejects private IP URLs when allowPrivate is false', async () => {
    await expect(assertPublicUrl('http://127.0.0.1:8080/hook', false)).rejects.toThrow(/private/i);
    await expect(assertPublicUrl('http://127.0.0.1:8080/hook', true)).resolves.toBeUndefined();
  });
});

describe('password hashing', () => {
  it('hashes and verifies passwords with scrypt', async () => {
    const hash = await hashPassword('supersecret123');
    expect(await verifyPassword('supersecret123', hash)).toBe(true);
    expect(await verifyPassword('wrongpassword', hash)).toBe(false);
  });
});
