import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ExistingRecord,
  type FileSetRecord,
  ImportPlan,
  PlanEntry,
  RecordChoice,
  RecordKeyed,
  RecordReviewed,
  type SamePersonQuestion,
} from '../domain/index.ts'
import {
  entryIn,
  fromClinic,
  fromLab,
  fromPharmacy,
  labResult,
  patientsWrittenBy,
  pharmacyResult,
  PHONE,
  storedTyra,
  writtenBy,
} from '../testing/combined-records.test-helpers.ts'
import {
  detached,
  exactMatches,
  serverHolding,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import { plannedBatchOf } from '../testing/planned-batch.test-helpers.ts'
import { planAsSuggestedOf, resolutionOf } from '../testing/resolve-plan.test-helpers.ts'
import { answerSamePersonQuestion, combinedRecordOf } from './answer-same-person-question.ts'
import { carryChoicesOver } from './carry-choices-over.ts'
import { countTotals } from './resolve/count-totals.ts'
import * as ImportWrite from './resolve/import-write.ts'
import * as ReviewMachine from './review-machine.ts'

/**
 * Covers the answer to a same-person question: what waits for it, what it
 * writes, that answering again leaves no trace of the answer before, and
 * that nothing else changes who is one person.
 */

const keyOf = RecordKeyed.keyOf

/** One Tyra from three files, and a result of hers from two of them, on an empty server. */
const asked = (): ImportPlan.Type =>
  planAsSuggestedOf([fromLab, fromPharmacy, fromClinic, labResult, pharmacyResult])

/** `plan` answered that the records of `onePerson` are one person, edited to `editOfCombined` when given. */
const answered = (
  plan: ImportPlan.Type,
  onePerson: readonly FileSetRecord.Type[],
  editOfCombined: SamePersonQuestion.Answer['editOfCombined'] = Option.none()
): ImportPlan.Type =>
  Option.getOrThrow(
    answerSamePersonQuestion(plan, keyOf(fromLab), {
      onePerson: onePerson.map(keyOf),
      editOfCombined,
    })
  )

/** What `plan` writes, in an order of its own. */
const writtenInOrder = (plan: ImportPlan.Type): readonly string[] =>
  writtenBy(plan)
    .map((resource) => JSON.stringify(resource))
    .toSorted()

describe('answerSamePersonQuestion', () => {
  it('should be waited for as one decision, and write nothing until then', () => {
    // Arrange
    const plan = asked()

    // Act & Assert
    expect({
      toDecide: ImportPlan.keysToDecide(plan),
      isReady: ImportWrite.of(resolutionOf(plan))._tag,
      toDecideOnceAnswered: ImportPlan.keysToDecide(answered(plan, [])),
    }).toEqual({
      toDecide: [keyOf(fromLab)],
      isReady: 'Blocked',
      toDecideOnceAnswered: [],
    })
  })

  it('should write one Patient of the ticked records, with what each states, every result on them, and the unticked one apart', () => {
    // Act
    const plan = answered(asked(), [fromLab, fromPharmacy])

    // Assert
    const patients = patientsWrittenBy(plan)
    const [tyra] = patients
    expect(patients).toHaveLength(2)
    expect(tyra).toMatchObject({ gender: 'female', telecom: [{ value: PHONE[0]?.value }] })
    expect(tyra?.identifier.map(({ value }) => value)).toEqual(['lab-tyra', 'rx-tyra'])
    expect(
      writtenBy(plan).flatMap((resource) =>
        resource.resourceType === 'Observation' ? [resource.subject?.reference] : []
      )
    ).toEqual([`Patient/${tyra?.id}`, `Patient/${tyra?.id}`])
  })

  it('should write the combined record as the reviewer edited it, and show it as built beside that', () => {
    // Arrange
    const plan = asked()
    const edit = detached(
      tyraWire('lab-tyra', { gender: 'other', maritalStatus: { text: 'Widowed' } })
    )

    // Act
    const edited = answered(plan, [fromLab, fromPharmacy], Option.some(edit))

    // Assert
    const questionInPlan = Option.getOrThrow(
      ImportPlan.samePersonQuestionAbout(edited, keyOf(fromLab))
    )
    const asBuilt = combinedRecordOf(edited, questionInPlan, [keyOf(fromLab), keyOf(fromPharmacy)])
    expect(patientsWrittenBy(edited)[0]).toMatchObject({
      gender: 'other',
      maritalStatus: { text: 'Widowed' },
    })
    expect(Option.getOrThrow(asBuilt).combination.synthesized).toMatchObject({ gender: 'female' })
  })

  it('should leave no trace of any answer before the last, whatever they were', () => {
    const answerArbitrary = fc.record({
      onePerson: fc.subarray([fromLab, fromPharmacy, fromClinic]),
      isEdited: fc.boolean(),
    })
    const edit = Option.some(detached(tyraWire('lab-tyra', { gender: 'other' })))

    fc.assert(
      fc.property(
        fc.array(answerArbitrary, { maxLength: 4 }),
        answerArbitrary,
        (answersBefore, lastAnswer) => {
          const answeredBefore = answersBefore.reduce(
            (plan, { onePerson, isEdited }) =>
              answered(plan, onePerson, isEdited ? edit : Option.none()),
            asked()
          )
          const last = (plan: ImportPlan.Type): ImportPlan.Type =>
            answered(plan, lastAnswer.onePerson, lastAnswer.isEdited ? edit : Option.none())

          expect(writtenInOrder(last(answeredBefore))).toEqual(writtenInOrder(last(asked())))
        }
      ),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('should answer nothing about a record no question asks about, nor one naming a record it does not ask about', () => {
    // Arrange
    const plan = asked()

    // Act & Assert
    expect([
      answerSamePersonQuestion(plan, keyOf(labResult), {
        onePerson: [],
        editOfCombined: Option.none(),
      }),
      answerSamePersonQuestion(plan, keyOf(fromLab), {
        onePerson: [keyOf(fromLab), keyOf(labResult)],
        editOfCombined: Option.none(),
      }),
    ]).toEqual([Option.none(), Option.none()])
  })
})

describe('The edit a reviewer made of a record a question asks about', () => {
  const edit = Option.some(detached(tyraWire('lab-tyra', { gender: 'other' })))
  const withLabEdited = (plan: ImportPlan.Type): ImportPlan.Type =>
    ImportPlan.setEdit(plan, keyOf(fromLab), edit)

  it('should stay while nobody is combined with the record, ticked alone or not at all', () => {
    // Act
    const edits = [[fromLab], [], [fromPharmacy, fromClinic]].map(
      (onePerson) => entryIn(answered(withLabEdited(asked()), onePerson), fromLab).edit
    )
    const answeredAgain = answered(withLabEdited(answered(asked(), [fromLab])), [])

    // Assert
    expect([...edits, entryIn(answeredAgain, fromLab).edit]).toEqual([edit, edit, edit, edit])
  })

  it('should be said to be removed by the answer that combines the record, kept record or not, and never the combined record of an answer before', () => {
    // Arrange
    const editsRemovedByAnswer = (
      plan: ImportPlan.Type,
      onePerson: readonly FileSetRecord.Type[]
    ): readonly unknown[] =>
      ReviewMachine.editsRemovedBy({
        state: ReviewMachine.startReviewing(plannedBatchOf(plan)),
        event: ReviewMachine.Event.SamePersonQuestionAnswered({
          key: keyOf(fromLab),
          answer: { onePerson: onePerson.map(keyOf), editOfCombined: Option.none() },
        }),
      })

    // Act & Assert
    expect({
      kept: editsRemovedByAnswer(withLabEdited(asked()), [fromLab, fromPharmacy]),
      alone: editsRemovedByAnswer(withLabEdited(asked()), [fromLab]),
      ofAnswerBefore: editsRemovedByAnswer(answered(asked(), [fromLab, fromPharmacy]), [
        fromPharmacy,
        fromClinic,
      ]),
    }).toEqual({ kept: [keyOf(fromLab)], alone: [], ofAnswerBefore: [] })
  })
})

describe('A record a same-person question asks about', () => {
  it('should count as the reviewer’s to decide, before and after the answer', () => {
    expect(
      [asked(), answered(asked(), [fromLab, fromPharmacy])].map(
        (plan) => countTotals(resolutionOf(plan)).overall.needsDecision
      )
    ).toEqual([3, 3])
  })

  it('should be changed by its answer alone: no choice, reset or edit of its own changes the plan', () => {
    // Arrange
    const { Event } = ReviewMachine
    const keys = [keyOf(fromLab)]
    const state = ReviewMachine.startReviewing(
      plannedBatchOf(answered(asked(), [fromLab, fromPharmacy]))
    )

    // Act
    const outcomes = [
      Event.ChoiceMade({ keys, choice: RecordChoice.DontAdd() }),
      Event.ChoicesReset({ keys }),
      Event.RecordEditSet({ key: keyOf(fromLab), edit: Option.none() }),
    ].map((event) => ReviewMachine.apply({ state, event })._tag)

    // Assert
    expect(outcomes).toEqual(['Unchanged', 'Unchanged', 'Unchanged'])
  })

  it('should be passed over by a choice made for several records, which the others take', () => {
    // Arrange
    const state = ReviewMachine.startReviewing(plannedBatchOf(answered(asked(), [])))

    // Act
    const outcome = ReviewMachine.apply({
      state,
      event: ReviewMachine.Event.ChoiceMade({
        keys: [keyOf(fromLab), keyOf(labResult)],
        choice: RecordChoice.DontAdd(),
      }),
    })

    // Assert
    if (outcome._tag !== 'Continues') throw new Error('The choice changes the plan')
    const { plan } = outcome.destination.review
    expect([entryIn(plan, fromLab).chosen, entryIn(plan, labResult).chosen]).toEqual([
      Option.some(RecordChoice.SaveAsNewRecord()),
      Option.some(RecordChoice.DontAdd()),
    ])
  })

  it('should be asked about afresh when the files are read again, its answer named as not carried over', () => {
    // Act
    const { plan, keysOfChoicesNotCarriedOver } = carryChoicesOver({
      from: answered(asked(), [fromLab, fromPharmacy]),
      onto: asked(),
    })

    // Assert
    expect(plan.samePersonQuestions.map(({ answer }) => answer)).toEqual([Option.none()])
    expect(ImportPlan.keysToDecide(plan)).toEqual([keyOf(fromLab)])
    expect(keysOfChoicesNotCarriedOver).toEqual([fromLab, fromPharmacy, fromClinic].map(keyOf))
  })
})

describe('A record with no match of its own, in a group the server may hold one of', () => {
  it('should be asked about alone, offered the server record matched to the other', () => {
    // Arrange
    const plan = planAsSuggestedOf(
      [fromLab, fromPharmacy],
      serverHolding([[keyOf(fromLab), exactMatches(storedTyra)]])
    )

    // Act
    const pharmacy = entryIn(plan, fromPharmacy)

    // Assert
    expect({
      questions: plan.samePersonQuestions,
      toDecide: ImportPlan.keysToDecide(plan),
      isAskedAlone: RecordReviewed.isAskedOfReviewer(pharmacy),
      offered: PlanEntry.existingRecordsToMergeInto(pharmacy),
    }).toEqual({
      questions: [],
      toDecide: [keyOf(fromPharmacy)],
      isAskedAlone: true,
      offered: [{ resource: storedTyra, knownBy: ExistingRecord.MatchedThroughAnother() }],
    })
  })

  it('should not carry Save as new over, chosen before the server record was offered', () => {
    // Arrange
    const from = ImportPlan.choose(
      planAsSuggestedOf([fromPharmacy]),
      [keyOf(fromPharmacy)],
      RecordChoice.SaveAsNewRecord()
    )
    const onto = planAsSuggestedOf(
      [fromLab, fromPharmacy],
      serverHolding([[keyOf(fromLab), exactMatches(storedTyra)]])
    )

    // Act
    const { plan, keysOfChoicesNotCarriedOver } = carryChoicesOver({ from, onto })

    // Assert
    expect([ImportPlan.keysToDecide(plan), keysOfChoicesNotCarriedOver]).toEqual([
      [keyOf(fromPharmacy)],
      [keyOf(fromPharmacy)],
    ])
  })
})
