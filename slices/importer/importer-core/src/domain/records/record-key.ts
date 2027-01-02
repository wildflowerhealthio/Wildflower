/**
 * A record key: what file-set records are grouped by, and so what the import
 * plan addresses one incoming record by, whichever file brought it and
 * however often.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { LogicalReference, type FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Option, pipe } from 'effect'

import * as RecordKeyed from './record-keyed.ts'

/**
 * File-set records with equal keys were read from one source record, in one
 * file or several, and become one incoming record. That record's plan entry,
 * its final id and the references that name it are all looked up by its key.
 *
 * The two kinds the source supplies, then the importer's own. A record with
 * a source record id (`DecodedRecord.Type`'s `sourceRecordId`) is keyed by
 * it (`BySourceRecordId`): its logical reference key under the record's type,
 * so one key covers the record in every file that brings it and survives a
 * settings re-decode. One with none that a source served at a URL is keyed
 * by source URL (`BySourceUrl`), so it is one record in every file too. Any
 * other is keyed by its batch-scoped key (`ByBatchScopedKey`), which the
 * importer gives this file-set record in this batch (the batch reader
 * numbers the picks, and the format's decode gives the record its
 * file-set-scoped key), so it is unique within the batch, means nothing
 * outside it, and no other file-set record shares it: a record of its own in
 * every file set.
 *
 * So Group joins the file-set records of one source record, and nothing else. A record's
 * identifiers never key it: whether records that share a health card
 * number, a name or a birth date are one person is asked, in one place
 * (`SamePersonQuestion`), on what matching says of them. An implied record
 * follows the same rule: one named by its source's own id (a Shoppers
 * `patientId`) is the record that id is of, and one named only by a printed
 * name, as most doctors are, is a record of its own in every file set that
 * names it.
 *
 * @remarks
 * Structurally equal (`Data`), so it keys a `HashMap` or a `HashSet`. The
 * source URL is held as its `href`, since two `URL`s are never equal.
 *
 * Each kind is record keyed (`RecordKeyed.Type`) and answers with itself, so
 * a key goes wherever a value of one record does.
 */
type Type = BySourceRecordId | BySourceUrl | ByBatchScopedKey

/** The key of a record with a source record id: the logical reference key of that id under the record's type. */
class BySourceRecordId
  extends Data.TaggedClass('BySourceRecordId')<{
    readonly logicalReferenceKey: LogicalReference.Key
  }>
  implements RecordKeyed.Type
{
  [RecordKeyed.symbol](): Type {
    return this
  }
}

/** The key of a record with no source record id that a source served at a URL: that URL's `href`. */
class BySourceUrl
  extends Data.TaggedClass('BySourceUrl')<{ readonly sourceUrl: string }>
  implements RecordKeyed.Type
{
  [RecordKeyed.symbol](): Type {
    return this
  }
}

/** The key of any other record: the batch-scoped key of its one file-set record. */
class ByBatchScopedKey
  extends Data.TaggedClass('ByBatchScopedKey')<{
    readonly batchScopedKey: string
  }>
  implements RecordKeyed.Type
{
  [RecordKeyed.symbol](): Type {
    return this
  }
}

/**
 * The key of a record of `resourceType`: by its source record id, else by
 * its source URL, else by its batch-scoped key.
 */
const make = ({
  resourceType,
  sourceRecordId,
  sourceUrl,
  batchScopedKey,
}: {
  /** The type of the resource a file brought. */
  readonly resourceType: FhirResourceWithoutId['resourceType']
  /** The id its source keeps it under (`DecodedRecord.Type`'s `sourceRecordId`). */
  readonly sourceRecordId: Option.Option<IdentifierAndReference.QualifiedIdentifierType>
  /** The URL a source served it at (`DecodedRecord.Type`'s `sourceUrl`). */
  readonly sourceUrl: Option.Option<URL>
  /** Its batch-scoped key, unique within the batch. */
  readonly batchScopedKey: string
}): Type =>
  pipe(
    Option.map(
      sourceRecordId,
      (id): Type =>
        new BySourceRecordId({
          logicalReferenceKey: LogicalReference.key(LogicalReference.make(resourceType, id)),
        })
    ),
    Option.orElse(() =>
      Option.map(sourceUrl, ({ href }): Type => new BySourceUrl({ sourceUrl: href }))
    ),
    Option.getOrElse((): Type => new ByBatchScopedKey({ batchScopedKey }))
  )

export { make }
export type { Type }
