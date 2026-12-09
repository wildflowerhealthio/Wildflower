import { Effect } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type { FormatDetector } from '@wildflowerhealthio/importer-fundamentals'
import type * as StagedBatch from '../staged-batch.ts'
import { identifyLocalFile, type ReadableFile } from './local-file.ts'

/**
 * `identifyLocalFile` is how every local file is staged: it reads the bytes
 * and asks each registered detector in turn, staging the file as recognised
 * by the first that claims it, or as not recognised when none does. The check
 * is syntactic — the full parse runs in `decode`, so no format's decoder runs
 * at staging time.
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

const identify = (file: ReadableFile): Promise<StagedBatch.LocalFileToStage> =>
  Effect.runPromise(identifyLocalFile(detectors, file))

/** The recognised file `staged` is, or a failure naming what it is instead. */
const recognised = (
  staged: StagedBatch.LocalFileToStage
): Extract<StagedBatch.LocalFileToStage, { _tag: 'Recognised' }> => {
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

  it('should stage a HAR file whose bytes look like JSON as recognised, with its name and bytes', async () => {
    // Arrange
    const bytes = bytesOf('{"log":{"version":"1.2"}}')

    // Act
    const staged = recognised(await identify(fileOf('portal-session.har', bytes)))

    // Assert
    expect(staged.format).toBe('har')
    expect(staged.file.fileName).toBe('portal-session.har')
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

  it('should stage a file no detector claims as not recognised, by its name alone', async () => {
    // Arrange
    const notes = fileOf('notes.txt', bytesOf('this is not a HAR or a PDF'))

    // Act
    const staged = await identify(notes)

    // Assert
    expect(staged).toEqual({ _tag: 'Unrecognised', fileName: 'notes.txt' })
  })

  it('should recognise a file by the first detector that claims it, in registry order', async () => {
    // Arrange — JSON-shaped bytes named `.pdf`: the PDF detector, first, claims
    // it by name before the HAR detector would by its bytes
    const jsonNamedPdf = fileOf('capture.pdf', bytesOf('{"log":{}}'))

    // Act
    const staged = recognised(await identify(jsonNamedPdf))

    // Assert
    expect(staged.format).toBe('lifelabs-pdf')
  })
})
