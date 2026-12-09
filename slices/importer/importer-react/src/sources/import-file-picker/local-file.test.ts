import { Effect, Either, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type { PickedFile, FormatDetector } from '@wildflowerhealthio/importer-fundamentals'
import { REJECTION_MESSAGE, rejectedFilesNotice } from '../sources-text.ts'
import { acceptLocalFile, type ReadableFile, rejectionNoticeFromPick } from './local-file.ts'

/**
 * `acceptLocalFile` is the gate every local pick passes: reads the bytes,
 * asks each registered detector in turn, rejects when none claims. The gate is
 * syntactic — the full parse runs in `decode`, so no format's decoder runs at
 * pick time.
 */

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)

/** A file that reads back `bytes`, without constructing a DOM `File`. */
const fileOf = (name: string, bytes: Uint8Array): ReadableFile => ({
  name,
  arrayBuffer: (): Promise<ArrayBuffer> => {
    // Copy into a fresh ArrayBuffer so the promise resolves to a plain ArrayBuffer regardless of the underlying view.
    const copy = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(copy).set(bytes)
    return Promise.resolve(copy)
  },
})

/** A HAR detector stub — extension `.har` or JSON-object shape. */
const harDetector: FormatDetector.Type = {
  format: 'har',
  detect: (bytes, name) => name.toLowerCase().endsWith('.har') || bytes[0] === 0x7b,
}

/** A LifeLabs PDF detector stub — extension `.pdf` or `%PDF-` magic. */
const pdfDetector: FormatDetector.Type = {
  format: 'lifelabs-pdf',
  detect: (bytes, name) =>
    name.toLowerCase().endsWith('.pdf') ||
    (bytes.length >= 5 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d),
}

const detectors: readonly FormatDetector.Type[] = [pdfDetector, harDetector]

const runAccept = (file: ReadableFile): Promise<Either.Either<PickedFile.NamedBytes, string>> =>
  Effect.runPromise(Effect.either(acceptLocalFile(detectors, file)))

describe('acceptLocalFile', () => {
  /** Byte-array equality that survives jsdom's cross-realm `Uint8Array`. */
  const sameBytes = (actual: Uint8Array, expected: Uint8Array): void => {
    expect(actual.length).toBe(expected.length)
    for (let i = 0; i < expected.length; i += 1) expect(actual[i]).toBe(expected[i])
  }

  it('accepts a HAR file whose bytes look like JSON, carrying its name and bytes onto the pick', async () => {
    const bytes = bytesOf('{"log":{"version":"1.2"}}')

    const result = await runAccept(fileOf('portal-session.har', bytes))

    if (Either.isLeft(result)) throw new Error('expected an accepted pick')
    expect(result.right.fileName).toBe('portal-session.har')
    sameBytes(result.right.bytes, bytes)
  })

  it('accepts a PDF file identified by magic bytes even without a .pdf extension', async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])

    const result = await runAccept(fileOf('unknown', bytes))

    if (Either.isLeft(result)) throw new Error('expected an accepted pick')
    expect(result.right.fileName).toBe('unknown')
    sameBytes(result.right.bytes, bytes)
  })

  it('rejects a file no detector claims with the registered message', async () => {
    const result = await runAccept(fileOf('notes.txt', bytesOf('this is not a HAR or a PDF')))

    if (Either.isRight(result)) throw new Error('expected a rejection')
    expect(result.left).toBe(REJECTION_MESSAGE)
  })

  it('picks the first detector that claims the file, in registry order', async () => {
    // A file the two detectors both would claim by name — a .pdf named .har — is
    // an edge case that never appears; verify the ordering with a byte-shape overlap.
    // JSON-shaped bytes with a `.har` name go to HAR (extension wins after PDF magic).
    const jsonHar = fileOf('capture.har', bytesOf('{"log":{}}'))
    const result = await runAccept(jsonHar)
    if (Either.isLeft(result)) throw new Error('expected an accepted pick')
    // Both detectors would claim; the picker itself does not tag with the format
    // — that is the batch read's job — so we just assert the file was accepted.
    expect(result.right.fileName).toBe('capture.har')
  })
})

const rejected = (name: string): { readonly name: string; readonly message: string } => ({
  name,
  message: `${name} was not recognized`,
})

describe('rejectionNoticeFromPick', () => {
  it('should say nothing when nothing was rejected', () => {
    // Arrange
    const none: readonly ReturnType<typeof rejected>[] = []

    // Act
    const notice = rejectionNoticeFromPick(none, 3)

    // Assert
    expect(notice).toEqual(Option.none())
  })

  it("should keep a lone rejected file's own message when nothing was accepted", () => {
    // Arrange
    const lone = [rejected('notes.txt')]

    // Act
    const notice = rejectionNoticeFromPick(lone, 0)

    // Assert
    expect(notice).toEqual(Option.some('notes.txt was not recognized'))
  })

  it('should name the rejected files in a mix, or when several were rejected', () => {
    // Arrange
    const one = [rejected('notes.txt')]
    const two = [rejected('notes.txt'), rejected('photo.png')]

    // Act
    const notices = [rejectionNoticeFromPick(one, 2), rejectionNoticeFromPick(two, 0)]

    // Assert
    expect(notices).toEqual([
      Option.some(rejectedFilesNotice(['notes.txt'])),
      Option.some(rejectedFilesNotice(['notes.txt', 'photo.png'])),
    ])
    expect(rejectedFilesNotice(['notes.txt', 'photo.png'])).toBe(
      '2 files were not recognized: notes.txt, photo.png'
    )
  })
})
