import { Brand, Data, Effect, Encoding } from 'effect'

/**
 * Raised when `globalThis.crypto.subtle` is missing or its digest refuses.
 *
 * @remarks
 * Every archive attachment carries a SHA-256, so this is not recoverable by
 * storing less. In practice it means an insecure origin (browsers gate
 * `crypto.subtle` on secure contexts) or a runtime below the project's floor —
 * an environment defect rather than a per-file problem.
 */
class DigestUnavailable extends Data.TaggedError('DigestUnavailable')<{
  readonly reason: string
}> {}

/**
 * The base64 SHA-256 of a file's bytes, the digest a source file's
 * `Attachment.hash` carries. Only {@link sha256Base64} makes one, so a
 * string that is not a digest of some bytes cannot stand in for it.
 */
type ContentHash = string & Brand.Brand<'ContentHash'>

const ContentHash = Brand.nominal<ContentHash>()

/**
 * A view of `bytes` over an `ArrayBuffer`, what `crypto.subtle.digest`'s
 * `BufferSource` parameter requires: the same memory when `bytes` is over
 * one, which every file read or decoded is, and a copy only when it is over
 * a `SharedArrayBuffer`.
 */
const overArrayBuffer = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => {
  const { buffer } = bytes
  return buffer instanceof ArrayBuffer
    ? new Uint8Array(buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes)
}

/**
 * The base64-encoded SHA-256 of `bytes`, matching FHIR's `Attachment.hash`
 * (a `base64Binary`).
 *
 * @remarks
 * The standard digest, no project-specific behaviour, the same as
 * `web-trace-core`'s `sha256Base64`, kept here so `importer-fundamentals`
 * (the home of the shared source-file codec, `PickedFile.FromDocumentReference`) needs
 * no dependency on `web-trace-core`. Web Crypto rather than `node:crypto`:
 * the importer runs in a WebView, and Web Crypto's digest is
 * `Promise`-returning, which is why it is an `Effect`.
 *
 * @param bytes - The raw file bytes
 * @returns The digest, base64-encoded
 */
const sha256Base64 = (bytes: Uint8Array): Effect.Effect<ContentHash, DigestUnavailable> =>
  Effect.suspend(() =>
    globalThis.crypto?.subtle === undefined
      ? Effect.fail(
          new DigestUnavailable({
            reason:
              'globalThis.crypto.subtle is unavailable (insecure context or unsupported runtime)',
          })
        )
      : Effect.tryPromise({
          try: async () =>
            ContentHash(
              Encoding.encodeBase64(
                new Uint8Array(
                  await globalThis.crypto.subtle.digest('SHA-256', overArrayBuffer(bytes))
                )
              )
            ),
          catch: (cause) =>
            new DigestUnavailable({ reason: `SHA-256 digest failed: ${String(cause)}` }),
        })
  )

export { type ContentHash, DigestUnavailable, sha256Base64 }
