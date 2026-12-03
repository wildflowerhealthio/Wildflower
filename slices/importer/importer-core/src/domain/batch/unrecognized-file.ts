/**
 * A picked file no registered format claimed, as the batch reports it.
 *
 * @packageDocumentation
 */
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'

/**
 * A picked file no registered importer's `detect` claimed — plain data, not an
 * error, since nothing ever fails with one.
 */
interface UnrecognizedFile {
  /** Distinguishes this pick from every other in the batch — the row's React key and result id. */
  readonly id: string
  /** The file's name, as the import plan names the file it could not read. */
  readonly title: string
  /** The one pick, kept as a list so it reads like every other result's `files`. */
  readonly files: readonly PickedFile.Type[]
}

export type { UnrecognizedFile }
