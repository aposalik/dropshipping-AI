import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ENVELOPE_PREFIX = 'enc:v1:';
const AAD = Buffer.from('sellora:api_connections:trendtrack:v1', 'utf8');
const LOCAL_ONLY_FALLBACK = 'sellora-local-development-only-api-connections-key';

function encryptionKey(env: NodeJS.ProcessEnv): Buffer {
  const configured = env.API_CONNECTIONS_ENCRYPTION_KEY?.trim() || env.JWT_SECRET?.trim();
  if (!configured && env.NODE_ENV === 'production') {
    throw new Error('API_CONNECTIONS_ENCRYPTION_KEY or JWT_SECRET must be configured for TrendTrack API connections.');
  }

  // Local development can use a deterministic fallback so encrypted values
  // remain readable across restarts. README documents that it is never safe
  // for production; production fails closed above.
  const source = configured || LOCAL_ONLY_FALLBACK;
  return createHash('sha256').update(`sellora-api-connections:${source}`, 'utf8').digest();
}

export function isEncryptedApiConnectionSecret(value: string): boolean {
  return value.startsWith(ENVELOPE_PREFIX);
}

export function encryptApiConnectionSecret(plaintext: string, env: NodeJS.ProcessEnv = process.env): string {
  const secret = plaintext.trim();
  if (!secret) throw new Error('API key is required.');

  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(env), iv);
  cipher.setAAD(AAD);
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}${iv.toString('base64url')}:${ciphertext.toString('base64url')}:${tag.toString('base64url')}`;
}

export function decryptApiConnectionSecret(envelope: string, env: NodeJS.ProcessEnv = process.env): string {
  try {
    if (!isEncryptedApiConnectionSecret(envelope)) throw new Error('Invalid encrypted secret envelope.');
    const parts = envelope.slice(ENVELOPE_PREFIX.length).split(':');
    if (parts.length !== 3) throw new Error('Invalid encrypted secret envelope.');
    const [ivPart, ciphertextPart, tagPart] = parts;
    const iv = Buffer.from(ivPart, 'base64url');
    const ciphertext = Buffer.from(ciphertextPart, 'base64url');
    const tag = Buffer.from(tagPart, 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
      throw new Error('Invalid encrypted secret envelope.');
    }

    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(env), iv);
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('TrendTrack API connection secret could not be decrypted or authenticated.');
  }
}

export function maskApiConnectionSecret(secret: string): string {
  const value = secret.trim();
  if (value.length <= 12) return `${value.slice(0, 4)}••••••••${value.slice(-2)}`;
  return `${value.slice(0, 8)}••••••••${value.slice(-4)}`;
}
