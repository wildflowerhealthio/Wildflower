/**
 * What is written for the kept records of an import once a reference table
 * lands their links: each kept record as merged, with every unlinked
 * reference the table lands on a literal given that literal.
 *
 * @packageDocumentation
 */
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResourceWithId,
  literalReferenceOf,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashMap, Option } from 'effect'

import * as Memo from '../../memo.ts'
import * as KeptRecord from '../merging/kept-record.ts'
import type * as KeptRecords from '../merging/kept-records.ts'
import { collectedReferencesOf } from './collected-references.ts'
import { logicalReferenceOf } from './logical-reference-of.ts'
import * as ReferenceTable from './reference-table.ts'

/**
 * The link `heldReference` gains: the literal `table` lands it on, when it
 * is unlinked, naming its target by a type and a qualified identifier alone
 * with no literal (`LogicalReference.tryFromReference`). `None` for any
 * other reference, and for an unlinked one the table lands on a stub or
 * nowhere.
 */
const linkFor = (table: ReferenceTable.Type, heldReference: ReferenceType): Option.Option<string> =>
  Option.flatMap(logicalReferenceOf(heldReference), (unlinkedReference) =>
    ReferenceTable.literalReferenceFor(table, unlinkedReference)
  )

/** A link a reference of a resource gains: the reference's path, and the literal it gains ({@link linkFor}). */
interface Link {
  readonly path: string
  readonly link: string
}

/**
 * The links `table` gives `resource`'s references: one for each unlinked
 * reference it lands on a literal ({@link linkFor}), in the order
 * `resource` holds them.
 */
const linksOf = (table: ReferenceTable.Type, resource: FhirResourceWithId): readonly Link[] =>
  Arr.filterMap(collectedReferencesOf(resource), ({ path, reference: heldReference }) =>
    Option.map(linkFor(table, heldReference), (link) => ({ path, link }))
  )

/**
 * `resource` with each reference `links` names by its path given its link,
 * keeping its `type`, `identifier` and `display`; every other reference as
 * it is. So the links are completed and nothing the server record says is
 * replaced.
 */
const withLinksLanded = (
  resource: FhirResourceWithId,
  links: readonly Link[]
): FhirResourceWithId => {
  const linkByPath = HashMap.fromIterable(links.map(({ path, link }) => [path, link] as const))
  return ResourceReferences.mapReferences(resource, (heldReference, path) =>
    Option.match(HashMap.get(linkByPath, path), {
      onNone: () => heldReference,
      onSome: (link) => ({ ...heldReference, reference: link }),
    })
  )
}

/**
 * What is written for each kept record as merged, by the record as merged,
 * whether its merges change it, and its links.
 *
 * @remarks
 * The one mutable value of the module, private to it and written only by
 * {@link writtenOf}.
 */
const writtenRecords = Memo.make<Option.Option<FhirResourceWithId>>()

/**
 * What is written for the kept record: the record as merged
 * (`KeptRecord.asMerged`) with its links landed by `table`
 * ({@link withLinksLanded}); `None` when its merges do not change it and no
 * reference gains its link.
 *
 * @remarks
 * Links are always added, as identifiers are: whatever fields its merges
 * take, a kept record is linked to the records and server records its
 * unlinked references land on. A display alone writes nothing. The record
 * as merged, the same object, with the same links gives the same write.
 */
const writtenOf = (
  table: ReferenceTable.Type,
  keptRecord: KeptRecord.Type
): Option.Option<FhirResourceWithId> => {
  const { resource, isChanged } = KeptRecord.mergedOf(keptRecord)
  const links = linksOf(table, resource)
  return Memo.getOrWorkOut(writtenRecords, [resource, JSON.stringify([isChanged, links])], () =>
    isChanged || Arr.isNonEmptyReadonlyArray(links)
      ? Option.some(withLinksLanded(resource, links))
      : Option.none()
  )
}

/** What is written for each kept record that is written, by its stored literal. */
type Writes = HashMap.HashMap<string, FhirResourceWithId>

/**
 * What is written for each of `keptRecords`, its links landed by `table`
 * ({@link writtenOf}); a kept record nothing is written for has no
 * entry.
 */
const writesOf = (table: ReferenceTable.Type, keptRecords: KeptRecords.Type): Writes =>
  HashMap.filterMap(keptRecords, (keptRecord) => writtenOf(table, keptRecord))

/**
 * What is written for each kept record once the merges of `later` are made
 * after those of `earlier`: `earlierWrites`, what is written for
 * `earlier` ({@link writesOf}), for each kept record `later` makes no merge
 * into, and for each one it does, what is written for it with the merges of
 * both, `earlier`'s first.
 *
 * @remarks
 * For a caller that has worked out what `earlier` writes and needs what it
 * writes with `later`'s merges made after, as resolving a plan does with its
 * decoded records and then its placeholders. The write of a kept record
 * `later` makes no merge into is `earlierWrites`' own, the same object.
 */
const writesWithMergesAfter = (
  table: ReferenceTable.Type,
  earlier: KeptRecords.Type,
  earlierWrites: Writes,
  later: KeptRecords.Type
): Writes => {
  const mergedIntoByLater = HashMap.map(later, (laterRecord, storedLiteral) =>
    Option.match(HashMap.get(earlier, storedLiteral), {
      onNone: () => laterRecord,
      onSome: (earlierRecord) =>
        KeptRecord.make(earlierRecord.kept, [...earlierRecord.merges, ...laterRecord.merges]),
    })
  )
  return HashMap.union(
    HashMap.filter(earlierWrites, (_, storedLiteral) => !HashMap.has(later, storedLiteral)),
    writesOf(table, mergedIntoByLater)
  )
}

/** What `writes` holds for `existing`; `None` when nothing is written for it. */
const writeFor = (
  writes: Writes,
  existing: FhirResourceWithId
): Option.Option<FhirResourceWithId> => HashMap.get(writes, literalReferenceOf(existing))

export { writeFor, writesOf, writesWithMergesAfter, writtenOf }
export type { Writes }
