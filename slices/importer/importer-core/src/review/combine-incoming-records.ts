/**
 * Combining incoming records: which records of a type can be combined, which of
 * several constituents is terminal, and the plan once the reviewer says they
 * are one.
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Either, Option } from 'effect'

import {
  ImportPlan,
  IncomingRecord,
  IncomingResource,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
  SamePersonQuestion,
} from '../domain/index.ts'
import { chooseExisting } from './choose-existing.ts'

/**
 * Why incoming records are not combined, or not put into one server record
 * by a same-person answer, each naming the record it is about.
 *
 * - `UndefinedForConstituents`: a combination is defined for two or more
 *   different records of one type that the plan holds. `record` is the one
 *   that takes these outside that: the same record named as terminal and as
 *   another constituent, a record of another type than the terminal one, a
 *   key the plan holds no entry for, or the terminal one when no other
 *   constituent is named. Records put into a server record are one or more
 *   the plan holds, each of the server record's type, and an answer names
 *   none of them as saved as new too.
 * - `GoesToExistingRecord`: `record` has an identity match on the server
 *   that may be its own (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`),
 *   which is where it goes. It is in no combination, as the terminal constituent
 *   or as another, and no answer puts it anywhere.
 * - `RecordIsNotTerminal`: `record` is combined into an incoming record
 *   already, so it is another record's constituent and not terminal. It is
 *   taken out of that combination first, by any other choice; its terminal record
 *   stands for it in a combination meanwhile.
 * - `ExistingRecordTakenByAnother`: `record`, another record of the import,
 *   would be saved as new under the server record's id
 *   (`otherRecordCollidingWith`), so the server record is taken to be that
 *   record's, and no other goes into it.
 */
type CombineRefusal = Data.TaggedEnum<{
  UndefinedForConstituents: { readonly record: RecordKey.Type }
  GoesToExistingRecord: { readonly record: RecordKey.Type }
  RecordIsNotTerminal: { readonly record: RecordKey.Type }
  ExistingRecordTakenByAnother: { readonly record: RecordKey.Type }
}>

const CombineRefusal = Data.taggedEnum<CombineRefusal>()

/**
 * Why `entry`'s record can be in no combination of several incoming records,
 * neither as the terminal constituent nor as another; `None` when it can.
 * It is the one statement of who can be combined: the list of candidates
 * ({@link combineCandidatesOfType}) and the combination
 * ({@link combineIncomingRecords}) both read it.
 */
const refusalIfInCombination = (entry: PlanEntry.Type): Option.Option<CombineRefusal> => {
  const record = RecordKeyed.keyOf(entry)
  if (RecordReviewed.isCombinedIntoIncoming(entry)) {
    return Option.some(CombineRefusal.RecordIsNotTerminal({ record }))
  }
  return PlanEntry.hasIdentityMatchThatMayBeItsOwn(entry)
    ? Option.some(CombineRefusal.GoesToExistingRecord({ record }))
    : Option.none()
}

/** An incoming record offered to be combined with others of its type, and `refusal`, why it cannot be when it cannot. */
interface CombineCandidate {
  readonly entry: PlanEntry.Type
  readonly refusal: Option.Option<CombineRefusal>
}

/**
 * Every record of `plan` of `resourceType` that is combined into no incoming
 * record, in merge order (`IncomingRecord.inMergeOrder`), each with why it
 * cannot be combined with the others when it cannot
 * ({@link refusalIfInCombination}). So a person is offered once, as their
 * terminal record (`ImportPlan.terminalEntryOf`), and its other constituents
 * come along.
 */
const combineCandidatesOfType = (
  plan: ImportPlan.Type,
  resourceType: string
): readonly CombineCandidate[] =>
  IncomingRecord.inMergeOrder(
    plan.entries.filter(
      (entry) =>
        !RecordReviewed.isCombinedIntoIncoming(entry) &&
        IncomingResource.resourceTypeOf(entry) === resourceType
    )
  ).map((entry) => ({ entry, refusal: refusalIfInCombination(entry) }))

/** Several incoming records to combine: the terminal constituent, and the other constituents, combined into it in this order. */
interface RecordsToCombine {
  readonly terminal: RecordKey.Type
  readonly otherConstituents: readonly RecordKey.Type[]
}

/**
 * Which of the records of `plan` under `keys` is terminal once they are
 * combined, and which are its other constituents: the first in merge order
 * (`IncomingRecord.inMergeOrder`: decoded before implied, then plan order)
 * is terminal, and the rest follow in that order. `None` for fewer than two
 * records of the plan.
 */
const recordsToCombineOf = (
  plan: ImportPlan.Type,
  keys: readonly RecordKey.Type[]
): Option.Option<RecordsToCombine> => {
  const [terminal, ...otherConstituents] = IncomingRecord.inMergeOrder(
    plan.entries.filter((entry) => keys.some((key) => RecordKeyed.sameKey(entry, key)))
  ).map(RecordKeyed.keyOf)
  return terminal !== undefined && Arr.isNonEmptyReadonlyArray(otherConstituents)
    ? Option.some({ terminal, otherConstituents })
    : Option.none()
}

/** Why the record under `otherConstituent` is not combined into `terminalEntry`; `Right` its entry when it is. */
const entryToCombine = (
  plan: ImportPlan.Type,
  terminalEntry: PlanEntry.Type,
  otherConstituent: RecordKey.Type
): Either.Either<PlanEntry.Type, CombineRefusal> =>
  Either.gen(function* () {
    const otherConstituentEntry = yield* Either.fromOption(
      Option.filter(
        ImportPlan.get(plan, otherConstituent),
        (entry) =>
          !RecordKeyed.sameKey(entry, terminalEntry) &&
          IncomingResource.resourceTypeOf(entry) === IncomingResource.resourceTypeOf(terminalEntry)
      ),
      () => CombineRefusal.UndefinedForConstituents({ record: otherConstituent })
    )
    return yield* entryInCombination(otherConstituentEntry)
  })

/** `entry` when its record can be in a combination, else why not ({@link refusalIfInCombination}). */
const entryInCombination = (entry: PlanEntry.Type): Either.Either<PlanEntry.Type, CombineRefusal> =>
  Option.match(refusalIfInCombination(entry), {
    onNone: () => Either.right(entry),
    onSome: Either.left,
  })

/**
 * The entry of the record under `terminal`, when the records under
 * `terminal` and `otherConstituents` can be combined in `plan`; else the
 * first refusal met, naming its record ({@link CombineRefusal}).
 */
const terminalEntryToCombine = (
  plan: ImportPlan.Type,
  { terminal, otherConstituents }: RecordsToCombine
): Either.Either<PlanEntry.Type, CombineRefusal> =>
  Either.gen(function* () {
    const terminalEntry = yield* Either.flatMap(
      Either.fromOption(ImportPlan.get(plan, terminal), () =>
        CombineRefusal.UndefinedForConstituents({ record: terminal })
      ),
      entryInCombination
    )
    if (otherConstituents.length === 0) {
      return yield* Either.left(CombineRefusal.UndefinedForConstituents({ record: terminal }))
    }
    yield* Either.all(otherConstituents.map((key) => entryToCombine(plan, terminalEntry, key)))
    return terminalEntry
  })

/** Why the records under `recordsToCombine` are not combined in `plan` ({@link combineIncomingRecords}); `None` when they are. */
const combineRefusalOf = (
  plan: ImportPlan.Type,
  recordsToCombine: RecordsToCombine
): Option.Option<CombineRefusal> => Either.getLeft(terminalEntryToCombine(plan, recordsToCombine))

/** The existing record what becomes of `entry`'s record merges it into in `plan` (`ImportPlan.terminalChoiceOf`); `None` for any other choice and for none. */
const existingRecordGoneInto = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type
): Option.Option<FhirResourceWithId> =>
  Option.flatMap(ImportPlan.terminalChoiceOf(plan, entry), RecordChoice.existingRecordOf)

/**
 * `combined`, the plan once the records under `keys` are one, its terminal
 * record the first of them and undecided, with what becomes of it by what was
 * decided for each of them in `plan`, before:
 *
 * - One went into a server record: they all do, taking the fields that fill
 *   its gaps (`chooseExisting`). When they went into several, none is chosen.
 * - Else the server may hold one of them, and nothing was chosen for it: none
 *   is chosen, so it is asked about at the terminal record.
 * - Else it is saved as new: with who it is said, nothing else is open.
 *
 * @remarks
 * Every constituent has its say, so which of them comes first in the files
 * changes nothing but which record is kept.
 */
const withTerminalDecided = (
  plan: ImportPlan.Type,
  combined: ImportPlan.Type,
  keys: Arr.NonEmptyReadonlyArray<RecordKey.Type>
): ImportPlan.Type => {
  const constituents = Arr.filterMap(keys, (key) => ImportPlan.get(plan, key))
  const [existing, ...othersExisting] = Arr.dedupeWith(
    Arr.filterMap(constituents, (entry) => existingRecordGoneInto(plan, entry)),
    sameStoredResource
  )
  if (existing !== undefined) {
    return othersExisting.length === 0
      ? Option.getOrElse(chooseExisting(combined, keys[0], existing), () => combined)
      : combined
  }
  const isServerMatchOpen = constituents.some((entry) =>
    SamePersonQuestion.isAskedAboutOnServer(plan, entry)
  )
  return isServerMatchOpen
    ? combined
    : ImportPlan.choose(combined, [keys[0]], RecordChoice.SaveAsNewRecord())
}

/**
 * `plan` with Save as new cleared for the record under `terminal`, when the
 * reviewer chose it and the server may hold one of the records under
 * `otherConstituents`, with nothing decided for it
 * (`SamePersonQuestion.isAskedAboutOnServer`): once they are one, which
 * server record they are is asked at the terminal record. Otherwise `plan`
 * as it is.
 *
 * @remarks
 * A terminal record whose suggestion is Save as new (no match) is never
 * undecided, so clearing a choice does not reopen it: such a combination is
 * saved as new, and the other record's server match is not asked about. With
 * the other record first in the files it is the terminal one, and is asked.
 */
const terminalSavedAsNewReopenedIn = (
  plan: ImportPlan.Type,
  terminal: RecordKey.Type,
  otherConstituents: readonly RecordKey.Type[]
): ImportPlan.Type => {
  const isSavedAsNew = Option.exists(
    Option.flatMap(ImportPlan.get(plan, terminal), ({ chosen }) => chosen),
    RecordChoice.is('SaveAsNewRecord')
  )
  const isServerMatchOpen = otherConstituents.some((key) =>
    Option.exists(ImportPlan.get(plan, key), (entry) =>
      SamePersonQuestion.isAskedAboutOnServer(plan, entry)
    )
  )
  return isSavedAsNew && isServerMatchOpen ? ImportPlan.reset(plan, [terminal]) : plan
}

/**
 * `plan` with each record under one of `otherConstituents` combined into the
 * one under `terminal`, and that one's edit made `editOfTerminal`. It is
 * a choice for the other constituents, one for a terminal record that has
 * none, and one edit, each made as any other is:
 *
 * 1. The records under `otherConstituents` are combined into the one under
 *    `terminal` (`ImportPlan.choose` with `CombineIntoIncomingRecord`). That
 *    removes their own edits, as any choice that changes the record a record
 *    goes into does, by a merge or a combination. The other constituents of
 *    each of `otherConstituents` come along as they are.
 * 2. A terminal record with a choice keeps it: one sent to a server record
 *    takes the others there, and one not to be added stays so. But one the
 *    reviewer saved as new, while the server may hold another of them, is
 *    asked about again ({@link terminalSavedAsNewReopenedIn}). One with none
 *    gets the choice all the constituents give it
 *    ({@link withTerminalDecided}), whichever of them is the terminal one.
 * 3. The terminal record's edit is `editOfTerminal` from then on
 *    (`ImportPlan.setEdit`): `Some` sets it, and `None` clears the one it
 *    had.
 *
 * @returns Why the records are not combined ({@link CombineRefusal}), when they
 *   are not: the first refusal met, naming its record. It is all or
 *   nothing, so one record refused leaves the plan as it is. Every record
 *   named, the terminal one too, is one that can be in a combination
 *   ({@link refusalIfInCombination}), so what is refused is what
 *   {@link combineCandidatesOfType} leaves out or marks.
 *
 * @remarks
 * Nothing is copied from the other constituents by this. What is wanted of
 * them is in the edit (`synthesizedCombinationOf` makes one to start from), and from
 * then on it is the terminal record's edit and nothing more: it stays
 * when a combination is undone, a choice it does not stand under removes it
 * (`PlanEntry.keepsEdit`: a server record chosen for a record that had
 * none), and a read again drops it, as it drops every edit.
 */
const combineIncomingRecords = (
  planAsItStands: ImportPlan.Type,
  {
    terminal,
    otherConstituents,
    editOfTerminal,
  }: RecordsToCombine & { readonly editOfTerminal: Option.Option<FhirResource> }
): Either.Either<ImportPlan.Type, CombineRefusal> =>
  Either.gen(function* () {
    const plan = terminalSavedAsNewReopenedIn(planAsItStands, terminal, otherConstituents)
    const terminalEntry = yield* terminalEntryToCombine(plan, { terminal, otherConstituents })
    const withOtherConstituentsCombined = ImportPlan.choose(
      plan,
      otherConstituents,
      RecordChoice.CombineIntoIncomingRecord({ nextConstituent: terminal })
    )
    const decided = RecordReviewed.isUndecided(terminalEntry)
      ? withTerminalDecided(plan, withOtherConstituentsCombined, [terminal, ...otherConstituents])
      : withOtherConstituentsCombined
    return ImportPlan.setEdit(decided, terminal, editOfTerminal)
  })

export {
  combineCandidatesOfType,
  combineIncomingRecords,
  CombineRefusal,
  combineRefusalOf,
  recordsToCombineOf,
}
export type { CombineCandidate, RecordsToCombine }
