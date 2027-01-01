/**
 * The answer a same-person question's card holds: who is ticked, the record
 * they make and its edit, and when each change is sent to the plan.
 *
 * @packageDocumentation
 */
import {
  type ImportPlan,
  type RecordKey,
  RecordKeyed,
  type SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import { combinedRecordOf } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { useState } from 'react'

import { useImportActions } from '../../import-actions-context.ts'
import { isSameResource } from '../../record-sheet/resource-editor/resource-editor-helpers.ts'
import * as CombinedRecordDraft from './combined-record-draft.ts'

/** Who is ticked, in the question's order, and the draft of the record they make; `None` while fewer than two are. */
interface AnswerDraft {
  readonly question: SamePersonQuestion.Type
  readonly onePerson: readonly RecordKey.Type[]
  readonly combinedRecord: Option.Option<CombinedRecordDraft.Type>
}

/** The draft of `onePerson` ticked, their record as built from `plan`, or at `editOfCombined`. */
const answerDraftOf = (
  plan: ImportPlan.Type,
  questionInPlan: SamePersonQuestion.QuestionInPlan,
  { onePerson, editOfCombined }: SamePersonQuestion.Answer
): AnswerDraft => ({
  question: questionInPlan.question,
  onePerson,
  combinedRecord: Option.map(combinedRecordOf(plan, questionInPlan, onePerson), (built) =>
    CombinedRecordDraft.make(built, editOfCombined)
  ),
})

/** The draft the card opens with: the answer, when there is one, else those presumed one person. */
const firstDraftOf = (
  plan: ImportPlan.Type,
  questionInPlan: SamePersonQuestion.QuestionInPlan
): AnswerDraft =>
  answerDraftOf(
    plan,
    questionInPlan,
    Option.getOrElse(questionInPlan.answer, () => ({
      onePerson: questionInPlan.question.presumedOnePerson,
      editOfCombined: Option.none(),
    }))
  )

/** What {@link useSamePersonAnswer} gives the card. */
interface SamePersonAnswerDraft {
  readonly onePerson: readonly RecordKey.Type[]
  readonly combinedRecord: Option.Option<CombinedRecordDraft.Type>
  /** Tick or untick the record under `key`: at once, or once the reviewer agrees to rebuild an edited combined record. */
  readonly handleToggle: (key: RecordKey.Type) => void
  /** Whether a tick waits on the reviewer agreeing to lose their edits of the combined record. */
  readonly isAskingToRebuild: boolean
  readonly handleRebuild: () => void
  readonly handleGoBack: () => void
  /** The combined record's draft changed to `draft`. */
  readonly handleDraftChange: (draft: CombinedRecordDraft.Type) => void
  /** Answer with what is ticked; `onAnswered` once the plan holds it, not when the reviewer cancels. */
  readonly handleAnswer: (onAnswered: () => void) => void
}

/**
 * The answer the card of `questionInPlan` holds.
 *
 * @remarks
 * Until the question is answered, ticks and edits stay here. From then on
 * each is sent as it is made: a tick answers again, and so does each text
 * that reads as another record; one that does not read leaves the plan's
 * last answer. An answer that would remove an edit made in a record's own
 * sheet asks first (`ImportActionsProvider`), and a tick it cancels is not
 * made.
 *
 * The combined record is built when the ticks change, never as the reviewer
 * types. A read again asks every question afresh, as another question, and
 * the draft starts over with it.
 */
const useSamePersonAnswer = (
  plan: ImportPlan.Type,
  questionInPlan: SamePersonQuestion.QuestionInPlan
): SamePersonAnswerDraft => {
  const { question, answer } = questionInPlan
  const { answerSamePersonQuestion } = useImportActions()
  const [draft, setDraft] = useState(() => firstDraftOf(plan, questionInPlan))
  const [ticksAwaitingRebuild, setTicksAwaitingRebuild] = useState<
    Option.Option<readonly RecordKey.Type[]>
  >(Option.none())
  if (draft.question !== question) {
    setDraft(firstDraftOf(plan, questionInPlan))
    setTicksAwaitingRebuild(Option.none())
  }
  const isAnswered = Option.isSome(answer)

  const sendAnswer = ({ onePerson, combinedRecord }: AnswerDraft): Promise<boolean> => {
    const [firstKey] = question.recordKeys
    if (firstKey === undefined) return Promise.resolve(false)
    return answerSamePersonQuestion(firstKey, {
      onePerson,
      editOfCombined: Option.flatMap(combinedRecord, CombinedRecordDraft.editOfCombinedOf),
    }).then((outcome) => outcome === 'Changed')
  }
  const tickOnly = (onePerson: readonly RecordKey.Type[]): void => {
    const next = answerDraftOf(plan, questionInPlan, { onePerson, editOfCombined: Option.none() })
    if (!isAnswered) setDraft(next)
    else {
      void sendAnswer(next).then((isChanged) => {
        if (isChanged) setDraft(next)
      })
    }
  }

  return {
    onePerson: draft.onePerson,
    combinedRecord: draft.combinedRecord,
    handleToggle: (toggled) => {
      const isTicked = (key: RecordKey.Type): boolean =>
        draft.onePerson.some((ticked) => RecordKeyed.sameKey(ticked, key))
      const onePerson = question.recordKeys.filter(
        (key) => isTicked(key) !== RecordKeyed.sameKey(key, toggled)
      )
      if (Option.exists(draft.combinedRecord, CombinedRecordDraft.isEdited)) {
        setTicksAwaitingRebuild(Option.some(onePerson))
      } else tickOnly(onePerson)
    },
    isAskingToRebuild: Option.isSome(ticksAwaitingRebuild),
    handleRebuild: () => {
      setTicksAwaitingRebuild(Option.none())
      if (Option.isSome(ticksAwaitingRebuild)) tickOnly(ticksAwaitingRebuild.value)
    },
    handleGoBack: () => {
      setTicksAwaitingRebuild(Option.none())
    },
    handleDraftChange: (combinedRecord) => {
      const next = { ...draft, combinedRecord: Option.some(combinedRecord) }
      setDraft(next)
      const isAnotherRecord = !Option.exists(draft.combinedRecord, ({ lastRead }) =>
        isSameResource(lastRead.record, combinedRecord.lastRead.record)
      )
      if (isAnswered && isAnotherRecord) void sendAnswer(next)
    },
    handleAnswer: (onAnswered) => {
      void sendAnswer(draft).then((isChanged) => {
        if (isChanged) onAnswered()
      })
    },
  }
}

export { useSamePersonAnswer }
