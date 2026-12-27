import { useMutation } from '@tanstack/react-query'
import { type Derivation, DerivationPlan, Generation } from '@wildflowerhealthio/derivation-core'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { formatCount, sentenceJoin } from '@wildflowerhealthio/kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'

import { GenerateOutcome } from './generate-plan.ts'
import type { EveryPageRead } from './read-derivation.ts'
import { DerivationPlanReading, useDerivationPlan } from './use-derivation-plan.ts'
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

/** What a plan that is not current writes, as one sentence. */
const planSentenceOf = (counts: Generation.Counts): string => {
  const total = totalOf(counts)
  return `${countsListOf(counts)} ${total === 1 ? 'value is' : 'values are'} ready to save to the server.`
}

/** What Generate did, as one sentence. */
const outcomeSentenceOf = GenerateOutcome.$match({
  Written: ({ written }) => `Saved to the server: ${countsListOf(written)}.`,
  Stopped: ({ written }) =>
    totalOf(written) === 0
      ? 'Stopped before anything was saved to the server.'
      : `Stopped part-way: ${formatCount(totalOf(written), 'value')} saved to the server, the rest not.`,
})

/** How many of what a read found could not be read. */
const unreadableCountOf = ({ leftOut, undecodedEntryCount }: EveryPageRead<unknown>): number =>
  leftOut.length + undecodedEntryCount

interface DerivationNoticeProps<Source extends FhirResourceWithId> {
  readonly derivation: Derivation.Type<Source>
  readonly patientId: string
}

/** {@link DerivationNotice} for one rule at one version and one patient: its state is theirs alone. */
const DerivationNoticeForPatient = <Source extends FhirResourceWithId>({
  derivation,
  patientId,
}: DerivationNoticeProps<Source>): JSX.Element | null => {
  const reading = useDerivationPlan(derivation, patientId)
  const generation = useMutation({
    mutationFn: (generate: () => Promise<GenerateOutcome>) => generate(),
  })

  if (DerivationPlanReading.$is('Reading')(reading)) return null
  const lineClassName = `text-body-3 ${styles['derivation-notice__line']}`
  const title = (
    <h2 className={`text-heading-5 ${styles['derivation-notice__title']}`}>{derivation.title}</h2>
  )

  if (DerivationPlanReading.$is('Unreadable')(reading)) {
    return (
      <section className={styles['derivation-notice']} aria-label={derivation.title}>
        {title}
        <p className={lineClassName}>
          The record could not be read, so nothing is worked out from it.
        </p>
        <ErrorBanner error={reading.problem} />
      </section>
    )
  }

  const { plan, sources, stored, generate } = reading
  const planIsCurrent = DerivationPlan.isCurrent(plan)
  if (planIsCurrent && generation.isIdle) return null

  const outcome = Option.fromNullable(generation.data)
  const stopped = Option.exists(outcome, GenerateOutcome.$is('Stopped')) || generation.isError
  const unreadableSourceCount = unreadableCountOf(sources)
  const unreadableStoredCount = unreadableCountOf(stored)

  return (
    <section className={styles['derivation-notice']} aria-label={derivation.title}>
      {title}
      {outcome.pipe(
        Option.map((answered) => (
          <p key="outcome" className={lineClassName} role="status">
            {outcomeSentenceOf(answered)}
          </p>
        )),
        Option.getOrNull
      )}
      <ErrorBanner
        error={outcome.pipe(
          Option.filter(GenerateOutcome.$is('Stopped')),
          Option.map(({ problem }): unknown => problem),
          Option.getOrElse(() => generation.error)
        )}
      />
      {!planIsCurrent && (
        <p className={lineClassName}>{planSentenceOf(Generation.countsOf(plan))}</p>
      )}
      {unreadableSourceCount > 0 && (
        <p className={lineClassName}>
          {formatCount(unreadableSourceCount, 'record')} could not be read and{' '}
          {unreadableSourceCount === 1 ? 'is' : 'are'} left out.
        </p>
      )}
      {unreadableStoredCount > 0 && (
        <p className={lineClassName}>
          {formatCount(unreadableStoredCount, 'value')} on the server could not be read.
        </p>
      )}
      {generation.isPending && (
        <p className={lineClassName} role="status">
          Saving to the server…
        </p>
      )}
      {!planIsCurrent && (
        <button
          type="button"
          className={`button-2 filled ${styles['derivation-notice__generate']}`}
          disabled={generation.isPending}
          onClick={() => {
            generation.mutate(generate)
          }}
        >
          {stopped ? 'Try again' : 'Generate'}
        </button>
      )}
    </section>
  )
}

/**
 * Offers to generate what `derivation` makes of `patientId`'s record.
 *
 * Renders nothing while reading, and while what is stored is current;
 * otherwise a card with the rule's title, the counts, what could not be read,
 * and a Generate button, then what Generate saved or where it stopped.
 *
 * @remarks
 * Mounted afresh for each rule, version and patient, so what Generate did
 * for one is never shown for another, nor lands on another's card when it
 * answers after the switch.
 */
const DerivationNotice = <Source extends FhirResourceWithId>({
  derivation,
  patientId,
}: DerivationNoticeProps<Source>): JSX.Element => (
  <DerivationNoticeForPatient
    key={JSON.stringify([derivation.canonical.href, derivation.version, patientId])}
    derivation={derivation}
    patientId={patientId}
  />
)

export { DerivationNotice }
export type { DerivationNoticeProps }
