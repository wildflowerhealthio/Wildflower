import { FormatDetector } from '@wildflowerhealthio/importer-fundamentals'
import { Effect } from 'effect'

import { formatRegistry } from '../../registry.ts'

import * as StagedBatch from '../staged-batch.ts'

/**
 * Reading a file the reviewer dropped or chose and identifying it against
 * the registered formats' `detect`, so it is staged as recognised, with its
 * bytes, or as not recognised, by name alone.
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
 * name and an `arrayBuffer` to read the bytes; stating that keeps it
 * testable without constructing a `File` or a `DataTransfer`. A real `File`
 * satisfies it.
 */
interface ReadableFile {
  /** The file's name, carried onto the staged file. */
  readonly name: string
  /**
   * The file's contents as bytes, the way `File.arrayBuffer()` reads them.
   * A `Uint8Array` view over the buffer is what {@link identifyLocalFile}
   * stages.
   */
  arrayBuffer(): Promise<ArrayBuffer>
}

/**
 * Reads a local file's bytes and identifies it against the registered
 * formats' `detect`.
 *
 * @param file - The dropped or chosen file
 * @returns A lazy `Effect` that yields the file identified: `Recognised` by
 *   the claiming detector's format, with its name and bytes, or
 *   `Unrecognised`, its name alone
 *
 * @remarks
 * The bytes are wrapped as `new Uint8Array(buffer)` so downstream consumers
 * hold a concrete view rather than a `SharedArrayBuffer`-compatible one.
 */
const identifyLocalFile = (file: ReadableFile): Effect.Effect<StagedBatch.LocalFile> =>
  Effect.promise(() => file.arrayBuffer()).pipe(
    Effect.map((buffer): StagedBatch.LocalFile => {
      const bytes = new Uint8Array(buffer)
      const claim = FormatDetector.claiming(registeredFormats, { fileName: file.name, bytes })
      return claim === undefined
        ? StagedBatch.LocalFile.Unrecognised({ fileName: file.name })
        : StagedBatch.LocalFile.Recognised({
            file: { fileName: file.name, bytes },
            format: claim.format,
          })
    })
  )

export { identifyLocalFile, type ReadableFile }
