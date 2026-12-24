import { FormatDetector, sha256Base64 } from '@wildflowerhealthio/importer-fundamentals'
import { DateTime, Effect } from 'effect'

import { formatRegistry } from '../../registry.ts'

import * as StagedBatch from '../staged-batch.ts'

/**
 * Reading a file the reviewer dropped or chose, hashing its bytes, and
 * identifying it against the registered formats' `detect`, so it is staged
 * as recognised, with its bytes, or as not recognised, by name alone, and
 * known by its content when it is staged again.
 *
 * @remarks
 * The check is syntactic: each registered format's cheap `detect` (extension
 * or magic bytes) is tried; the first that claims the file wins. The full
 * parse still happens in that format's `decode`, one step downstream, so a
 * file staged as recognised is one a decode will *attempt*, and a file no
 * format claims is shown as not recognised in the staged list, next to the
 * control the reviewer just used. It reads the registry, so it never imports
 * a format core itself.
 *
 * @packageDocumentation
 */

/** The registered formats, in registry (priority) order: the detectors a file is identified against. */
const registeredFormats = Object.values(formatRegistry)

/**
 * The minimal surface {@link identifyLocalFile} reads off a file.
 *
 * @remarks
 * Structural rather than the DOM `File` type: the function needs only a
 * name, a modified time and an `arrayBuffer` to read the bytes; stating that keeps it
 * testable without constructing a `File` or a `DataTransfer`. A real `File`
 * satisfies it.
 */
interface ReadableFile {
  /** The file's name, carried onto the staged file. */
  readonly name: string
  /** When the file was last modified, in milliseconds since the epoch, as `File.lastModified` gives it. */
  readonly lastModified: number
  /**
   * The file's contents as bytes, the way `File.arrayBuffer()` reads them.
   * A `Uint8Array` view over the buffer is what {@link identifyLocalFile}
   * stages.
   */
  arrayBuffer(): Promise<ArrayBuffer>
}

/**
 * Reads a local file's bytes, hashes them, and identifies the file against
 * the registered formats' `detect`.
 *
 * @param file - The dropped or chosen file
 * @returns A lazy `Effect` that yields the file identified: `Recognised` by
 *   the claiming detector's format, with its name, bytes and modified time, or
 *   `Unrecognised`, its name alone; either with the hash of its bytes
 *
 * @remarks
 * The bytes are wrapped as `new Uint8Array(buffer)` so downstream consumers
 * hold a concrete view rather than a `SharedArrayBuffer`-compatible one.
 *
 * The hash is `sha256Base64`'s, the digest a source file's `Attachment.hash`
 * carries. A runtime that cannot digest is a defect: it could mint no source
 * file either.
 */
const identifyLocalFile = (file: ReadableFile): Effect.Effect<StagedBatch.LocalFile> =>
  Effect.gen(function* () {
    const bytes = new Uint8Array(yield* Effect.promise(() => file.arrayBuffer()))
    const contentHash = yield* Effect.orDie(sha256Base64(bytes))
    const namedBytes = {
      fileName: file.name,
      bytes,
      lastModified: DateTime.make(file.lastModified),
    }
    const claim = FormatDetector.claiming(registeredFormats, namedBytes)
    return claim === undefined
      ? StagedBatch.LocalFile.Unrecognised({ fileName: file.name, contentHash })
      : StagedBatch.LocalFile.Recognised({
          file: namedBytes,
          format: claim.format,
          contentHash,
        })
  })

export { identifyLocalFile, type ReadableFile }
