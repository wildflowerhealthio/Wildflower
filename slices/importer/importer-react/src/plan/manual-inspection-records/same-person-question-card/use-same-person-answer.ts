/**
 * The answer a same-person question's card changes: the plan holds who is
 * ticked and the record they make, and the card the JSON as it is typed.
 *
 * @packageDocumentation
 */
import {
  type ImportPlan,
  type RecordKey,
  RecordKeyed,
  SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import { combinedRecordOf } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'
import { useState } from 'react'

import { useImportActions } from '../../import-actions-context.ts'
import { isSameResource } from '../../record-sheet/resource-editor/resource-editor-helpers.ts'
import * as CombinedRecordDraft from './combined-record-draft.ts'

/** Whether two edits of a combined record are one, or both none. */
const isSameEdit = Option.getEquivalence(isSameResource)

/** The draft of the record `onePerson` make, held for as long as they are who the plan's answer to `question` says. */
interface DraftForTicks {
  readonly question: SamePersonQuestion.Type
  readonly onePerson: readonly RecordKey.Type[]
  /** `None` while fewer than two are ticked. */
  readonly combinedRecord: Option.Option<CombinedRecordDraft.Type>
  /** Whether a read again asked about these records afresh while the JSON held something the plan did not, which is lost. */
  readonly isTypedJsonLost: boolean
}

/** The draft of the combined record of the answer `questionInPlan` holds in `plan`. */
const draftForTicksOf = ({
  plan,
  questionInPlan,
  isTypedJsonLost,
}: {
  readonly plan: ImportPlan.Type
  readonly questionInPlan: SamePersonQuestion.QuestionInPlan
  readonly isTypedJsonLost: boolean
}): DraftForTicks => {
  const { question, answer } = questionInPlan
  return {
    question,
    onePerson: answer.onePerson,
    combinedRecord: Option.map(combinedRecordOf(plan, questionInPlan, answer.onePerson), (built) =>
      CombinedRecordDraft.make(built, answer.editOfCombined)
    ),
    isTypedJsonLost,
  }
}

/** What {@link useSamePersonAnswer} gives the card. */
interface SamePersonAnswerModel {
  /** The record the ticked ones make, its JSON as typed; `None` while fewer than two are ticked. */
  readonly combinedRecord: Option.Option<CombinedRecordDraft.Type>
  /** Tick or untick the record under `key`: at once, or once the reviewer agrees to rebuild an edited combined record. */
  readonly handleToggle: (key: RecordKey.Type) => void
  /** Whether a tick waits on the reviewer agreeing to lose their edits of the combined record. */
  readonly isAskingToRebuild: boolean
  readonly handleRebuild: () => void
  readonly handleGoBack: () => void
  /** The JSON was typed in: the draft is `draft`, and the plan is as it was. */
  readonly handleDraftChange: (draft: CombinedRecordDraft.Type) => void
  /** The reviewer is done typing for now: the draft is `draft`, and the plan's answer is edited to the last text of it that read. */
  readonly handleDraftDone: (draft: CombinedRecordDraft.Type) => void
  /** Whether a read again lost what was typed in the JSON and not yet in the plan, until the ticks or the JSON change. */
  readonly isTypedJsonLost: boolean
  /** Confirm the answer, which the write waits for. */
  readonly handleConfirm: () => void
}

/**
 * What the card of `questionInPlan` changes of its answer in `plan`.
 *
 * @remarks
 * Every tick answers the question at once, confirmed or not
 * (`answerSamePersonQuestion`), and so does an edit as the reviewer leaves
 * the JSON, not at each key: an answer resolves the whole plan again, which
 * takes about a second of a large import. Until then the edit is here alone.
 * Whatever would use it, a tick, the button or Import, takes focus from the
 * JSON first. Text that does not read stays here, and the plan has the last
 * that did. A tick that would remove an edit made in a
 * record's own sheet asks first (`ImportActionsProvider`), and is not made
 * when cancelled.
 *
 * The combined record is built when the plan's ticks are others, never as
 * the reviewer types: an edit answers with the ticks the plan holds, the
 * same array, so the draft stays.
 */
const useSamePersonAnswer = (
  plan: ImportPlan.Type,
  questionInPlan: SamePersonQuestion.QuestionInPlan
): SamePersonAnswerModel => {
  const { question, answer } = questionInPlan
  const { answerSamePersonQuestion, confirmSamePersonAnswer } = useImportActions()
  const [draft, setDraft] = useState(() =>
    draftForTicksOf({ plan, questionInPlan, isTypedJsonLost: false })
  )
  const [ticksAwaitingRebuild, setTicksAwaitingRebuild] = useState<
    Option.Option<readonly RecordKey.Type[]>
  >(Option.none())
  const [hasUnsavedText, setHasUnsavedText] = useState(false)
  if (draft.question !== question || draft.onePerson !== answer.onePerson) {
    // A read again can put a question about other records in this card's place: nothing typed for those was lost.
    const isAskedAboutSameRecordsAfresh =
      draft.question !== question &&
      question.recordKeys.some((key) => SamePersonQuestion.asksAbout(draft.question, key))
    setDraft(
      draftForTicksOf({
        plan,
        questionInPlan,
        isTypedJsonLost: isAskedAboutSameRecordsAfresh && hasUnsavedText,
      })
    )
    setHasUnsavedText(false)
    setTicksAwaitingRebuild(Option.none())
  }
  const { combinedRecord } = draft

  const changeDraft = (changed: CombinedRecordDraft.Type): void => {
    setDraft({ ...draft, combinedRecord: Option.some(changed), isTypedJsonLost: false })
  }
  const answerWith = (changed: SamePersonQuestion.Answer): void => {
    const firstKey = Arr.head(question.recordKeys)
    if (Option.isSome(firstKey)) void answerSamePersonQuestion(firstKey.value, changed)
  }
  const tickOnly = (onePerson: readonly RecordKey.Type[]): void => {
    answerWith({ onePerson, editOfCombined: Option.none() })
  }

  return {
    combinedRecord,
    handleToggle: (toggled) => {
      const onePerson = question.recordKeys.filter(
        (key) =>
          answer.onePerson.some((ticked) => RecordKeyed.sameKey(ticked, key)) !==
          RecordKeyed.sameKey(key, toggled)
      )
      if (Option.exists(combinedRecord, CombinedRecordDraft.isEdited)) {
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
    isTypedJsonLost: draft.isTypedJsonLost,
    handleDraftChange: (changed) => {
      changeDraft(changed)
      setHasUnsavedText(true)
    },
    handleDraftDone: (done) => {
      changeDraft(done)
      setHasUnsavedText(Option.isSome(done.refusal))
      const editOfCombined = CombinedRecordDraft.editOfCombinedOf(done)
      if (!isSameEdit(editOfCombined, answer.editOfCombined)) {
        answerWith({ onePerson: answer.onePerson, editOfCombined })
      }
    },
    handleConfirm: () => {
      const firstKey = Arr.head(question.recordKeys)
      if (Option.isSome(firstKey)) confirmSamePersonAnswer(firstKey.value)
    },
  }
}

export { useSamePersonAnswer }
