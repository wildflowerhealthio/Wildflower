import {
  ImportPlan,
  type PlanEntry,
  RecordKeyed,
  type SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ConfirmDialog, Notice, widestLabel } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, Option } from 'effect'
import { type JSX, useId, useRef } from 'react'

import { GO_BACK_LABEL } from '../../wording/plan-text.ts'
import {
  answeredText,
  answerLabel,
  REBUILD_LABEL,
  REBUILD_LOSS_LINE,
  REBUILD_QUESTION,
  SAME_PERSON_QUESTION,
  TYPED_JSON_LOST_LINE,
  untickedText,
} from '../../wording/same-person-question-text.ts'
import { useWriteInFlight } from '../../write-in-flight-context.ts'
import { CombinedRecordSection } from './combined-record-section.tsx'
import { differentPeopleWarningsOf } from './different-people-warnings.ts'
import { RecordsToTick } from './records-to-tick.tsx'
import { useSamePersonAnswer } from './use-same-person-answer.ts'
import styles from './same-person-question-card.module.css'

/** What {@link SamePersonQuestionCard} asks. */
interface SamePersonQuestionCardProps {
  readonly review: Pick<Review, 'readAt' | 'fileSets' | 'plan'>
  /** One of the plan's questions, beside its answer. */
  readonly questionInPlan: SamePersonQuestion.QuestionInPlan
  /** The card's DOM id, which the write bar and the records' rows go to. */
  readonly domId: string
}

/**
 * "Are these the same person?": the one card of imported records that may be
 * one person. A checkbox per record (`RecordsToTick`); a warning when those
 * ticked say they are different people; with two or more ticked, the record
 * they make (`CombinedRecordSection`); what becomes of the rest; then one
 * button that confirms them, its label following the ticks.
 *
 * The plan holds the answer from the start, as presumed, and every tick and
 * edit changes it there (`useSamePersonAnswer`), so the records' rows follow.
 * The write waits for the button, which confirms it; a line then says so in
 * its place. A tick that rebuilds a combined record the reviewer edited asks
 * first. Its edge is the warning colour until it is confirmed.
 *
 * @remarks
 * The button goes as it confirms, so focus moves to the card's title. Every
 * control is disabled while the write is in flight.
 */
const SamePersonQuestionCard = ({
  review,
  questionInPlan,
  domId,
}: SamePersonQuestionCardProps): JSX.Element => {
  const { plan, readAt } = review
  const { question, answer, isConfirmed } = questionInPlan
  const writeInFlight = useWriteInFlight()
  const titleDomId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const {
    combinedRecord,
    handleToggle,
    isAskingToRebuild,
    handleRebuild,
    handleGoBack,
    isTypedJsonLost,
    handleDraftChange,
    handleDraftDone,
    handleConfirm,
  } = useSamePersonAnswer(plan, questionInPlan)
  const entries = Arr.filterMap(question.recordKeys, (key) => ImportPlan.get(plan, key))
  const ticked = entries.filter((entry: PlanEntry.Type) =>
    answer.onePerson.some((key) => RecordKeyed.sameKey(entry, key))
  )
  const unticked = entries.length - ticked.length
  return (
    <section
      id={domId}
      aria-labelledby={titleDomId}
      className={cn(
        styles['same-person-question-card'],
        !isConfirmed && styles['same-person-question-card--open']
      )}
    >
      <h3
        ref={titleRef}
        id={titleDomId}
        tabIndex={-1}
        className={styles['same-person-question-card__title']}
      >
        {SAME_PERSON_QUESTION}
      </h3>
      <fieldset
        disabled={writeInFlight}
        aria-labelledby={titleDomId}
        className={styles['same-person-question-card__controls']}
      >
        <RecordsToTick
          review={review}
          question={question}
          entries={entries}
          onePerson={answer.onePerson}
          labelledBy={titleDomId}
          onToggle={handleToggle}
        />
        {differentPeopleWarningsOf(readAt, ticked).map((warning) => (
          <Notice key={warning} tone="warning">
            {warning}
          </Notice>
        ))}
        {isTypedJsonLost ? <Notice tone="warning">{TYPED_JSON_LOST_LINE}</Notice> : null}
        {combinedRecord.pipe(
          Option.map((draft) => (
            <CombinedRecordSection
              key="combined-record"
              review={review}
              draft={draft}
              ticked={ticked}
              entries={entries}
              isConfirmed={isConfirmed}
              onDraftChange={handleDraftChange}
              onDraftDone={handleDraftDone}
            />
          )),
          Option.getOrNull
        )}
        {Option.isSome(combinedRecord) && unticked > 0 ? (
          <p className={styles['same-person-question-card__line']}>{untickedText(unticked)}</p>
        ) : null}
        <p aria-live="polite" className={styles['same-person-question-card__answered']}>
          {isConfirmed ? (
            <>
              <span aria-hidden="true">✓ </span>
              {answeredText(ticked.length)}
            </>
          ) : null}
        </p>
        {isConfirmed ? null : (
          <div className={styles['same-person-question-card__buttons']}>
            <button
              type="button"
              className="button-3 filled"
              disabled={Option.exists(combinedRecord, ({ refusal }) => Option.isSome(refusal))}
              onClick={() => {
                titleRef.current?.focus()
                handleConfirm()
              }}
              {...widestLabel({
                labels: [0, entries.length].map((count) =>
                  answerLabel({ ticked: count, asked: entries.length })
                ),
              })}
            >
              {answerLabel({ ticked: ticked.length, asked: entries.length })}
            </button>
          </div>
        )}
      </fieldset>
      <ConfirmDialog
        open={isAskingToRebuild}
        title={REBUILD_QUESTION}
        confirmLabel={REBUILD_LABEL}
        cancelLabel={GO_BACK_LABEL}
        destructive
        pending={false}
        onConfirm={handleRebuild}
        onCancel={handleGoBack}
      >
        {REBUILD_LOSS_LINE}
      </ConfirmDialog>
    </section>
  )
}

export { SamePersonQuestionCard }
export type { SamePersonQuestionCardProps }
