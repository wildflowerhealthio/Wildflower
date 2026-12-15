/**
 * Land references: where a reference to each record of an import plan lands
 * for its entry's choice, and what a stub to a record not added shows.
 *
 * @packageDocumentation
 */
import { HumanName } from '@wildflowerhealthio/fhir-r4/data-types'
import { LogicalReference, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type DateTime, HashMap, Match, Option } from 'effect'

import {
  type ExternalReferenceExactMatches,
  type ImportPlan,
  RecordDesignation,
  type PlanEntry,
  RecordReviewed,
  type RecordKey,
  RecordKeyed,
  IncomingResource,
} from '../../domain/index.ts'
import * as ReferenceTable from './reference-table.ts'
import * as ResolutionMemo from './resolution-memo.ts'

/**
 * The name a Patient or a Practitioner goes by at `now`
 * (`HumanName.displayName`); `None` for any other record, or a person with
 * no name.
 */
const personNameOf = (
  now: DateTime.DateTime,
  record: IncomingResource.Type
): Option.Option<string> => {
  const resource = IncomingResource.resourceOf(record)
  return resource.resourceType === 'Patient' || resource.resourceType === 'Practitioner'
    ? Option.fromNullable(HumanName.displayName(resource.name, now))
    : Option.none()
}

/**
 * The record's designation (`RecordDesignation.designationOf`) when it has
 * no key identifier; `None` when it has one, since the designation of a
 * record keyed by identifier is the literal it would be written under, and a
 * record not added is never written there.
 */
const designationIfKeyless = (
  record: IncomingResource.Type & RecordDesignation.Type
): Option.Option<string> =>
  Option.liftPredicate(RecordDesignation.designationOf(record), () =>
    Option.isNone(IncomingResource.keyIdentifierOf(record))
  )

/**
 * What a stub to `record` shows when the reference has no `display` of its
 * own: a person's name ({@link personNameOf}), else, for a record with no
 * key identifier, its designation ({@link designationIfKeyless}), so a stub that has no
 * identifier to name the record by still shows what it was; `None`
 * otherwise.
 */
const stubDisplayOf = (
  now: DateTime.DateTime,
  record: IncomingResource.Type & RecordDesignation.Type
): Option.Option<string> =>
  Option.orElse(personNameOf(now, record), () => designationIfKeyless(record))

/**
 * Where a reference to `entry`'s record lands, by the entry's effective
 * choice: a literal to the record under its id when its choice adds it
 * (save as new, merge into existing), a stub when it is not added, nothing
 * when it has no choice.
 */
const targetOf = (
  now: DateTime.DateTime,
  ids: HashMap.HashMap<RecordKey.Type, string>,
  entry: PlanEntry.Type
): Option.Option<ReferenceTable.Target> =>
  Option.flatMap(
    RecordReviewed.effectiveChoiceOf(entry),
    (choice): Option.Option<ReferenceTable.Target> =>
      Match.value(choice).pipe(
        Match.tag('DontAdd', () =>
          Option.some(
            ReferenceTable.Stub({
              resourceType: IncomingResource.resourceTypeOf(entry),
              keyIdentifier: IncomingResource.keyIdentifierOf(entry),
              display: stubDisplayOf(now, entry),
            })
          )
        ),
        Match.orElse(() =>
          Option.map(HashMap.get(ids, RecordKeyed.keyOf(entry)), (id) =>
            ReferenceTable.Literal({
              literalReference: IncomingResource.literalReferenceUnder(entry, id),
            })
          )
        )
      )
  )

/**
 * The link of each external reference, by `LogicalReference.key`: the
 * literal of the one exact match of the record it names, the one resource
 * found exactly for it by identifier; absent when there are several or none.
 */
const externalLinksOf = (
  externalReferenceExactMatches: ExternalReferenceExactMatches.Type
): HashMap.HashMap<LogicalReference.Key, string> =>
  HashMap.fromIterable(
    Arr.filterMap(
      externalReferenceExactMatches,
      ([externalReference, resourcesFoundExactlyByIdentifier]) =>
        Option.map(
          onlyElement(resourcesFoundExactlyByIdentifier),
          (exactMatch) =>
            [LogicalReference.key(externalReference), literalReferenceOf(exactMatch)] as const
        )
    )
  )

/**
 * Where a reference to each record of `plan` lands, as a reference table
 * read through `memo`'s record key index, each target the one `memo` holds
 * (`ResolutionMemo.heldTargetOf`).
 *
 * @param memo - The resolution memo of the plan `plan` is with other
 *   choices: its instant is the one the name a stub shows a person by is
 *   judged at
 * @param plan - The plan, its choices made
 * @param ids - The id of each record whose choice adds it, the one it is
 *   written under or links to
 *
 * @remarks
 * Each record's target ({@link targetOf}) is where a reference names it by:
 * - a logical reference naming it, alone of the import's records (the
 *   plan's record references' `named`);
 * - the literal Place wrote it under (its provisional literal), as a
 *   format's hooks and `meta.source` name it;
 * - the URL a source served it at, which an `Attachment.url` or a literal
 *   holds, for a record a source served (a `Binary`); a record not added
 *   keeps the source's URL.
 *
 * An external reference (the plan's external reference exact matches) lands
 * on the one server record found for it by identifier.
 */
const landReferences = (
  memo: ResolutionMemo.Type,
  plan: ImportPlan.Type,
  ids: HashMap.HashMap<RecordKey.Type, string>
): ReferenceTable.Type => ({
  recordKeyIndex: memo.recordKeyIndex,
  targets: HashMap.fromIterable(
    Arr.filterMap(plan.entries, (entry) =>
      Option.map(
        targetOf(memo.resolvesAt, ids, entry),
        (target) =>
          [RecordKeyed.keyOf(entry), ResolutionMemo.heldTargetOf(memo, entry, target)] as const
      )
    )
  ),
  externalLinks: externalLinksOf(plan.externalReferenceExactMatches),
})

export { landReferences }
