import { randomBytes } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { EncryptionError, decrypt, encrypt, safeCompare } from '@/lib/crypto'

const VALID_KEY = randomBytes(32).toString('base64')
let original: string | undefined

beforeEach(() => {
  original = process.env.TOKEN_ENCRYPTION_KEY
  process.env.TOKEN_ENCRYPTION_KEY = VALID_KEY
})

afterEach(() => {
  if (original === undefined) delete process.env.TOKEN_ENCRYPTION_KEY
  else process.env.TOKEN_ENCRYPTION_KEY = original
})

describe('round trip', () => {
  it('recovers the original value', () => {
    const token = '1//0gK9xQfake-refresh-token_value-with-symbols.-_~'
    expect(decrypt(encrypt(token))).toBe(token)
  })

  it('handles unicode and long values', () => {
    for (const value of ['héllo wörld 🎉', 'x'.repeat(4000), 'a']) {
      expect(decrypt(encrypt(value))).toBe(value)
    }
  })

  it('produces a different ciphertext each time for the same input', () => {
    // A fresh random IV per encryption. A deterministic ciphertext would let an
    // observer tell that two users stored the same token.
    const a = encrypt('same-token')
    const b = encrypt('same-token')
    expect(a.ciphertext).not.toBe(b.ciphertext)
    expect(a.iv).not.toBe(b.iv)
    expect(decrypt(a)).toBe(decrypt(b))
  })

  it('never emits the plaintext in any stored field', () => {
    const secret = 'super-secret-refresh-token'
    const encrypted = encrypt(secret)
    for (const field of Object.values(encrypted)) {
      expect(field).not.toContain(secret)
    }
  })
})

describe('tamper detection', () => {
  it('rejects a modified ciphertext', () => {
    // The whole reason for GCM over CBC: tampering fails loudly instead of
    // producing plausible garbage the Gmail client would then try to use.
    const encrypted = encrypt('token')
    const bytes = Buffer.from(encrypted.ciphertext, 'base64')
    bytes[0] ^= 0xff

    expect(() => decrypt({ ...encrypted, ciphertext: bytes.toString('base64') })).toThrow(
      EncryptionError,
    )
  })

  it('rejects a modified auth tag', () => {
    const encrypted = encrypt('token')
    const tag = Buffer.from(encrypted.authTag, 'base64')
    tag[0] ^= 0xff

    expect(() => decrypt({ ...encrypted, authTag: tag.toString('base64') })).toThrow(EncryptionError)
  })

  it('rejects a modified IV', () => {
    const encrypted = encrypt('token')
    const iv = Buffer.from(encrypted.iv, 'base64')
    iv[0] ^= 0xff

    expect(() => decrypt({ ...encrypted, iv: iv.toString('base64') })).toThrow(EncryptionError)
  })

  it('rejects a wrong-length IV or auth tag rather than crashing', () => {
    const encrypted = encrypt('token')
    expect(() => decrypt({ ...encrypted, iv: 'AAAA' })).toThrow(EncryptionError)
    expect(() => decrypt({ ...encrypted, authTag: 'AAAA' })).toThrow(EncryptionError)
  })

  it('rejects a value encrypted under a different key', () => {
    // This is what a rotated TOKEN_ENCRYPTION_KEY looks like: every stored token
    // becomes undecryptable and users must reconnect. No recovery path, by design.
    const encrypted = encrypt('token')
    process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64')
    expect(() => decrypt(encrypted)).toThrow(EncryptionError)
  })

  it('does not leak the reason for failure', () => {
    const encrypted = encrypt('token')
    const tag = Buffer.from(encrypted.authTag, 'base64')
    tag[0] ^= 0xff

    try {
      decrypt({ ...encrypted, authTag: tag.toString('base64') })
      expect.unreachable('should have thrown')
    } catch (error) {
      expect((error as Error).message).toBe('Could not decrypt stored token')
    }
  })
})

describe('key validation', () => {
  it('fails fast when the key is missing', () => {
    delete process.env.TOKEN_ENCRYPTION_KEY
    expect(() => encrypt('token')).toThrow(/TOKEN_ENCRYPTION_KEY is not set/)
  })

  it('fails fast on a wrong-length key, naming the fix', () => {
    // A short key must fail at the first encryption, not silently produce tokens
    // nobody can decrypt later.
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.from('too-short').toString('base64')
    expect(() => encrypt('token')).toThrow(/exactly 32 bytes/)
    expect(() => encrypt('token')).toThrow(/openssl rand -base64 32/)
  })

  it('refuses to encrypt an empty value', () => {
    expect(() => encrypt('')).toThrow(EncryptionError)
  })
})

describe('safeCompare', () => {
  it('matches identical strings', () => {
    expect(safeCompare('secret-token', 'secret-token')).toBe(true)
  })

  it('rejects different strings of equal length', () => {
    expect(safeCompare('secret-token', 'secret-tokeN')).toBe(false)
  })

  it('rejects different lengths without throwing', () => {
    // timingSafeEqual throws on a length mismatch; the length of a rejected
    // guess is not itself sensitive, so comparing lengths first is safe.
    expect(safeCompare('short', 'much-longer-value')).toBe(false)
    expect(safeCompare('', 'x')).toBe(false)
  })

  it('handles empty strings', () => {
    expect(safeCompare('', '')).toBe(true)
  })
})
