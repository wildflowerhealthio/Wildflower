/**
 * A file set as Place gives it: the picks one format reads together, the
 * settings they were read under, and what Place made of them.
 *
 * @remarks
 * A sketch for review: types only.
 *
 * @packageDocumentation
 */
import type { FileImporter, FileSetNote } from '@wildflowerhealthio/importer-fundamentals'
import type { Data, ParseResult } from 'effect'

import type { FormatKind, FormatSettings } from '../../formats/index.ts'
import type * as FileSetOrigin from '../records/file-set-origin.ts'
import type * as PlacedResource from '../records/placed-resource.ts'

/**
 * A file set of the format `K`, and the settings it was read under, of
 * that format's own settings type.
 *
 * - `Read`: its copies of records, its source files first, in plan order,
 *   and the notes its decode left.
 * - `Unreadable`: its format's decode rejected it, or Place could not
 *   finish it. It brings no copy. It keeps its settings because a setting
 *   may be why: a LifeLabs report read under the wrong health-card
 *   province is rejected.
 */
type Of<K extends FormatKind> = Data.TaggedEnum<{
  Read: {
    readonly origin: FileSetOrigin.Of<K>
    readonly settings: FormatSettings[K]
    readonly copies: readonly PlacedResource.Type[]
    readonly notes: readonly FileSetNote.Type[]
  }
  Unreadable: {
    readonly origin: FileSetOrigin.Of<K>
    readonly settings: FormatSettings[K]
    readonly error: ParseResult.ParseError | FileImporter.SourceFileNotFound
  }
}>

/**
 * A file set, whatever its format.
 *
 * @remarks
 * One member per format, not `Of<FormatKind>`: in `Of<FormatKind>` the
 * origin's format and the settings are each any format's, so a DICOM file
 * set could hold LifeLabs settings. A function that needs the two to
 * agree takes `Of<K>`, as `decodeFormat` takes its `K` today.
 */
type Type = { readonly [K in FormatKind]: Of<K> }[FormatKind]

export type { Of, Type }
