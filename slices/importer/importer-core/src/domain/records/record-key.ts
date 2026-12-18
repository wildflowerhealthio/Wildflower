/**
 * A record key: what file-set records are grouped by, and so what the import
 * plan addresses one incoming record by, whichever file brought it and
 * however often.
 *
 * @packageDocumentation
 */
import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Match, Option } from 'effect'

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
 * its key identifier (`DetachedResource.keyIdentifierOf`) under its type;
 * `None` when it has no key identifier.
 */
const logicalReferenceIfKeyedByIdentifier = (
  resource: DetachedResource.Type
): Option.Option<LogicalReference.Type> =>
  Option.map(DetachedResource.keyIdentifierOf(resource), (identifier) =>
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
  readonly resource: DetachedResource.Type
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

/** `key` as text, made anew: its kind, then what it keys by. */
const makeText: (key: Type) => string = Match.type<Type>().pipe(
  Match.tagsExhaustive({
    ByIdentifier: ({ logicalReferenceKey }) => `identifier:${logicalReferenceKey}`,
    BySourceUrl: ({ sourceUrl }) => `source-url:${sourceUrl}`,
    ByBatchScopedKey: ({ batchScopedKey }) => `importer:${batchScopedKey}`,
  })
)

/** The text of each key {@link textOf} was asked for, held for as long as the key is. */
const textsFound = new WeakMap<Type, string>()

/**
 * `key` as text, one text per key: its kind, then what it keys by. For
 * what tells keys apart by a text: a native `Map`, a React key.
 *
 * @remarks
 * A key's text is made once and held with the key, as Effect holds a
 * `Data` value's hash: a record keeps its one key through every choice, so
 * a map made of a plan's records on each choice asks for the same texts
 * again.
 */
const textOf = (key: Type): string => {
  const textFound = textsFound.get(key)
  if (textFound !== undefined) return textFound
  const text = makeText(key)
  textsFound.set(key, text)
  return text
}

export { logicalReferenceIfKeyedByIdentifier, make, textOf }
export type { Type }
