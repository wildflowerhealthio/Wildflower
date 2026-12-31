/**
 * A plan's resolution: each record of an import plan resolved, with what
 * becomes of it, which says how the plan counts it, the id it is written
 * under or links to and what is written for it, and its references once
 * resolved.
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
  ResourceReferences,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Data, HashMap, HashSet, Match, Option, pipe } from 'effect'

import {
  IncomingRecord,
  IncomingResource,
  type OnePerRecord,
  PlanEntry,
  RecordChoice,
  RecordDesignation,
  FileSetMember,
  type RecordKey,
  RecordKeyed,
  type RecordKeyIndex,
  RecordReviewed,
  Contribution,
} from '../../domain/index.ts'

/**
 * Every label the plan counts a resolved record by ({@link Label}), in the
 * order the plan's totals list them.
 */
const labels = [
  'Create',
  'Update',
  'CombinedIntoNewRecord',
  'LinkToExisting',
  'DontAdd',
  'CombinedIntoUndecidedRecord',
  'Open',
  'Unneeded',
] as const satisfies readonly Outcome['_tag'][]

/** How the plan counts a resolved record: the tag of its {@link Outcome}. */
type Label = (typeof labels)[number]

/**
 * What becomes of a resolved record, each case holding what it has.
 *
 * - `Create`: saved as new; `written` is its resolved resource under its
 *   id, carrying the identifiers of the records combined into it.
 * - `Update`: merged into a server record that something is written for (a
 *   taken field, an edit, an identifier or a link it gains); `written` is
 *   that record's write, which every record merging into it shares.
 * - `CombinedIntoNewRecord`: combined into an incoming record, where the
 *   terminal record is saved as new; `id` is that record's id, and its
 *   `Create` holds the one write. A record combined into an incoming record
 *   whose terminal record goes into a server record is `Update` or
 *   `LinkToExisting`, as one merged there taking no field.
 * - `LinkToExisting`: merged into a server record that nothing is written
 *   for; `existingId` is that record's id.
 * - `DontAdd`: not added.
 * - `CombinedIntoUndecidedRecord`: a nonterminal constituent of a terminal
 *   record the plan holds, for which nothing is decided. Its decision is
 *   that record's: it waits on it, blocking the write as `Open` does.
 * - `Open`: nothing decided, and the decision is the record's own
 *   (`ImportPlan.keysToDecide` names it).
 * - `Unneeded`: an implied record that nothing written names, whose choice
 *   would write something (save it as new, or add a field, an edit, an
 *   identifier or a link to the server record it merges into), so nothing
 *   is written for it.
 */
type Outcome = Data.TaggedEnum<{
  Create: { readonly written: FhirResourceWithId }
  Update: { readonly written: FhirResourceWithId }
  CombinedIntoNewRecord: { readonly id: string }
  LinkToExisting: { readonly existingId: string }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  DontAdd: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  CombinedIntoUndecidedRecord: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Open: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Unneeded: Record<never, never>
}>

const Outcome = Data.taggedEnum<Outcome>()

/**
 * One reference of a record's resource as reviewed, once resolved, at its
 * path, beside the key of the record of the import it names as the record
 * holds it, before it is resolved (`RecordKeyIndex.namedRecordKeysIn`);
 * `None` when it names none.
 */
interface ResolvedReference extends ResourceReferences.ReferenceAt {
  readonly namedRecordKey: Option.Option<RecordKey.Type>
}

/**
 * One record of the plan resolved, beside its `entry`: what becomes of it
 * (`outcome`), read by {@link labelOf}, {@link idIfWrittenOrLinked} and
 * {@link writtenOf}.
 *
 * @remarks
 * A class, so that it is keyed (`RecordKeyed.Type`), holds its record's
 * designation (`RecordDesignation.Type`) and file sets
 * (`FileSetMember.Type`), and holds its record as reviewed
 * (`RecordReviewed.Type`), which takes holding the record's incoming
 * resource (`IncomingResource.Type`), and only {@link makeResolvedRecord} and
 * {@link makeUnneededRecord} make one.
 */
class ResolvedRecord
  extends Data.Class<{
    readonly entry: PlanEntry.Type
    readonly outcome: Outcome
    /** Every reference of the entry's resource as reviewed (its edit, else its record's resource), once resolved, in the order it holds them. */
    readonly resolvedReferences: readonly ResolvedReference[]
  }>
  implements
    RecordKeyed.Type,
    IncomingResource.Type,
    RecordDesignation.Type,
    FileSetMember.Type,
    RecordReviewed.Type
{
  /** The key of the record its entry is for. */
  [RecordKeyed.symbol](): RecordKey.Type {
    return RecordKeyed.keyOf(this.entry)
  }

  /** The incoming resource of its entry's record: the record as it came, not as resolved or written. */
  [IncomingResource.symbol](): FhirResourceWithoutId {
    return IncomingResource.resourceOf(this.entry)
  }

  /** The designation of its entry's record. */
  [RecordDesignation.symbol](): string {
    return RecordDesignation.designationOf(this.entry)
  }

  /** The file sets its entry's record is in. */
  [FileSetMember.symbol](): FileSetMember.Membership {
    return FileSetMember.membershipOf(this.entry)
  }

  /** What review made of its entry's record: what its `outcome` and `resolvedReferences` were resolved from. */
  [RecordReviewed.symbol](): RecordReviewed.Review {
    return RecordReviewed.reviewOf(this.entry)
  }
}

/** How the plan counts `resolved`: the tag of its outcome. */
const labelOf = ({ outcome }: ResolvedRecord): Label => outcome._tag

/**
 * Whether nothing is decided for `resolved`'s record, which blocks the
 * write: its outcome is `Open`, or `CombinedIntoUndecidedRecord` for a
 * record combined into an incoming record while nothing is decided for the
 * terminal record.
 */
const isUndecided = ({ outcome }: ResolvedRecord): boolean =>
  Outcome.$is('Open')(outcome) || Outcome.$is('CombinedIntoUndecidedRecord')(outcome)

/**
 * The id `resolved`'s record is written under or links to: its write's for
 * `Create` and `Update`, the new record's for `CombinedIntoNewRecord`, the
 * server record's for `LinkToExisting`. `None` for every other outcome,
 * which neither writes nor links it.
 */
const idIfWrittenOrLinked = ({ outcome }: ResolvedRecord): Option.Option<string> =>
  Outcome.$match(outcome, {
    Create: ({ written }) => Option.some(written.id),
    Update: ({ written }) => Option.some(written.id),
    CombinedIntoNewRecord: ({ id }) => Option.some(id),
    LinkToExisting: ({ existingId }) => Option.some(existingId),
    DontAdd: () => Option.none(),
    CombinedIntoUndecidedRecord: () => Option.none(),
    Open: () => Option.none(),
    Unneeded: () => Option.none(),
  })

/**
 * What is written for `resolved`'s record, for `Create` and `Update`;
 * `None` for every other outcome. Records that merge into one server
 * record share its one write.
 */
const writtenOf = ({ outcome }: ResolvedRecord): Option.Option<FhirResourceWithId> =>
  Outcome.$match(outcome, {
    Create: ({ written }) => Option.some(written),
    Update: ({ written }) => Option.some(written),
    CombinedIntoNewRecord: () => Option.none(),
    LinkToExisting: () => Option.none(),
    DontAdd: () => Option.none(),
    CombinedIntoUndecidedRecord: () => Option.none(),
    Open: () => Option.none(),
    Unneeded: () => Option.none(),
  })

/**
 * The new record `resolved`'s record is saved as, for `Create`; `None` for
 * every other outcome. The write creates it: the server is to hold nothing
 * under its literal reference.
 */
const createdOf = ({ outcome }: ResolvedRecord): Option.Option<FhirResourceWithId> =>
  Outcome.$match(outcome, {
    Create: ({ written }) => Option.some(written),
    Update: () => Option.none(),
    CombinedIntoNewRecord: () => Option.none(),
    LinkToExisting: () => Option.none(),
    DontAdd: () => Option.none(),
    CombinedIntoUndecidedRecord: () => Option.none(),
    Open: () => Option.none(),
    Unneeded: () => Option.none(),
  })

/**
 * The new record `resolved`'s record is saved as ({@link createdOf}), when
 * its record's provisional id is derived; `None` when it is minted.
 *
 * @remarks
 * Any import of the same record derives the same id, so the server may
 * come to hold a record under it, or under the id after it
 * (`PlanEntry.idIfSavedAsNew`). A minted id is this import's alone: what
 * the server holds under it is what an earlier write of this import put
 * there.
 */
const createdUnderDerivedIdOf = (resolved: ResolvedRecord): Option.Option<FhirResourceWithId> =>
  Option.filter(
    createdOf(resolved),
    () => IncomingRecord.provisionalIdOf(resolved.entry.record)._tag === 'Derived'
  )

/**
 * Every record of a plan resolved: one resolved record per record, in plan
 * order, each found by its record's key (`OnePerRecord.Type`).
 */
type Type = OnePerRecord.Type<ResolvedRecord>

/**
 * What the choice that decides a landed record makes of its resolved
 * resource.
 *
 * - `MergedIntoExisting`: what the record contributes to the existing
 *   record it merges into, bringing the resolved resource
 *   (`Contribution.fromMerge`). For a record combined into an incoming
 *   record whose terminal record merges into an existing record, it is the
 *   contribution of a merge into that record that takes no field.
 * - `CombinedIntoNew`: the record is combined into an incoming record, and
 *   the terminal record, the one under `newRecordKey`, is saved as new
 *   under `newRecordId`. It brings `resolvedResource` for its identifiers
 *   alone.
 * - `SavedAsNew`: the resolved resource under the entry's id if saved as
 *   new (`PlanEntry.idIfSavedAsNew`).
 * - `NotAdded`: nothing, for don't add.
 */
type LandedChoice = Data.TaggedEnum<{
  MergedIntoExisting: { readonly contribution: Contribution.Type }
  CombinedIntoNew: {
    readonly newRecordKey: RecordKey.Type
    readonly newRecordId: string
    readonly resolvedResource: FhirResource
  }
  SavedAsNew: { readonly newRecord: FhirResourceWithId }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotAdded: Record<never, never>
}>

const { MergedIntoExisting, CombinedIntoNew, SavedAsNew, NotAdded, $is } =
  Data.taggedEnum<LandedChoice>()

/**
 * A record of the plan once its references have landed: its entry, and
 * what the entry's resource as reviewed (its edit, else the record's
 * resource) gives once its references are resolved: that resolved
 * resource's references, and what the choice that decides the record makes
 * of it.
 *
 * @remarks
 * A class, so that it is keyed (`RecordKeyed.Type`), is of a member of file
 * sets (`FileSetMember.Type`) and holds its record as reviewed
 * (`RecordReviewed.Type`), which takes holding the record's incoming
 * resource (`IncomingResource.Type`): each by asking its entry. Only
 * {@link makeLandedRecord} makes one.
 */
class LandedRecord
  extends Data.Class<{
    readonly entry: PlanEntry.Type
    /** Every reference of the resolved resource, beside the record of the import it names. */
    readonly references: readonly ResolvedReference[]
    /** What the choice that decides the record makes of the resolved resource; `None` while nothing is decided for it. */
    readonly landedChoice: Option.Option<LandedChoice>
    /** Whether the record is a nonterminal constituent of a terminal record the plan holds, whose choice decides it. */
    readonly isNonterminalConstituent: boolean
  }>
  implements RecordKeyed.Type, IncomingResource.Type, FileSetMember.Type, RecordReviewed.Type
{
  /** The key of the record its entry is for. */
  [RecordKeyed.symbol](): RecordKey.Type {
    return RecordKeyed.keyOf(this.entry)
  }

  /** The incoming resource of its entry's record: the record as it came, not as landed. */
  [IncomingResource.symbol](): FhirResourceWithoutId {
    return IncomingResource.resourceOf(this.entry)
  }

  /** Its entry's record's membership of file sets. */
  [FileSetMember.symbol](): FileSetMember.Membership {
    return FileSetMember.membershipOf(this.entry)
  }

  /** What review made of its entry's record, which `landedChoice` was made from. */
  [RecordReviewed.symbol](): RecordReviewed.Review {
    return RecordReviewed.reviewOf(this.entry)
  }
}

/**
 * What `choice`, `entry`'s own, makes of `resolvedResource`, its resource
 * with its references resolved.
 */
const landedChoiceOfOwn = (
  entry: PlanEntry.Type,
  choice: RecordChoice.Terminal,
  resolvedResource: FhirResource
): LandedChoice =>
  Match.valueTags(choice, {
    MergeIntoExistingRecord: (merge) =>
      MergedIntoExisting({
        contribution: Contribution.fromMerge(entry, merge, resolvedResource),
      }),
    SaveAsNewRecord: () =>
      SavedAsNew({ newRecord: { ...resolvedResource, id: PlanEntry.idIfSavedAsNew(entry) } }),
    DontAdd: () => NotAdded(),
  })

/**
 * What `choice`, that of `terminal`, makes of `resolvedResource`, the
 * resolved resource of a nonterminal constituent of its record: it goes wherever
 * that record goes, bringing its identifiers and taking no field.
 */
const landedChoiceOfCombined = (
  terminal: PlanEntry.Type,
  choice: RecordChoice.Terminal,
  resolvedResource: FhirResource
): LandedChoice =>
  Match.valueTags(choice, {
    MergeIntoExistingRecord: ({ existing }) =>
      MergedIntoExisting({
        contribution: Contribution.TakenFields({
          existing,
          incomingResource: resolvedResource,
          fieldsTaken: HashSet.empty(),
        }),
      }),
    SaveAsNewRecord: () =>
      CombinedIntoNew({
        newRecordKey: RecordKeyed.keyOf(terminal),
        newRecordId: PlanEntry.idIfSavedAsNew(terminal),
        resolvedResource,
      }),
    DontAdd: () => NotAdded(),
  })

/**
 * What the choice that decides `entry`'s record makes of `resolvedResource`,
 * its resource with its references resolved: the effective choice of
 * `terminal`, its terminal entry
 * (`ImportPlan.terminalEntryOf`). `None` while that entry has no choice,
 * and when there is none.
 */
const landedChoiceOf = (
  entry: PlanEntry.Type,
  terminal: Option.Option<PlanEntry.Type>,
  resolvedResource: FhirResource
): Option.Option<LandedChoice> =>
  Option.flatMap(terminal, (terminalEntry) =>
    pipe(
      RecordReviewed.effectiveChoiceOf(terminalEntry),
      Option.filter(RecordChoice.isTerminal),
      Option.map((choice) =>
        terminalEntry === entry
          ? landedChoiceOfOwn(entry, choice, resolvedResource)
          : landedChoiceOfCombined(terminalEntry, choice, resolvedResource)
      )
    )
  )

/**
 * The record of `entry` landed: `terminal` is the terminal entry of
 * it, `resolvedResource` is its resource as reviewed with its references
 * resolved, and `namedRecordKeys` the record each reference of its resource
 * as reviewed names, by its path.
 */
const makeLandedRecord = (
  entry: PlanEntry.Type,
  terminal: Option.Option<PlanEntry.Type>,
  namedRecordKeys: RecordKeyIndex.NamedRecordKeys,
  resolvedResource: FhirResource
): LandedRecord =>
  new LandedRecord({
    entry,
    references: ResourceReferences.collect(resolvedResource).map(
      (resolvedReference): ResolvedReference => ({
        ...resolvedReference,
        namedRecordKey: HashMap.get(namedRecordKeys, resolvedReference.path),
      })
    ),
    landedChoice: landedChoiceOf(entry, terminal, resolvedResource),
    isNonterminalConstituent: Option.exists(
      terminal,
      (terminalEntry) => !RecordKeyed.sameKey(terminalEntry, entry)
    ),
  })

/** What `landed`'s record contributes to the existing record it goes into; `None` when it goes into none. */
const contributionIfMerged = ({ landedChoice }: LandedRecord): Option.Option<Contribution.Type> =>
  pipe(
    landedChoice,
    Option.filter($is('MergedIntoExisting')),
    Option.map(({ contribution }) => contribution)
  )

/** The new record `landed`'s record is saved as; `None` when it is not saved as new. */
const newRecordIfSavedAsNew = ({ landedChoice }: LandedRecord): Option.Option<FhirResourceWithId> =>
  pipe(
    landedChoice,
    Option.filter($is('SavedAsNew')),
    Option.map(({ newRecord }) => newRecord)
  )

/** What `landed`'s record brings to the record saved as new it is combined into, and that record's key; `None` when it is combined into none. */
const combinationIntoNewOf = ({
  landedChoice,
}: LandedRecord): Option.Option<Data.TaggedEnum.Value<LandedChoice, 'CombinedIntoNew'>> =>
  Option.filter(landedChoice, $is('CombinedIntoNew'))

/**
 * The literal reference `landed`'s record is written under when the choice
 * that decides it adds it: its new record's, that of the new record it is
 * combined into, or that of the existing record it goes into. `None` when it
 * is not added, and while nothing is decided.
 */
const literalReferenceIfAdded = (landed: LandedRecord): Option.Option<string> =>
  Option.flatMap(
    landed.landedChoice,
    Match.valueTags({
      SavedAsNew: ({ newRecord }) => Option.some(literalReferenceOf(newRecord)),
      CombinedIntoNew: ({ newRecordId }) =>
        Option.some(IncomingResource.literalReferenceUnder(landed, newRecordId)),
      MergedIntoExisting: ({ contribution }) =>
        Option.some(literalReferenceOf(contribution.existing)),
      NotAdded: () => Option.none(),
    })
  )

/**
 * `landed`'s record resolved, by what the choice that decides it makes of
 * its resolved resource (`LandedChoice`): saved as new is `Create`, writing
 * what `written` holds, else its new record; combined into a new record is
 * `CombinedIntoNewRecord`; merged into existing is `Update` when `written`
 * holds the server record's write and `LinkToExisting` when it holds none;
 * not added is `DontAdd`. Nothing decided is `CombinedIntoUndecidedRecord`
 * for a nonterminal constituent of a terminal record the plan holds, which is
 * undecided, else `Open`: a record waiting on a decision of its own, the
 * terminal record itself or one whose chain of combinations names a record
 * the plan does not hold or comes back on itself.
 *
 * @param written - What is written for the record it is written as: its own
 *   new record carrying the identifiers of the records combined into it, or
 *   the server record it goes into. No other case reads it.
 */
const makeResolvedRecord = (
  landed: LandedRecord,
  written: Option.Option<FhirResourceWithId>
): ResolvedRecord =>
  new ResolvedRecord({
    entry: landed.entry,
    outcome: Option.match(landed.landedChoice, {
      onNone: () =>
        landed.isNonterminalConstituent ? Outcome.CombinedIntoUndecidedRecord() : Outcome.Open(),
      onSome: Match.valueTags({
        SavedAsNew: ({ newRecord }) =>
          Outcome.Create({ written: Option.getOrElse(written, () => newRecord) }),
        CombinedIntoNew: ({ newRecordId }) => Outcome.CombinedIntoNewRecord({ id: newRecordId }),
        MergedIntoExisting: ({ contribution }) =>
          Option.match(written, {
            onNone: () => Outcome.LinkToExisting({ existingId: contribution.existing.id }),
            onSome: (writtenForExisting) => Outcome.Update({ written: writtenForExisting }),
          }),
        NotAdded: () => Outcome.DontAdd(),
      }),
    }),
    resolvedReferences: landed.references,
  })

/** The record of `landed` resolved as unneeded: its choice would write something, but nothing written names it, so it is neither written nor linked. */
const makeUnneededRecord = (landed: LandedRecord): ResolvedRecord =>
  new ResolvedRecord({
    entry: landed.entry,
    outcome: Outcome.Unneeded(),
    resolvedReferences: landed.references,
  })

export {
  contributionIfMerged,
  createdOf,
  createdUnderDerivedIdOf,
  idIfWrittenOrLinked,
  isUndecided,
  labelOf,
  labels,
  literalReferenceIfAdded,
  makeLandedRecord,
  makeResolvedRecord,
  makeUnneededRecord,
  combinationIntoNewOf,
  newRecordIfSavedAsNew,
  writtenOf,
}
export type { Label, LandedRecord, Outcome, ResolvedRecord, ResolvedReference, Type }
