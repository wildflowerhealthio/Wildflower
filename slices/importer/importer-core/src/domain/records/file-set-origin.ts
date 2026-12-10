/**
 * A file set's origin: the format that decoded one file set of an import and
 * the files it was read from, what every copy the set brings names it by.
 *
 * @packageDocumentation
 */
import {
  type DecodedFileSet,
  FormatDecode,
  type PickedFile,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Equivalence } from 'effect'

import type { FormatKind } from '../../formats/index.ts'

/**
 * The origin of a file set of the one format `K`: the format, and the set's
 * picked files in pick order. What is held beside it can then be typed by
 * that format (`FileSet.Of`, `RequestedSettings`).
 */
interface Of<K extends FormatKind> {
  readonly format: K
  readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
}

/** The registered format that decoded a file set, and the set's picked files in pick order. */
type Type = Of<FormatKind>

/** The origin of the file set of `pickedFiles`, in pick order, decoded by `format`. */
const fromPickedFiles = <K extends FormatKind>(
  format: K,
  pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
): Of<K> => ({ format, pickedFiles })

/** The origin of `fileSet`, decoded by `format`. */
const fromFileSet = <K extends FormatKind>(format: K, fileSet: DecodedFileSet.Type): Of<K> =>
  fromPickedFiles(
    format,
    Arr.map(fileSet.pickedFiles, ({ pickedFile }) => pickedFile)
  )

/** The file set's id over its format and every picked file, in order (`FormatDecode.makeId`). */
const idOf = ({ format, pickedFiles }: Type): string => FormatDecode.makeId(format, pickedFiles)

/** Whether two origins are one file set: the same id ({@link idOf}). */
const equivalence: Equivalence.Equivalence<Type> = Equivalence.mapInput(Equivalence.string, idOf)

/**
 * What every importer-assigned key of the set starts with: its first picked file's
 * prefix (`FormatDecode.keyPrefix`), as Place keys the set's rows.
 */
const keyPrefixOf = ({ pickedFiles }: Type): string =>
  FormatDecode.keyPrefix(Arr.headNonEmpty(pickedFiles))

export { equivalence, fromFileSet, fromPickedFiles, idOf, keyPrefixOf }
export type { Of, Type }
