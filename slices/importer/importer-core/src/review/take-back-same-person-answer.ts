/**
 * Same-person answers taken back: the plan once a question is asked again.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Equal, Option } from 'effect'

import {
  ImportPlan,
  type PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
  SamePersonQuestion,
} from '../domain/index.ts'

/**
 * `plan` with every answer to `question` taken back, so it asks the question
 * again as before any answer, with the same first ticks: when one answer
 * left records asked and a later one answered them, both are taken back. Nothing holds which choices an answer made, so they are read off the
 * plan: a record of the question is taken back when its question's answer
 * decides it (`SamePersonQuestion.isDecidedByAnswer`), when it is in one
 * combination with another record of the question, or when it goes into
 * the server record such a record goes into. Any other record of the
 * question, one with a server match of its own, was decided on its own
 * card, and is left as it is.
 *
 * Each record taken back is back at its suggestion (`ImportPlan.reset`), so
 * a combination is taken apart, and each record one of them was combined
 * into loses its edit, the combined record's. An edit the reviewer made to
 * that record before the answer is in the combined record's edit, so it is
 * lost too, and the review names it among the edits removed
 * (`ReviewMachine.editsRemovedBy`).
 *
 * @remarks
 * Where the plan cannot tell an answer's choices from others:
 *
 * - A record with a server match that the answer sent into a server record,
 *   with no record its answer decides beside it, stays there.
 * - A record sent to a server record on its own card before an answer sent
 *   a record it decides there too is taken back with it.
 * - A choice made by hand for a record the answer decides is taken back as
 *   an answer's is.
 */
const takeBackSamePersonAnswer = (
  plan: ImportPlan.Type,
  question: SamePersonQuestion.Type
): ImportPlan.Type => {
  const entries = Arr.filterMap(question.records, ({ entry }) =>
    ImportPlan.get(plan, RecordKeyed.keyOf(entry))
  )
  const terminalKeyOf = (entry: PlanEntry.Type): Option.Option<RecordKey.Type> =>
    Option.map(ImportPlan.terminalEntryOf(plan, entry), RecordKeyed.keyOf)
  const existingGoneInto = (entry: PlanEntry.Type): Option.Option<FhirResourceWithId> =>
    Option.flatMap(ImportPlan.terminalChoiceOf(plan, entry), RecordChoice.existingRecordOf)
  const existingGoneIntoByAnswer = Arr.filterMap(
    entries.filter(SamePersonQuestion.isDecidedByAnswer),
    existingGoneInto
  )
  const isCombinedWithAnother = (entry: PlanEntry.Type): boolean => {
    const terminal = terminalKeyOf(entry)
    return (
      Option.isSome(terminal) &&
      entries.some(
        (other) =>
          !RecordKeyed.sameKey(other, entry) && Equal.equals(terminalKeyOf(other), terminal)
      )
    )
  }
  const goesWhereOneDecidedByAnswerGoes = (entry: PlanEntry.Type): boolean =>
    Option.exists(existingGoneInto(entry), (existing) =>
      existingGoneIntoByAnswer.some((other) => sameStoredResource(existing, other))
    )
  const takenBack = entries.filter(
    (entry) =>
      SamePersonQuestion.isDecidedByAnswer(entry) ||
      isCombinedWithAnother(entry) ||
      goesWhereOneDecidedByAnswerGoes(entry)
  )
  return Arr.reduce(
    Arr.filterMap(takenBack, RecordReviewed.nextConstituentOf),
    ImportPlan.reset(plan, takenBack.map(RecordKeyed.keyOf)),
    (soFar, combinedInto) => ImportPlan.setEdit(soFar, combinedInto, Option.none())
  )
}

export { takeBackSamePersonAnswer }
