import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptApiConnectionSecret,
  encryptApiConnectionSecret,
  maskApiConnectionSecret,
} from '../lib/api-connections/secrets.ts';
import { isApiConnectionProvider, parseApiConnectionProvider } from '../lib/api-connections/providers.ts';
import { jsonSafeInsertId } from '../lib/api-connections/serialization.ts';
import { getTrendTrackApiKey } from '../lib/trendtrack/api-key.ts';

const encryptionEnv = {
  NODE_ENV: 'test',
  API_CONNECTIONS_ENCRYPTION_KEY: 'test-only-api-connections-encryption-key',
} as NodeJS.ProcessEnv;

test('TrendTrack secrets round-trip through an authenticated enc:v1 envelope', () => {
  const envelope = encryptApiConnectionSecret('tt_secret_123456789', encryptionEnv);
  assert.match(envelope, /^enc:v1:/);
  assert.equal(envelope.includes('tt_secret_123456789'), false);
  assert.equal(decryptApiConnectionSecret(envelope, encryptionEnv), 'tt_secret_123456789');
  assert.equal(maskApiConnectionSecret('tt_secret_123456789'), 'tt_secre••••••••6789');
});

test('TrendTrack secret tampering fails authentication without returning plaintext', () => {
  const envelope = encryptApiConnectionSecret('tt_secret_123456789', encryptionEnv);
  const [prefix, version, iv, ciphertext, tag] = envelope.split(':');
  const tamperedCiphertext = `${ciphertext[0] === 'A' ? 'B' : 'A'}${ciphertext.slice(1)}`;
  const tampered = [prefix, version, iv, tamperedCiphertext, tag].join(':');
  assert.throws(() => decryptApiConnectionSecret(tampered, encryptionEnv), /decrypt|invalid|authenticate/i);
});

test('JWT_SECRET is the encryption derivation fallback when the dedicated key is absent', () => {
  const jwtOnlyEnv = { NODE_ENV: 'production', JWT_SECRET: 'production-jwt-test-secret' } as NodeJS.ProcessEnv;
  const envelope = encryptApiConnectionSecret('jwt-derived-trendtrack-key', jwtOnlyEnv);
  assert.equal(decryptApiConnectionSecret(envelope, jwtOnlyEnv), 'jwt-derived-trendtrack-key');
});

test('provider validation accepts the fixed allowlist including TrendTrack and rejects arbitrary strings', () => {
  assert.equal(isApiConnectionProvider('trendtrack'), true);
  assert.equal(parseApiConnectionProvider(' trendtrack '), 'trendtrack');
  assert.equal(parseApiConnectionProvider('attacker-controlled-provider'), null);
  assert.equal(parseApiConnectionProvider(123), null);
});

test('database BigInt insert ids are converted before JSON serialization', () => {
  const id = jsonSafeInsertId(BigInt(42));
  assert.equal(id, '42');
  assert.doesNotThrow(() => JSON.stringify({ id }));
});

test('saved encrypted TrendTrack connection takes precedence over environment fallback', async () => {
  const saved = encryptApiConnectionSecret('saved-trendtrack-key', encryptionEnv);
  let reads = 0;
  const key = await getTrendTrackApiKey({
    env: { ...encryptionEnv, TRENDTRACK_API_KEY: 'environment-key' },
    queryLatest: async () => { reads += 1; return saved; },
  });
  assert.equal(key, 'saved-trendtrack-key');
  assert.equal(reads, 1);
});

test('saved plaintext is rejected instead of extending plaintext-at-rest compatibility', async () => {
  await assert.rejects(
    () => getTrendTrackApiKey({
      env: { ...encryptionEnv, TRENDTRACK_API_KEY: 'environment-key' },
      queryLatest: async () => 'legacy-plaintext-trendtrack-key',
    }),
    /decrypt|invalid|authenticate/i,
  );
});

test('TrendTrack resolver falls back to the environment and reports a missing key without DB rereads', async () => {
  let reads = 0;
  const fallback = await getTrendTrackApiKey({
    env: { ...encryptionEnv, TRENDTRACK_API_KEY: ' environment-key ' },
    queryLatest: async () => { reads += 1; return null; },
  });
  assert.equal(fallback, 'environment-key');
  assert.equal(reads, 1);

  const missing = await getTrendTrackApiKey({
    env: encryptionEnv,
    queryLatest: async () => { reads += 1; return null; },
  });
  assert.equal(missing, null);
  assert.equal(reads, 2);
});

test('production secret encryption fails closed without a configured derivation secret', () => {
  assert.throws(
    () => encryptApiConnectionSecret('never-plaintext', { NODE_ENV: 'production' } as NodeJS.ProcessEnv),
    /API_CONNECTIONS_ENCRYPTION_KEY|JWT_SECRET/,
  );
});
