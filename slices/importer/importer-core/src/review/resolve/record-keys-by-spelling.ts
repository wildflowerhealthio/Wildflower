/**
 * The keys of a plan's records by each spelling that can name one, and the
 * rule read from them: which records a resource can reach.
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
import { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Function, Option } from 'effect'

import { type ImportPlan, IncomingRecord, type RecordKey } from '../../domain/index.ts'

/**
 * The record keys under each spelling of one kind (`TextKeyedMap`): a
 * caller hands it a spelling, and the map turns it into the text the keys
 * are held under.
 */
type RecordKeysBy<Spelling> = TextKeyedMap.Type<Spelling, Arr.NonEmptyReadonlyArray<RecordKey.Type>>

/** The record keys `recordKeysBy` holds under each of `spellings`, one spelling's after another's. */
const recordKeysUnderEach = <Spelling>(
  recordKeysBy: RecordKeysBy<Spelling>,
  spellings: readonly Spelling[]
): readonly RecordKey.Type[] =>
  spellings.flatMap((spelling) => TextKeyedMap.listAt(recordKeysBy, spelling))

/**
 * The keys of a plan's records by each spelling a reference, an
 * attachment's URL or `meta.source` can name one by. The plan's records do
 * not change with its choices, so these do not either.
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

/** The text the records named by an identifier are held under: its system and its value. */
const identifierTextOf = ({
  system,
  value,
}: IdentifierAndReference.QualifiedIdentifierType): string => `${system.href}|${value}`

/** The text the records read from a source URL are held under: its `href`. */
const sourceUrlTextOf = ({ href }: URL): string => href

/** The keys of `plan`'s records by each spelling that names them. */
const of = (plan: ImportPlan.Type): Type => {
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
 * can read. Every spelling `ReferenceTable.resolve` looks up names one of
 * these records or an external reference. An external reference lands the
 * same way for every plan of one read. So `resource` resolves the same way
 * by two plans of one read whose entries for these records are the same.
 * These records can be more than the ones it names
 * (`RecordReferences.Type`'s `named`).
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
  return Arr.dedupe([
    ...recordKeysUnderEach(byProvisionalLiteral, possibleProvisionalLiterals),
    ...recordKeysUnderEach(byIdentifier, referenceIdentifiers),
    ...recordKeysUnderEach(bySourceUrl, possibleSourceUrls),
  ])
}

export { of, reachableFrom }
export type { Type }
