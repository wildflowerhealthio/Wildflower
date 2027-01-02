import { DateTime, Effect, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as StagedBatch from '../staged-batch.ts'
import { identifyLocalFile, type ReadableFile } from './local-file.ts'

/**
 * `identifyLocalFile` is how every local file is staged: it reads the bytes
 * and asks each registered format's `detect` in turn, staging the file as recognised
 * by the first that claims it, or as not recognised when none does. The check
 * is syntactic — the full parse runs in `decode`, so no format's decoder runs
 * at staging time.
 */

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)

const MODIFIED_AT = DateTime.unsafeMake('2026-10-31T12:00:00Z')

/** A file that reads back `bytes`, without constructing a DOM `File`. */
const fileOf = (name: string, bytes: Uint8Array): ReadableFile => ({
  name,
  lastModified: MODIFIED_AT.epochMillis,
  arrayBuffer: (): Promise<ArrayBuffer> => {
    // Copy into a fresh ArrayBuffer so the promise resolves to a plain ArrayBuffer regardless of the underlying view.
    const copy = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(copy).set(bytes)
    return Promise.resolve(copy)
  },
})

const identify = (file: ReadableFile): Promise<StagedBatch.LocalFile> =>
  Effect.runPromise(identifyLocalFile(file))

/** The recognised file `staged` is, or a failure naming what it is instead. */
const recognised = (
  staged: StagedBatch.LocalFile
): Extract<StagedBatch.LocalFile, { _tag: 'Recognised' }> => {
  if (staged._tag !== 'Recognised')
    throw new Error(`expected a recognised file, got ${staged._tag}`)
  return staged
}

describe('identifyLocalFile', () => {
  /** Byte-array equality that survives jsdom's cross-realm `Uint8Array`. */
  const sameBytes = (actual: Uint8Array, expected: Uint8Array): void => {
    expect(actual.length).toBe(expected.length)
    for (let i = 0; i < expected.length; i += 1) expect(actual[i]).toBe(expected[i])
  }

  it('should stage a HAR file whose bytes look like JSON as recognised, with its name, bytes and modified time', async () => {
    // Arrange
    const bytes = bytesOf('{"log":{"version":"1.2"}}')

    // Act
    const staged = recognised(await identify(fileOf('portal-session.har', bytes)))

    // Assert
    expect(staged.format).toBe('har')
    expect(staged.file.fileName).toBe('portal-session.har')
    expect(staged.file.lastModified).toEqual(Option.some(MODIFIED_AT))
    sameBytes(staged.file.bytes, bytes)
  })

  it('should recognise a PDF file by its magic bytes even without a .pdf extension', async () => {
    // Arrange
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])

    // Act
    const staged = recognised(await identify(fileOf('unknown', bytes)))

    // Assert
    expect(staged.format).toBe('lifelabs-pdf')
    expect(staged.file.fileName).toBe('unknown')
    sameBytes(staged.file.bytes, bytes)
  })

  it('should stage a file no registered format claims as not recognised, by its name and the hash of its bytes', async () => {
    // Arrange — no bytes, whose SHA-256 is well known
    const empty = fileOf('empty.txt', new Uint8Array())

    // Act
    const staged = await identify(empty)

    // Assert
    expect(staged).toEqual(
      StagedBatch.LocalFile.Unrecognised({
        fileName: 'empty.txt',
        contentHash: '47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=',
      })
    )
  })

  it('should give two files one hash when their bytes are the same, whatever their names', async () => {
    // Arrange
    const bytes = bytesOf('{"log":{"version":"1.2"}}')

    // Act
    const [first, renamedCopy, other] = await Promise.all([
      identify(fileOf('a.har', bytes)),
      identify(fileOf('a (1).har', bytes)),
      identify(fileOf('a.har', bytesOf('{"log":{"version":"1.1"}}'))),
    ])

    // Assert
    expect(renamedCopy.contentHash).toBe(first.contentHash)
    expect(other.contentHash).not.toBe(first.contentHash)
  })

  it('should recognise a file by the first registered format that claims it, in registry order', async () => {
    // Arrange — JSON-shaped bytes named `.pdf`: HAR, registered first, claims
    // them by their shape before LifeLabs PDF would by the name
    const jsonNamedPdf = fileOf('capture.pdf', bytesOf('{"log":{}}'))

    // Act
    const staged = recognised(await identify(jsonNamedPdf))

    // Assert
    expect(staged.format).toBe('har')
  })
})
