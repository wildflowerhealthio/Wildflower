import { useMutation } from '@tanstack/react-query'
import { Derivation, DerivationPlan, Generation } from '@wildflowerhealthio/derivation-core'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { formatCount, sentenceJoin } from '@wildflowerhealthio/kitchen-sink'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'

import { GenerateOutcome } from './generate-plan.ts'
import type { EveryPageRead } from './read-derivation.ts'
import { DerivationPlanReading, GenerateOffer, useDerivationPlan } from './use-derivation-plan.ts'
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

/** What a plan that is not current would write, as one sentence. */
const planSentenceOf = (counts: Generation.Counts): string =>
  `${countsListOf(counts)} ${totalOf(counts) === 1 ? 'value is' : 'values are'} not yet saved to the server.`

/** What saving does to the plan's withdrawn values, said for a person. */
const withdrawnSentenceOf = (
  orphanedCount: number,
  sourceNoun: Derivation.Type<FhirResourceWithId>['sourceNoun']
): string =>
  orphanedCount === 1
    ? `Saving keeps the withdrawn value on the server, marked as entered in error, because the ${sourceNoun.plural} it was worked out from are gone.`
    : `Saving keeps the ${String(orphanedCount)} withdrawn values on the server, marked as entered in error, because the ${sourceNoun.plural} they were worked out from are gone.`

/** What Generate did, as one sentence. */
const outcomeSentenceOf = GenerateOutcome.$match({
  Written: ({ written }) => `Saved to the server: ${countsListOf(written)}.`,
  Stopped: ({ written }) =>
    totalOf(written) === 0
      ? 'Stopped before anything was saved to the server.'
      : `Stopped part-way: ${formatCount(totalOf(written), 'value')} saved to the server, the rest not.`,
})

/**
 * How many of what a read found are `patientId`'s and could not be read:
 * those left out as theirs, and the entries that were no resource at all.
 * Another patient's are read and left out, and not counted here: they are
 * not this person's.
 */
const unreadableCountOf = (
  { leftOut, undecodedEntryCount }: EveryPageRead<unknown>,
  patientId: string
): number =>
  leftOut.filter(({ resource }) => Option.contains(Derivation.patientIdOf(resource), patientId))
    .length + undecodedEntryCount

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
  const lineClassName = cn('text-body-3', styles['derivation-notice__line'])
  const title = (
    <h2 className={cn('text-heading-5', styles['derivation-notice__title'])}>{derivation.title}</h2>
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

  const { plan, sources, stored, generateOffer } = reading
  const planIsCurrent = DerivationPlan.isCurrent(plan)
  if (planIsCurrent && generation.isIdle) return null

  const outcome = Option.fromNullable(generation.data)
  const stopped = Option.exists(outcome, GenerateOutcome.$is('Stopped')) || generation.isError
  const unreadableSourceCount = unreadableCountOf(sources, patientId)
  const unreadableStoredCount = unreadableCountOf(stored, patientId)
  const { sourceNoun } = derivation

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
      {plan.orphaned.length > 0 && (
        <p className={lineClassName}>{withdrawnSentenceOf(plan.orphaned.length, sourceNoun)}</p>
      )}
      {unreadableSourceCount > 0 && (
        <p className={lineClassName}>
          {formatCount(unreadableSourceCount, sourceNoun.singular, sourceNoun.plural)} could not be
          read and {unreadableSourceCount === 1 ? 'is' : 'are'} left out, so values that would
          include {unreadableSourceCount === 1 ? 'it' : 'them'} may come out short.
        </p>
      )}
      {unreadableStoredCount > 0 && (
        <p className={lineClassName}>
          {formatCount(unreadableStoredCount, 'value')} on the server could not be read; saving
          replaces each one the {sourceNoun.plural} still support.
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
      {generation.isPending && (
        <p className={lineClassName} role="status">
          Saving to the server…
        </p>
      )}
      {!planIsCurrent && GenerateOffer.$is('Offered')(generateOffer) && (
        <button
          type="button"
          className={cn('button-2 filled', styles['derivation-notice__generate'])}
          disabled={generation.isPending}
          onClick={() => {
            generation.mutate(generateOffer.generate)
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
}: DerivationNoticeProps<Source>): JSX.Element => (
  <DerivationNoticeForPatient
    key={JSON.stringify([derivation.canonical.href, derivation.version, patientId])}
    derivation={derivation}
    patientId={patientId}
  />
)

export { DerivationNotice }
export type { DerivationNoticeProps }
