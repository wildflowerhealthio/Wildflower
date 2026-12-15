/**
 * The content hashes of a batch's picked files: each picked file's hash, by
 * its id, taken once where the batch is read and handed on to every mint of
 * its source file.
 *
 * @packageDocumentation
 */
import {
  type ContentHash,
  type PickedFile,
  sha256Base64,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, HashMap } from 'effect'

/** Each picked file's content hash, by the picked file's id. */
type Type = HashMap.HashMap<string, ContentHash>

/**
 * The content hash of each of `pickedFiles`, hashed concurrently.
 *
 * @remarks
 * A runtime that cannot digest is a defect: it could mint no source file
 * either.
 */
const of = (pickedFiles: readonly PickedFile.Type[]): Effect.Effect<Type> =>
  Effect.map(
    Effect.forEach(
      pickedFiles,
      ({ id, bytes }) =>
        Effect.map(Effect.orDie(sha256Base64(bytes)), (contentHash) => [id, contentHash] as const),
      { concurrency: 'unbounded' }
    ),
    HashMap.fromIterable
  )

/**
 * The content hashes of `pickedFiles` alone, out of `contentHashes`, which
 * holds a hash for each of them; one it lacks is a defect.
 */
const forPickedFiles = (contentHashes: Type, pickedFiles: readonly PickedFile.Type[]): Type =>
  HashMap.fromIterable(
    Arr.map(pickedFiles, ({ id }) => [id, HashMap.unsafeGet(contentHashes, id)] as const)
  )

export { forPickedFiles, of }
export type { Type }
