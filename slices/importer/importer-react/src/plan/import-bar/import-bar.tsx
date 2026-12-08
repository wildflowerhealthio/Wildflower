import { prefersReducedMotion } from '@wildflowerhealthio/react-kitchen-sink'
import { LinkButton, Notice } from '@wildflowerhealthio/react-tundraish'
import { Match, Option } from 'effect'
import { type JSX, useId } from 'react'

import type { ImportPlan, RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { type SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { type Review } from '@wildflowerhealthio/importer-core/review'
import { type WriteFailure } from '@wildflowerhealthio/importer-core/writing'

import { useImportActions } from '../import-actions-context.ts'
import { manualInspectionRecordCardDomIdOf } from '../manual-inspection-record-card-ids.ts'
import { GO_TO_RECORD_LABEL, TRY_AGAIN_LABEL } from '../wording/plan-text.ts'
import * as ImportBarContent from './import-bar-content.ts'
import styles from './import-bar.module.css'

/** What {@link ImportBar} shows and does. */
interface ImportBarProps {
  readonly review: Review
  /** Why the last write did not end in an import, when one was sent. */
  readonly writeFailure: Option.Option<WriteFailure.Type>
  /** Whether the write is in flight. */
  readonly importInFlight: boolean
  /**
   * Whether the plan shown was read under the reviewer's settings: while it
   * is read again Import waits, and settings not applied are said above it.
   */
  readonly settingsStatus: SettingsStatus
  /** How many of the reviewer's choices the last read again could not keep, said above it. */
  readonly choicesNotKept: number
}

/**
 * "Go to record": scrolls the card of the record under `recordKey` into
 * view, smoothly unless the reader asked for reduced motion, and focuses its
 * first radio without a second scroll.
 */
const GoToRecordButton = ({
  plan,
  recordKey,
}: {
  readonly plan: ImportPlan.Type
  readonly recordKey: RecordKey.Type
}): JSX.Element => {
  const handleClick = (): void => {
    const card = Option.flatMapNullable(
      manualInspectionRecordCardDomIdOf(plan, recordKey),
      (domId) => document.getElementById(domId)
    )
    if (Option.isNone(card)) return
    card.value.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    })
    card.value
      .querySelector<HTMLInputElement>('input[type="radio"]')
      ?.focus({ preventScroll: true })
  }
  return (
    <LinkButton className={styles['import-bar__go-to-record']} onClick={handleClick}>
      {GO_TO_RECORD_LABEL}
    </LinkButton>
  )
}

/** Why the last write did not end in an import, above the bar, with each distinct refusal. */
const WriteFailureNotice = ({
  message,
  refusals,
}: ImportBarContent.WriteFailureNotice): JSX.Element => (
  <Notice
    tone="danger"
    details={refusals.pipe(
      Option.map((messages) => (
        <ul key="refusals" className={styles['import-bar__issues']}>
          {messages.map((refusal) => (
            <li key={refusal}>{refusal}</li>
          ))}
        </ul>
      )),
      Option.getOrUndefined
    )}
  >
    {message}
  </Notice>
)

/** The Import button, described by the bar's sentence: it asks to import (`useImportActions`). */
const ImportButton = ({
  label,
  disabled,
  sentenceId,
}: {
  readonly label: string
  readonly disabled: boolean
  readonly sentenceId: string
}): JSX.Element => {
  const { askToImport } = useImportActions()
  return (
    <button
      type="button"
      className={`button-2 filled ${styles['import-bar__button']}`}
      disabled={disabled}
      aria-describedby={sentenceId}
      onClick={askToImport}
    >
      {label}
    </button>
  )
}

/**
 * The bar that writes the plan, stuck to the top of the page as it scrolls:
 * a sentence saying what the write does and the Import button, or, while a
 * record has no choice, a warning line naming it, a way to go to its card
 * and the button disabled, or,
 * when nothing would be written, only the sentence saying so. While the
 * files are read again under changed settings the sentence says so and the
 * button is disabled. Above it, full width: why the last write did not end
 * in an import; settings that were not applied, by format, with why the
 * last read again failed when it did, in a danger `Notice` whose Try again
 * reads those formats again; and, as a plain line,
 * how many choices the last read again could not keep.
 *
 * @remarks
 * What each part says is read in one place (`ImportBarContent.of`).
 *
 * Below 768px the bar's own box goes (`display: contents`), so the sentence
 * scrolls with the page above it and only the action's box sticks; the
 * warning line sits inside the action, so it stays with the button it
 * disables.
 */
const ImportBar = ({
  review,
  writeFailure,
  importInFlight,
  settingsStatus,
  choicesNotKept,
}: ImportBarProps): JSX.Element => {
  const { askToReadAgain } = useImportActions()
  const sentenceId = useId()
  const content = ImportBarContent.of({
    review,
    writeFailure,
    importInFlight,
    settingsStatus,
    choicesNotKept,
  })
  const bar = Match.value(content.bar).pipe(
    Match.tag('Blocked', ({ undecidedLine, recordKey, importLabel }) => (
      <div className={`${styles['import-bar__action']} ${styles['import-bar__action--blocked']}`}>
        {undecidedLine.pipe(
          Option.map((line) => (
            <p
              key="undecided"
              id={sentenceId}
              role="status"
              className={`${styles['import-bar__sentence']} ${styles['import-bar__sentence--blocked']}`}
            >
              {line}
            </p>
          )),
          Option.getOrNull
        )}
        <GoToRecordButton plan={review.plan} recordKey={recordKey} />
        <ImportButton label={importLabel} disabled sentenceId={sentenceId} />
      </div>
    )),
    Match.tag('NothingToImport', ({ sentence }) => (
      <p role="status" className={styles['import-bar__sentence']}>
        {sentence}
      </p>
    )),
    Match.tag('Ready', ({ sentence, importLabel, isImportDisabled }) => (
      <>
        <p id={sentenceId} role="status" className={styles['import-bar__sentence']}>
          {sentence}
        </p>
        <div className={styles['import-bar__action']}>
          <ImportButton label={importLabel} disabled={isImportDisabled} sentenceId={sentenceId} />
        </div>
      </>
    )),
    Match.exhaustive
  )
  return (
    <>
      {content.writeFailure.pipe(
        Option.map((notice) => <WriteFailureNotice key="failure" {...notice} />),
        Option.getOrNull
      )}
      {content.settingsNotApplied.pipe(
        Option.map((message) => (
          <Notice
            key="settings-not-applied"
            tone="danger"
            action={{ label: TRY_AGAIN_LABEL, onClick: askToReadAgain }}
          >
            {message}
          </Notice>
        )),
        Option.getOrNull
      )}
      {content.choicesNotKept.pipe(
        Option.map((line) => (
          <p key="not-kept" className={styles['import-bar__not-kept']}>
            {line}
          </p>
        )),
        Option.getOrNull
      )}
      <div className={styles['import-bar']}>{bar}</div>
    </>
  )
}

export { ImportBar }
export type { ImportBarProps }
