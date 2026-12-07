/**
 * A record key index: the keys of a plan's records under everything a
 * resource can name a record by (a provisional literal, an identifier, a
 * source URL), and the rule read from it: which records a resource can
 * reach.
 *
 * @packageDocumentation
 */
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  ResourceAttachments,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { MetaSource } from '@wildflowerhealthio/importer-fundamentals'
import { dedupeInOrderBy, TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Function, Option } from 'effect'

import { type ImportPlan, IncomingRecord, type RecordKey } from '../../domain/index.ts'

/**
 * The record keys under each index key of one kind (`TextKeyedMap`): a
 * caller hands it an index key, and the map turns it into the text the
 * record keys are held under.
 *
 * @typeParam IndexKey - What the record keys are looked up by: a
 *   provisional literal, a qualified identifier or a source URL
 */
type RecordKeysBy<IndexKey> = TextKeyedMap.Type<IndexKey, Arr.NonEmptyReadonlyArray<RecordKey.Type>>

/** The record keys `recordKeysBy` holds under each of `indexKeys`, one index key's after another's. */
const recordKeysUnderEach = <IndexKey>(
  recordKeysBy: RecordKeysBy<IndexKey>,
  indexKeys: readonly IndexKey[]
): readonly RecordKey.Type[] =>
  indexKeys.flatMap((indexKey) => TextKeyedMap.listAt(recordKeysBy, indexKey))

/**
 * The keys of a plan's records by everything a reference, an attachment's
 * URL or `meta.source` can name one by: a provisional literal, an
 * identifier, a source URL. The plan's records do not change with its
 * choices, so these do not either.
 *
 * @remarks
 * A provisional literal gives its record's key and the keys of the records
 * its key identifier names. A reference that lands on the record's stub
 * is looked up again by that identifier, under the reference's own type.
 * An identifier gives the keys of the records it names, whatever their
 * type.
 */
interface Type {
  readonly byProvisionalLiteral: RecordKeysBy<string>
  readonly byIdentifier: RecordKeysBy<IdentifierAndReference.QualifiedIdentifierType>
  readonly bySourceUrl: RecordKeysBy<URL>
}

/**
 * The text the records named by an identifier are held under: its system
 * and its value as JSON, a text no other system and value give.
 *
 * @remarks
 * Spelt as `LogicalReference.key` spells a logical reference, without the
 * resource type. An identifier here names records whatever their type, so
 * it is not a logical reference and has no `LogicalReference.key`.
 */
const identifierTextOf = ({
  system,
  value,
}: IdentifierAndReference.QualifiedIdentifierType): string => JSON.stringify([system.href, value])

/** The text the records read from a source URL are held under: its `href`. */
const sourceUrlTextOf = ({ href }: URL): string => href

/**
 * The record key index of `plan`: the keys of its records by each
 * provisional literal, identifier and source URL that names them.
 */
const fromPlan = (plan: ImportPlan.Type): Type => {
  const byIdentifier = TextKeyedMap.fromGroupedEntries({
    textOf: identifierTextOf,
    entries: plan.recordReferences.named.map(
      ({ logicalReference, key }) => [logicalReference.identifier[0], key] as const
    ),
  })
  /** The keys held under each provisional literal of `record`: its key, then the keys of the records its key identifier names. */
  const keysUnderProvisionalLiteralsOf = (
    record: IncomingRecord.Type
  ): readonly RecordKey.Type[] => [
    record.key,
    ...recordKeysUnderEach(byIdentifier, Option.toArray(IncomingRecord.keyIdentifierOf(record))),
  ]
  return {
    byProvisionalLiteral: TextKeyedMap.fromGroupedEntries({
      textOf: Function.identity,
      entries: plan.entries.flatMap(({ record }) =>
        Arr.cartesian(record.provisionalLiterals, keysUnderProvisionalLiteralsOf(record))
      ),
    }),
    byIdentifier,
    bySourceUrl: TextKeyedMap.fromGroupedEntries({
      textOf: sourceUrlTextOf,
      entries: Arr.filterMap(plan.entries, ({ record }) =>
        Option.map(
          IncomingRecord.sourceUrlOf(record),
          (sourceUrl) => [sourceUrl, record.key] as const
        )
      ),
    }),
  }
}

/**
 * The keys of the records `resource` can reach, each once. Its references
 * can reach records, and so can its attachments' URLs and its
 * `meta.source`.
 *
 * - A reference's literal can be a record's provisional literal or its
 *   source URL.
 * - A reference's identifier, when qualified, can name records.
 * - An attachment's URL can be a record's source URL.
 * - `meta.source` can be a record's provisional literal.
 *
 * @remarks
 * A record a resource can reach is one whose target resolving the resource
 * can read. Everything `ReferenceTable.resolve` looks up (a provisional
 * literal, a logical reference, a source URL) names one of these records
 * or an external reference. An external reference lands the same way for
 * every plan of one read. So `resource` resolves the same way by two plans
 * of one read whose entries for these records are the same. These records
 * can be more than the ones it names (`RecordReferences.Type`'s `named`).
 */
const reachableFrom = (
  { byProvisionalLiteral, byIdentifier, bySourceUrl }: Type,
  resource: FhirResource
): readonly RecordKey.Type[] => {
  const references = ResourceReferences.collect(resource).map(({ reference }) => reference)
  const referenceLiterals = Arr.filterMap(references, ({ reference: literal }) =>
    Option.fromNullable(literal)
  )
  const referenceIdentifiers = Arr.filterMap(references, ({ identifier }) =>
    Option.filter(Option.fromNullable(identifier), IdentifierAndReference.isQualifiedIdentifier)
  )
  const possibleProvisionalLiterals = [
    ...referenceLiterals,
    ...Option.toArray(MetaSource.sourceOf(resource)),
  ]
  const possibleSourceUrls = Arr.filterMap(
    [...referenceLiterals, ...ResourceAttachments.collectUrls(resource)],
    (text) => Option.fromNullable(URL.parse(text))
  )
  return dedupeInOrderBy(
    [
      ...recordKeysUnderEach(byProvisionalLiteral, possibleProvisionalLiterals),
      ...recordKeysUnderEach(byIdentifier, referenceIdentifiers),
      ...recordKeysUnderEach(bySourceUrl, possibleSourceUrls),
    ],
    Function.identity
  )
}

export { fromPlan, reachableFrom }
export type { Type }
