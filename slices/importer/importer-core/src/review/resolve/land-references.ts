/**
 * Land references: where a reference to each record of an import plan lands
 * for its entry's choice, and what a stub to a record not added shows.
 *
 * @packageDocumentation
 */
import { HumanName } from '@wildflowerhealthio/fhir-r4/data-types'
import { type LogicalReference, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type DateTime, HashMap, Match, Option } from 'effect'

import * as MatchedExternalReference from '../../domain/matches/matched-external-reference.ts'
import type * as ImportPlan from '../../domain/plan/import-plan.ts'
import * as PlanEntry from '../../domain/plan/plan-entry.ts'
import * as IncomingRecord from '../../domain/records/incoming-record.ts'
import type * as RecordKey from '../../domain/records/record-key.ts'
import type * as RecordReferences from '../../domain/records/record-references.ts'
import * as ReferenceTable from './reference-table.ts'

/**
 * The name a Patient or a Practitioner goes by at `now`
 * (`HumanName.displayName`); `None` for any other record, or a person with
 * no name.
 */
const personNameOf = (
  now: DateTime.DateTime,
  record: IncomingRecord.Type
): Option.Option<string> => {
  const resource = IncomingRecord.resourceOf(record)
  return resource.resourceType === 'Patient' || resource.resourceType === 'Practitioner'
    ? Option.fromNullable(HumanName.displayName(resource.name, now))
    : Option.none()
}

/**
 * The record's title (`IncomingRecord.titleOf`) when it has no key
 * identifier; `None` when it has one, since the title of a record keyed by
 * identifier is the literal it would be written under, and a record not
 * added is never written there.
 */
const keylessTitleOf = (record: IncomingRecord.Type): Option.Option<string> =>
  Option.liftPredicate(IncomingRecord.titleOf(record), () =>
    Option.isNone(IncomingRecord.keyIdentifierOf(record))
  )

/**
 * What a stub to `record` shows when the reference has no `display` of its
 * own: a person's name ({@link personNameOf}), else, for a record with no
 * key identifier, its title ({@link keylessTitleOf}), so a stub that has no
 * identifier to name the record by still shows what it was; `None`
 * otherwise.
 */
const stubDisplayOf = (
  now: DateTime.DateTime,
  record: IncomingRecord.Type
): Option.Option<string> => Option.orElse(personNameOf(now, record), () => keylessTitleOf(record))

/**
 * Where a reference to `entry`'s record lands, by the entry's effective
 * choice: a literal to the record under its id when it is written or linked
 * (save as new, merge into existing), a stub when it is not added, nothing
 * when it has no choice.
 */
const targetOf = (
  now: DateTime.DateTime,
  ids: HashMap.HashMap<RecordKey.Type, string>,
  entry: PlanEntry.Type
): Option.Option<ReferenceTable.Target> =>
  Option.flatMap(PlanEntry.effectiveChoice(entry), (choice): Option.Option<ReferenceTable.Target> =>
    Match.value(choice).pipe(
      Match.tag('DontAdd', () =>
        Option.some(
          ReferenceTable.Stub({
            resourceType: IncomingRecord.resourceTypeOf(entry.record),
            keyIdentifier: IncomingRecord.keyIdentifierOf(entry.record),
            display: stubDisplayOf(now, entry.record),
          })
        )
      ),
      Match.orElse(() =>
        Option.map(HashMap.get(ids, entry.record.key), (id) =>
          ReferenceTable.Literal({
            literalReference: IncomingRecord.literalReferenceUnder(entry.record, id),
          })
        )
      )
    )
  )

/** A record of the plan beside the target a reference to it lands on. */
interface RecordTarget {
  readonly record: IncomingRecord.Type
  readonly target: ReferenceTable.Target
}

/** A logical reference beside the target it lands on. */
interface LogicalReferenceTarget {
  readonly logicalReference: LogicalReference.Type
  readonly target: ReferenceTable.Target
}

/**
 * The target of each logical reference naming a record of the import
 * (`RecordReferences.Type`'s `named`): where that record lands.
 */
const namedTargetsOf = (
  recordReferences: RecordReferences.Type,
  recordTargets: readonly RecordTarget[]
): readonly LogicalReferenceTarget[] => {
  const targetsByKey = HashMap.fromIterable(
    recordTargets.map(({ record, target }) => [record.key, target] as const)
  )
  return Arr.filterMap(recordReferences.named, ({ logicalReference, key }) =>
    Option.map(HashMap.get(targetsByKey, key), (target) => ({ logicalReference, target }))
  )
}

/**
 * The target of each matched external reference: a literal to the one server
 * copy of the record it names (`MatchedExternalReference.serverCopiesOf`),
 * none when there are several or none.
 */
const externalTargetsOf = (
  matchedExternalReferences: readonly MatchedExternalReference.Type[]
): readonly LogicalReferenceTarget[] =>
  Arr.filterMap(matchedExternalReferences, (matchedExternalReference) =>
    Option.map(
      onlyElement(MatchedExternalReference.serverCopiesOf(matchedExternalReference)),
      (serverCopy) => ({
        logicalReference: matchedExternalReference.externalReference,
        target: ReferenceTable.Literal({ literalReference: literalReferenceOf(serverCopy) }),
      })
    )
  )

/**
 * Where a reference to each record of `plan` lands, as a reference table.
 *
 * @param now - The instant the name a stub shows a person by is judged at
 * @param plan - The plan, its choices made
 * @param ids - The id each record that is written or linked is written under
 *   or links to
 *
 * @remarks
 * Each record's target ({@link targetOf}) is where a reference names it by:
 * - a logical reference naming it, alone of the import's records (the
 *   plan's record references' `named`);
 * - the literal Place wrote it under (its provisional literal), as a
 *   format's hooks and `meta.source` name it;
 * - the URL a source served it at, which an `Attachment.url` or a literal
 *   spells, for a record a source served (a `Binary`); a record not added
 *   keeps the source's URL.
 *
 * An external reference (the plan's matched external references) lands
 * on the one server record found for it by identifier.
 */
const landReferences = (
  now: DateTime.DateTime,
  plan: ImportPlan.Type,
  ids: HashMap.HashMap<RecordKey.Type, string>
): ReferenceTable.Type => {
  const recordTargets = Arr.filterMap(plan.entries, (entry) =>
    Option.map(targetOf(now, ids, entry), (target): RecordTarget => ({
      record: entry.record,
      target,
    }))
  )
  return ReferenceTable.make({
    logicalReferences: [
      ...namedTargetsOf(plan.recordReferences, recordTargets),
      ...externalTargetsOf(plan.matchedExternalReferences),
    ],
    provisionalLiterals: recordTargets.flatMap(({ record, target }) =>
      record.provisionalLiterals.map((provisionalLiteral) => ({ provisionalLiteral, target }))
    ),
    sourceUrls: Arr.filterMap(recordTargets, ({ record, target }) =>
      Option.map(IncomingRecord.sourceUrlOf(record), (sourceUrl) => ({ sourceUrl, target }))
    ),
  })
}

export { landReferences }
