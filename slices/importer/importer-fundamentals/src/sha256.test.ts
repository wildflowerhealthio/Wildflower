import { Effect } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { sha256Base64 } from './sha256.ts'

/** The base64 SHA-256 of `abc`, FIPS 180-2's first test vector. */
const ABC_DIGEST = 'ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0='

const digestOf = (bytes: Uint8Array): Promise<string> => Effect.runPromise(sha256Base64(bytes))

describe('sha256Base64', () => {
  it('should give the standard digest, base64-encoded', async () => {
    expect(await digestOf(new TextEncoder().encode('abc'))).toBe(ABC_DIGEST)
  })

  it('should digest only the bytes a view spans, not the whole buffer under it', async () => {
    // Arrange
    const whole = new TextEncoder().encode('xxabcyy')

    // Act
    const digest = await digestOf(whole.subarray(2, 5))

    // Assert
    expect(digest).toBe(ABC_DIGEST)
  })

  it('should digest bytes over a SharedArrayBuffer, which Web Crypto refuses', async () => {
    // Arrange
    const shared = new Uint8Array(new SharedArrayBuffer(3))
    shared.set(new TextEncoder().encode('abc'))

    // Act
    const digest = await digestOf(shared)

    // Assert
    expect(digest).toBe(ABC_DIGEST)
  })
})
