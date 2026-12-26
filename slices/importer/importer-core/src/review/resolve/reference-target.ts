/**
 * A reference target: what a reference to one record of an import becomes
 * for that record's choice, and what a stub to a record not added shows.
 *
 * @packageDocumentation
 */
import { HumanName, type IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, type DateTime, Equal, type Equivalence, Option } from 'effect'

import {
  ImportPlan,
  IncomingResource,
  type PlanEntry,
  RecordChoice,
  RecordDesignation,
  RecordReviewed,
} from '../../domain/index.ts'

/**
 * What a reference to one record becomes, by the record's choice:
 *
 * - `AsIs`: the record has no choice, so the reference stays as it is.
 * - `Stub`: the record is not added, so the reference names it without a
 *   literal: its `type`, `identifier` and `display`, the `display` shown
 *   when there is one and the reference has none of its own.
 * - `Literal`: the record's choice adds it (save as new, a merge), so the
 *   reference is a literal to the record under its id, for a merge the id of
 *   the record merged into.
 *
 * @remarks
 * A target is all of a record's choice that resolving another record
 * reads. A choice that leaves a record's target as it was, a merge into
 * the same server record taking other fields, changes nothing for the
 * records that reference it.
 *
 * A stub names the record by `resourceType` and, when it has one, its
 * `keyIdentifier`, when a reference named it by its provisional literal. A record
 * with no key identifier is named by its type and display alone: nothing is
 * written under its provisional literal, so the literal is never kept.
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  AsIs: Record<never, never>
  Stub: {
    readonly resourceType: ResourceType.Type
    readonly keyIdentifier: Option.Option<IdentifierAndReference.QualifiedIdentifierType>
    readonly display: Option.Option<string>
  }
  Literal: { readonly literalReference: string }
}>

const { AsIs, Stub, Literal } = Data.taggedEnum<Type>()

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
  Option.isNone(IncomingResource.keyIdentifierOf(record))
    ? Option.some(RecordDesignation.designationOf(record))
    : Option.none()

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

/** A {@link Type} that is a stub: what a reference to a record not added names it by. */
type StubTarget = Extract<Type, { readonly _tag: 'Stub' }>

/**
 * The stub a reference to `record` lands on when the record is not added:
 * its type, its key identifier, and what it shows ({@link stubDisplayOf}).
 *
 * @param now - The instant the name a stub shows a person by is judged at
 */
const stubOf = (
  now: DateTime.DateTime,
  record: IncomingResource.Type & RecordDesignation.Type
): StubTarget =>
  Stub({
    resourceType: IncomingResource.resourceTypeOf(record),
    keyIdentifier: IncomingResource.keyIdentifierOf(record),
    display: stubDisplayOf(now, record),
  })

/**
 * The target of `entry`'s record, by the entry's choice in `plan`: as it
 * is when it has none in force (`ImportPlan.isUndecided`), a literal to the
 * record under the id its choice adds it under (`ImportPlan.idIfAdded`),
 * a stub when its choice does not add it.
 *
 * @param now - The instant the name a stub shows a person by is judged at
 *
 * @remarks
 * A function of `now`, `entry` and the entry it merges into
 * (`ImportPlan.entryMergedIntoOf`), and nothing else of `plan`. A stub is made from the entry's
 * record and `now`, never from its edit or its choice, so at one instant a
 * record has one stub.
 */
const of = (now: DateTime.DateTime, plan: ImportPlan.Type, entry: PlanEntry.Type): Type =>
  ImportPlan.isUndecided(plan, entry)
    ? AsIs()
    : ImportPlan.idIfAdded(plan, entry).pipe(
        Option.match({
          onSome: (id) =>
            Literal({ literalReference: IncomingResource.literalReferenceUnder(entry, id) }),
          onNone: () => stubOf(now, entry),
        })
      )

/**
 * Two targets are one when they say the same thing: the same literal, or
 * the same case with every part equal (`Equal`).
 *
 * @remarks
 * Two literals compare by their text alone, without hashing either: a plan
 * of thousands of records compares one per record on every choice
 * (`ResolutionMemo.canonicalTargetOf`).
 */
const equivalence: Equivalence.Equivalence<Type> = (left, right) =>
  left._tag === 'Literal' && right._tag === 'Literal'
    ? left.literalReference === right.literalReference
    : Equal.equals(left, right)

/** A record's entry in one plan, which its target is read from. */
interface EntryInPlan {
  readonly plan: ImportPlan.Type
  readonly entry: PlanEntry.Type
}

/**
 * Whether a reference to a record lands elsewhere once its plan changes
 * from `before` to `after`: the record's target after is another than
 * before ({@link equivalence}).
 *
 * @param now - The instant the name a stub shows a person by is judged at
 *
 * @remarks
 * A choice into, out of or between Don't add, Save as new, a merge and no
 * choice lands it elsewhere, and so does a merge into another existing
 * record. The same choice again, a merge into the same existing record
 * taking other fields, and an edit leave it where it lands. A record merged
 * into an incoming one lands elsewhere when that one does, its own entry the
 * same object, so its target is compared though its entry is not replaced.
 */
const landsElsewhere = ({
  now,
  before,
  after,
}: {
  readonly now: DateTime.DateTime
  readonly before: EntryInPlan
  readonly after: EntryInPlan
}): boolean => {
  const mergesIntoIncoming = Option.exists(
    RecordReviewed.effectiveChoiceOf(after.entry),
    RecordChoice.is('MergeIntoIncomingRecord')
  )
  return (
    (before.entry !== after.entry || mergesIntoIncoming) &&
    !equivalence(of(now, before.plan, before.entry), of(now, after.plan, after.entry))
  )
}

/** Whether a reference landing on `target` is changed: every case but `AsIs`. */
const changesReference = (target: Type): boolean => target._tag !== 'AsIs'

/** `target`'s literal reference; `None` for a stub or a reference left as it is. */
const literalReferenceIfLiteral = (target: Type): Option.Option<string> =>
  target._tag === 'Literal' ? Option.some(target.literalReference) : Option.none()

/** What `target` shows when it is a stub with something to show; `None` otherwise. */
const displayIfStub = (target: Type): Option.Option<string> =>
  target._tag === 'Stub' ? target.display : Option.none()

export {
  AsIs,
  changesReference,
  displayIfStub,
  equivalence,
  landsElsewhere,
  Literal,
  literalReferenceIfLiteral,
  of,
  Stub,
  stubOf,
}
export type { StubTarget, Type }
