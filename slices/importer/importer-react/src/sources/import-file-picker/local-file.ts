import { FormatDetector, type PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, Option } from 'effect'

import { REJECTION_MESSAGE, rejectedFilesNotice } from '../sources-text.ts'

/**
 * Reading a file the user dropped or chose, and rejecting one that no
 * registered format's `detect` claims — before it becomes the importer's
 * problem — and what the picker says of the files a pick rejected.
 *
 * @remarks
 * The gate is syntactic: each registered format's cheap `detect` (extension
 * or magic bytes) is tried; the first that claims the file wins. The full
 * parse still happens in that format's `decode`, one step downstream — so a
 * file the picker accepts is one a decode will *attempt*, and a rejection
 * lands next to the control the user just used rather than surfacing three
 * steps later. This module never imports the format cores; it takes
 * `FormatDetector.Type`s as data.
 *
 * @packageDocumentation
 */

/**
 * The minimal surface {@link acceptLocalFile} reads off a file.
 *
 * @remarks
 * Structural rather than the DOM `File` type: the function needs only a
 * name and an `arrayBuffer` to read the bytes; stating that keeps it
 * testable without constructing a `File` or a `DataTransfer`. A real `File`
 * satisfies it.
 */
interface ReadableFile {
  /** The file's name, carried onto the accepted pick. */
  readonly name: string
  /**
   * The file's contents as bytes, the way `File.arrayBuffer()` reads them.
   * A `Uint8Array` view over the buffer is what {@link acceptLocalFile}
   * yields.
   */
  arrayBuffer(): Promise<ArrayBuffer>
}

/**
 * One rejected file, its name and the reason it was not accepted.
 */
interface RejectedFile {
  readonly name: string
  readonly message: string
}

/**
 * Reads a local file's bytes and rejects it if no registered detector claims
 * them.
 *
 * @param detectors - The registered formats' detectors, in registry priority order
 * @param file - The dropped or chosen file
 * @returns A lazy `Effect` that yields the accepted file's name and bytes, or
 *   fails with the reason the file was rejected
 *
 * @remarks
 * Validation is syntactic — `FormatDetector.claiming` runs each detector's
 * `detect` against the bytes and the file name — so a full parse never runs at
 * the picker. That is what makes the gate cheap to run on every drop. The bytes
 * are wrapped as `new Uint8Array(buffer)` so downstream consumers hold a
 * concrete view rather than a `SharedArrayBuffer`-compatible one.
 */
const acceptLocalFile = (
  detectors: readonly FormatDetector.Type[],
  file: ReadableFile
): Effect.Effect<PickedFile.NamedBytes, string> =>
  Effect.promise(() => file.arrayBuffer()).pipe(
    Effect.flatMap((buffer) => {
      const bytes = new Uint8Array(buffer)
      const claim = FormatDetector.claiming(detectors, { fileName: file.name, bytes })
      if (claim === undefined) return Effect.fail(REJECTION_MESSAGE)
      return Effect.succeed<PickedFile.NamedBytes>({ fileName: file.name, bytes })
    })
  )

/**
 * What the picker says of the files a pick rejected, when it rejected any: a
 * lone rejected file with nothing accepted keeps its own message, the case a
 * reader debugs one file in; any other mix names the rejected files.
 */
const rejectionNoticeFromPick = (
  rejected: readonly RejectedFile[],
  accepted: number
): Option.Option<string> =>
  Arr.match(rejected, {
    onEmpty: () => Option.none(),
    onNonEmpty: (some) =>
      accepted === 0 && some.length === 1
        ? Option.some(Arr.headNonEmpty(some).message)
        : Option.some(rejectedFilesNotice(some.map(({ name }) => name))),
  })

export { acceptLocalFile, type ReadableFile, type RejectedFile, rejectionNoticeFromPick }
