import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Encryption for Gmail refresh tokens at rest.
 *
 * AES-256-GCM rather than AES-CBC because GCM is *authenticated*: a tampered or
 * truncated ciphertext fails loudly on decrypt instead of yielding plausible
 * garbage that the Gmail client would then try to use. A refresh token is a
 * long-lived credential to somebody's mailbox — silent corruption is not an
 * acceptable failure mode.
 */

const ALGORITHM = 'aes-256-gcm'
const KEY_BYTES = 32
/** 96 bits is the GCM-recommended IV size. */
const IV_BYTES = 12
const AUTH_TAG_BYTES = 16

export class EncryptionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EncryptionError'
  }
}

/**
 * Read and validate the key.
 *
 * Deliberately strict: a short or malformed key must fail at the first
 * encryption attempt rather than silently producing tokens nobody can decrypt.
 * Resolved per call so a test can set the variable after import.
 */
export function getEncryptionKey(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY
  if (!raw) {
    throw new EncryptionError(
      'TOKEN_ENCRYPTION_KEY is not set. Generate one with: openssl rand -base64 32',
    )
  }

  let key: Buffer
  try {
    key = Buffer.from(raw, 'base64')
  } catch {
    throw new EncryptionError('TOKEN_ENCRYPTION_KEY is not valid base64')
  }

  if (key.length !== KEY_BYTES) {
    throw new EncryptionError(
      `TOKEN_ENCRYPTION_KEY must decode to exactly ${KEY_BYTES} bytes, got ${key.length}. Generate one with: openssl rand -base64 32`,
    )
  }

  return key
}

export type EncryptedValue = {
  ciphertext: string
  iv: string
  authTag: string
}

/**
 * Encrypt a secret.
 *
 * The three parts are returned separately (and stored in three columns) rather
 * than concatenated into one string, so a partial write can never look like a
 * valid token — it fails the auth tag check instead.
 */
export function encrypt(plaintext: string): EncryptedValue {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new EncryptionError('Refusing to encrypt an empty value')
  }

  const key = getEncryptionKey()
  // A fresh random IV per encryption. Reusing an IV under the same key destroys
  // GCM's security guarantees entirely.
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGORITHM, key, iv)

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])

  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  }
}

/**
 * Decrypt a secret, throwing if it has been tampered with.
 *
 * Every failure path raises the same EncryptionError message, so nothing about
 * *why* decryption failed leaks to a caller.
 */
export function decrypt(value: EncryptedValue): string {
  const key = getEncryptionKey()

  const iv = Buffer.from(value.iv, 'base64')
  const authTag = Buffer.from(value.authTag, 'base64')
  const ciphertext = Buffer.from(value.ciphertext, 'base64')

  if (iv.length !== IV_BYTES) throw new EncryptionError('Could not decrypt stored token')
  if (authTag.length !== AUTH_TAG_BYTES) throw new EncryptionError('Could not decrypt stored token')

  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv)
    decipher.setAuthTag(authTag)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  } catch {
    // Wrong key, tampered ciphertext, or a rotated TOKEN_ENCRYPTION_KEY. All
    // mean the same thing operationally: the user must reconnect Gmail.
    throw new EncryptionError('Could not decrypt stored token')
  }
}

/**
 * Constant-time string comparison, for the cron bearer token.
 *
 * A plain `===` on a secret leaks its prefix through timing. Lengths are
 * compared first because timingSafeEqual throws on a length mismatch — and the
 * length of a rejected guess is not sensitive.
 */
export function safeCompare(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}
