/**
 * A record key: what file-set records are grouped by, and so what the import
 * plan addresses one incoming record by, whichever file brought it and
 * however often.
 *
 * @packageDocumentation
 */
import { LogicalReference, type FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import { DecodedResource } from '@wildflowerhealthio/importer-fundamentals'
import { Data, Option } from 'effect'

import * as RecordKeyed from './record-keyed.ts'

/**
 * File-set records with equal keys are taken to be about one entity, and
 * become one incoming record. That record's plan entry, its final id and the
 * references that name it are all looked up by its key.
 *
 * The two kinds the source supplies, then the importer's own. A record with
 * a key identifier is keyed by identifier (`ByIdentifier`): its logical
 * reference key, its `identifier[0]` under its type, so one key covers the
 * record in every file that brings it and survives a settings re-decode. One
 * with no key identifier that a source served at a URL is keyed by source
 * URL (`BySourceUrl`), so it is one record in every file too. Any other is
 * keyed by its batch-scoped key (`ByBatchScopedKey`), which the
 * importer gives this file-set record in this batch (the batch reader
 * numbers the picks, and the format's decode gives the record its
 * file-set-scoped key), so it is unique within the batch, means nothing
 * outside it, and no other file-set record shares it.
 *
 * SKETCH (#1470). Equal keys come to mean one thing: the same record of one
 * source, read more than once. `ByIdentifier` is keyed by the record's
 * `sourceRecordId`, not by whichever identifier it lists first, and is
 * renamed `BySourceRecordId`. A record with neither that nor a source URL is
 * keyed by its batch-scoped key, so it is a record of its own in every file.
 *
 * So Group joins copies of one record, and nothing else. Whether different
 * records are one person is asked, in one place (`SamePersonQuestion`), on
 * what matching says of their numbers, names and birth dates.
 *
 * An implied record follows the same rule. One named by its source's own id
 * (a Shoppers `patientId`) is the record that id is of. One named only by a
 * printed name, as most doctors are, has no source id
 * (`DecodedRecord.sourceRecordId` is `None` for it, as the format says), so
 * it is a record of its own in every file set that names it, and a doctor
 * several files name is one question.
 *
 * @remarks
 * Structurally equal (`Data`), so it keys a `HashMap` or a `HashSet`. The
 * source URL is held as its `href`, since two `URL`s are never equal.
 *
 * Each kind is record keyed (`RecordKeyed.Type`) and answers with itself, so
 * a key goes wherever a value of one record does.
 */
type Type = ByIdentifier | BySourceUrl | ByBatchScopedKey

/** The key of a record with a key identifier: its logical reference key. */
class ByIdentifier
  extends Data.TaggedClass('ByIdentifier')<{
    readonly logicalReferenceKey: LogicalReference.Key
  }>
  implements RecordKeyed.Type
{
  [RecordKeyed.symbol](): Type {
    return this
  }
}

/** The key of a record with no key identifier that a source served at a URL: that URL's `href`. */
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
 * The logical reference the record `resource` is of is keyed by:
 * its key identifier (`DecodedResource.keyIdentifierOf`) under its type;
 * `None` when it has no key identifier.
 */
const logicalReferenceIfKeyedByIdentifier = (
  resource: FhirResourceWithoutId
): Option.Option<LogicalReference.Type> =>
  Option.map(DecodedResource.keyIdentifierOf(resource), (identifier) =>
    LogicalReference.make(resource.resourceType, identifier)
  )

/**
 * The key of the record `resource` is of: by identifier, the logical
 * reference it is keyed by ({@link logicalReferenceIfKeyedByIdentifier}),
 * else by source URL, else by `batchScopedKey`.
 */
const make = ({
  resource,
  sourceUrl,
  batchScopedKey,
}: {
  /** The detached resource a file brought. */
  readonly resource: FhirResourceWithoutId
  /** The URL a source served it at (`DecodedRecord.Type`'s `sourceUrl`). */
  readonly sourceUrl: Option.Option<URL>
  /** Its batch-scoped key, unique within the batch. */
  readonly batchScopedKey: string
}): Type =>
  Option.match(logicalReferenceIfKeyedByIdentifier(resource), {
    onSome: (logicalReference) =>
      new ByIdentifier({ logicalReferenceKey: LogicalReference.key(logicalReference) }),
    onNone: () =>
      Option.match(sourceUrl, {
        onSome: ({ href }) => new BySourceUrl({ sourceUrl: href }),
        onNone: () => new ByBatchScopedKey({ batchScopedKey }),
      }),
  })

export { logicalReferenceIfKeyedByIdentifier, make }
export type { Type }
