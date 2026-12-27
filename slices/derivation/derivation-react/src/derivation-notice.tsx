import { Derivation, DerivationPlan, Generation } from '@wildflowerhealthio/derivation-core'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { formatCount, sentenceJoin } from '@wildflowerhealthio/kitchen-sink'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'

import { GenerateOutcome } from './generate-plan.ts'
import type { EveryPageRead } from './read-derivation.ts'
import { GENERATE_SAVING_LINE, RECORD_READING_AGAIN_LINE, saysReadingAgain } from './stale-lines.ts'
import {
  DerivationPlanReading,
  GenerateOffer,
  GenerateProgress,
  useDerivationPlan,
} from './use-derivation-plan.ts'
import styles from './derivation-notice.module.css'

/** How many values `counts` counts in all. */
const totalOf = (counts: Generation.Counts): number => counts.new + counts.updated + counts.orphaned

/** Each count of `counts` that is not zero, in result words: "12 new, 1 updated, and 2 withdrawn". */
const countsListOf = (counts: Generation.Counts): string =>
  sentenceJoin([
    ...(counts.new === 0 ? [] : [`${String(counts.new)} new`]),
    ...(counts.updated === 0 ? [] : [`${String(counts.updated)} updated`]),
    ...(counts.orphaned === 0 ? [] : [`${String(counts.orphaned)} withdrawn`]),
  ])

/**
 * What a reading says of `count` entries among the values on the server that
 * could not be read at all, and that one of `values` may be among them:
 * "1 entry there could not be read at all; if it is one of them, saving
 * replaces it."
 */
const unreadEntriesClauseOf = (count: number, values: string): string =>
  count === 1
    ? `1 entry there could not be read at all; if it is ${values}, saving replaces it.`
    : `${String(count)} entries there could not be read at all; if any is ${values}, saving replaces it.`

/**
 * The plan's new and updated values, as one line; none when it has neither
 * and every entry among the values on the server was read. Its withdrawn
 * values are on the server already, so they have a sentence of their own
 * ({@link withdrawnSentenceOf}). While `unreadStoredCount` entries there
 * could not be read at all, a new value is only not found on the server,
 * since one of them may be it: the line says so once.
 */
const newAndUpdatedSentenceOf = (
  { new: newCount, updated }: Generation.Counts,
  unreadStoredCount: number
): Option.Option<string> => {
  if (unreadStoredCount === 0) {
    return Option.liftPredicate(newCount + updated, (count) => count > 0).pipe(
      Option.map(
        (count) =>
          `${countsListOf({ new: newCount, updated, orphaned: 0 })} ${count === 1 ? 'value is' : 'values are'} not yet saved to the server.`
      )
    )
  }
  const notFound =
    newCount === 0
      ? []
      : [
          `${formatCount(newCount, 'new value')} ${newCount === 1 ? 'was' : 'were'} not found on the server.`,
        ]
  const notSaved =
    updated === 0
      ? []
      : [
          `${formatCount(updated, 'updated value')} ${updated === 1 ? 'is' : 'are'} not yet saved to the server.`,
        ]
  const unread =
    newCount === 0
      ? `${formatCount(unreadStoredCount, 'entry', 'entries')} among the values on the server could not be read at all; if ${unreadStoredCount === 1 ? 'it is' : 'any is'} one of the values worked out here, saving replaces it.`
      : unreadEntriesClauseOf(unreadStoredCount, newCount === 1 ? 'that value' : 'one of them')
  return Option.some(
    (newCount === 0 ? [...notSaved, unread] : [...notFound, unread, ...notSaved]).join(' ')
  )
}

/** The plan's withdrawn values, and what saving does to them, said for a person. */
const withdrawnSentenceOf = (
  orphanedCount: number,
  sourceNoun: Derivation.Type<FhirResourceWithId>['sourceNoun']
): string =>
  orphanedCount === 1
    ? `1 value on the server is no longer supported by the ${sourceNoun.plural}. Saving keeps it, marked as entered in error.`
    : `${String(orphanedCount)} values on the server are no longer supported by the ${sourceNoun.plural}. Saving keeps them, marked as entered in error.`

/**
 * What Generate did, as one sentence, claiming no more than is known: a
 * part that failed may still have landed, so it is "not confirmed".
 */
const outcomeSentenceOf = GenerateOutcome.$match({
  Written: ({ written }) => `Saved to the server: ${countsListOf(written)}.`,
  Stopped: ({ written }) =>
    totalOf(written) === 0
      ? 'Saving stopped: nothing could be confirmed as saved to the server.'
      : `Saving stopped part-way: ${formatCount(totalOf(written), 'value')} ${totalOf(written) === 1 ? 'was' : 'were'} saved to the server, and the rest could not be confirmed.`,
})

/** The sentence a crashed Generate gets: what it wrote is not known. */
const CRASHED_SENTENCE = 'Saving stopped with an error, so what was saved could not be confirmed.'

/** Whether Generate ended without confirming every write: stopped part-way, or crashed. */
const isUnconfirmed = GenerateProgress.$match({
  NotPressed: () => false,
  Saving: () => false,
  Answered: ({ outcome }) => GenerateOutcome.$is('Stopped')(outcome),
  Crashed: () => true,
})

/** How many of `patientId`'s sources the rule left out: another patient's are not this person's. */
const leftOutSourceCountOf = ({ leftOut }: EveryPageRead<unknown>, patientId: string): number =>
  leftOut.filter(({ resource }) => Derivation.isAboutPatient(patientId)(resource)).length

interface GenerateProgressLinesProps {
  readonly generateProgress: GenerateProgress
  readonly lineClassName: string
}

/** What the last Generate did, and its error: the same on every card it shows on. */
const GenerateProgressLines = ({
  generateProgress,
  lineClassName,
}: GenerateProgressLinesProps): JSX.Element | null =>
  GenerateProgress.$match(generateProgress, {
    NotPressed: () => null,
    Saving: () => (
      <p className={lineClassName} role="status">
        {GENERATE_SAVING_LINE}
      </p>
    ),
    Answered: ({ outcome }) => (
      <>
        <p className={lineClassName} role="status">
          {outcomeSentenceOf(outcome)}
        </p>
        <ErrorBanner error={GenerateOutcome.$is('Stopped')(outcome) ? outcome.problem : null} />
      </>
    ),
    Crashed: ({ problem }) => (
      <>
        <p className={lineClassName} role="status">
          {CRASHED_SENTENCE}
        </p>
        <ErrorBanner error={problem} />
      </>
    ),
  })

interface DerivationNoticeProps<Source extends FhirResourceWithId> {
  readonly derivation: Derivation.Type<Source>
  readonly patientId: string
  /**
   * The host shows the rule's title right above the notice, so the notice
   * leaves its own out; it keeps the title as its name. False when omitted.
   */
  readonly titleShownAbove?: boolean
}

/** {@link DerivationNotice} for one rule at one version and one patient: its state is theirs alone. */
const DerivationNoticeForPatient = <Source extends FhirResourceWithId>({
  derivation,
  patientId,
  titleShownAbove = false,
}: DerivationNoticeProps<Source>): JSX.Element | null => {
  const reading = useDerivationPlan(derivation, patientId)

  if (DerivationPlanReading.$is('Reading')(reading)) return null
  const lineClassName = cn('text-body-3', styles['derivation-notice__line'])
  const title = titleShownAbove ? null : (
    <h2 className={cn('text-heading-1', styles['derivation-notice__title'])}>{derivation.title}</h2>
  )
  const { generateProgress } = reading
  const progressLines = (
    <GenerateProgressLines generateProgress={generateProgress} lineClassName={lineClassName} />
  )

  if (DerivationPlanReading.$is('Unreadable')(reading)) {
    return (
      <section className={styles['derivation-notice']} aria-label={derivation.title}>
        {title}
        {progressLines}
        <p className={lineClassName}>
          {GenerateProgress.$is('NotPressed')(generateProgress)
            ? 'The record could not be read, so nothing is worked out from it.'
            : 'The record could not be read again after Generate, so what is left to save is not known.'}
        </p>
        <ErrorBanner error={reading.problem} />
        <button
          type="button"
          className={cn('button-2 outline', styles['derivation-notice__action'])}
          onClick={reading.readAgain}
        >
          Read again
        </button>
      </section>
    )
  }

  const { plan, sources, stored, generateOffer } = reading
  const planIsCurrent = DerivationPlan.isCurrent(plan)
  if (planIsCurrent && GenerateProgress.$is('NotPressed')(generateProgress)) return null

  const leftOutSourceCount = leftOutSourceCountOf(sources, patientId)
  const { undecodedEntryCount: undecodedStoredEntryCount } = stored
  const planWithdraws = plan.orphaned.length > 0
  const { sourceNoun } = derivation

  return (
    <section className={styles['derivation-notice']} aria-label={derivation.title}>
      {title}
      {progressLines}
      {planIsCurrent && isUnconfirmed(generateProgress) && (
        <p className={lineClassName}>Every value is now saved to the server.</p>
      )}
      {newAndUpdatedSentenceOf(Generation.countsOf(plan), undecodedStoredEntryCount).pipe(
        Option.map((sentence) => (
          <p key="new-and-updated" className={lineClassName}>
            {sentence}
          </p>
        )),
        Option.getOrNull
      )}
      {planWithdraws && (
        <p className={lineClassName}>{withdrawnSentenceOf(plan.orphaned.length, sourceNoun)}</p>
      )}
      {leftOutSourceCount > 0 && (
        <p className={lineClassName}>
          {formatCount(leftOutSourceCount, sourceNoun.singular, sourceNoun.plural)} could not be
          read and {leftOutSourceCount === 1 ? 'is' : 'are'} left out, so values that would include{' '}
          {leftOutSourceCount === 1 ? 'it' : 'them'} may come out short
          {planWithdraws ? ' or be withdrawn' : ''}.
        </p>
      )}
      {GenerateOffer.$is('SourcesNotWhole')(generateOffer) && (
        <p className={lineClassName}>
          {formatCount(generateOffer.undecodedSourceEntryCount, 'entry', 'entries')} found with the{' '}
          {sourceNoun.plural} could not be read at all, so nothing can be saved yet: saving without{' '}
          {generateOffer.undecodedSourceEntryCount === 1 ? 'it' : 'them'} could shorten or withdraw
          values.
        </p>
      )}
      {saysReadingAgain(reading) && (
        <p className={lineClassName} role="status">
          {RECORD_READING_AGAIN_LINE}
        </p>
      )}
      {GenerateOffer.$is('SourcesNotWhole')(generateOffer) && (
        <button
          type="button"
          className={cn('button-2 outline', styles['derivation-notice__action'])}
          onClick={reading.readAgain}
        >
          Read again
        </button>
      )}
      {!planIsCurrent && GenerateOffer.$is('Offered')(generateOffer) && (
        <button
          type="button"
          className={cn('button-2 filled', styles['derivation-notice__action'])}
          disabled={GenerateProgress.$is('Saving')(generateProgress)}
          onClick={generateOffer.generate}
        >
          {isUnconfirmed(generateProgress) ? 'Try again' : 'Generate'}
        </button>
      )}
    </section>
  )
}

/**
 * Offers to generate what `derivation` makes of `patientId`'s record.
 *
 * Renders nothing while reading, and while what is stored is current;
 * otherwise a card with the rule's title (left out with `titleShownAbove`),
 * the counts, what could not be read,
 * and a Generate button when it is offered, then what Generate saved or where
 * it stopped.
 *
 * @remarks
 * Mounted afresh for each rule, version and patient, so what Generate did
 * for one is never shown for another, nor lands on another's card when it
 * answers after the switch.
 */
const DerivationNotice = <Source extends FhirResourceWithId>({
  derivation,
  patientId,
  titleShownAbove,
}: DerivationNoticeProps<Source>): JSX.Element => (
  <DerivationNoticeForPatient
    key={JSON.stringify([derivation.canonical.href, derivation.version, patientId])}
    derivation={derivation}
    patientId={patientId}
    titleShownAbove={titleShownAbove}
  />
)

export { DerivationNotice }
export type { DerivationNoticeProps }
