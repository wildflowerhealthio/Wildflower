import { Derivation } from '@wildflowerhealthio/derivation-core'
import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import type { JSX } from 'react'

import type { LeftOutOfRecord } from '../../-left-out.ts'
import type { RuleAbout } from '../../../../../rules.tsx'
import { LeftOutList } from './-left-out-list.tsx'

/**
 * What the reading left out that bears on `day`: the patient's sources and
 * saved values that fall on it and could not be read, each with its reason;
 * then those left out that say no day, and the entries that could not be
 * read at all, which belong to no day so could be of this one, as the rule
 * page and the notice count them. It says nothing was left out only when
 * nothing is unplaced.
 */
function LeftOutOnDay({
  derivation,
  leftOut,
  day,
  className,
}: {
  readonly derivation: RuleAbout
  readonly leftOut: LeftOutOfRecord
  readonly day: string
  readonly className: string
}): JSX.Element {
  const { sourceNoun } = derivation
  const daysOf = derivation.daysOf(Derivation.ASSUMED_ZONE)
  const sourcesOnDay = leftOut.ownSources.filter(({ resource }) => daysOf(resource).includes(day))
  const storedOnDay = leftOut.ownStored.filter(({ resource }) => daysOf(resource).includes(day))
  const sourcesOnNoDay = leftOut.ownSources.filter(({ resource }) => daysOf(resource).length === 0)
  const storedOnNoDay = leftOut.ownStored.filter(({ resource }) => daysOf(resource).length === 0)
  const nothingUnplaced =
    leftOut.undecodedSourceCount === 0 &&
    leftOut.undecodedStoredCount === 0 &&
    sourcesOnNoDay.length === 0 &&
    storedOnNoDay.length === 0
  return (
    <section aria-label="Left out on this day" className={className}>
      <h3 className="text-heading-1">Left out on this day</h3>
      {sourcesOnDay.length === 0 && storedOnDay.length === 0 && (
        <p className="text-body-3">
          {nothingUnplaced
            ? `No ${sourceNoun.plural} on this day were left out.`
            : `Of what could be read, nothing on this day was left out.`}
        </p>
      )}
      {sourcesOnDay.length > 0 && <LeftOutList leftOut={sourcesOnDay} />}
      {storedOnDay.length > 0 && (
        <>
          <p className="text-body-3">
            {formatCount(storedOnDay.length, 'value')} on the server on this day could not be read:
          </p>
          <LeftOutList leftOut={storedOnDay} />
        </>
      )}
      {sourcesOnNoDay.length > 0 && (
        <p className="text-body-3">
          {formatCount(sourcesOnNoDay.length, sourceNoun.singular, sourceNoun.plural)} left out{' '}
          {sourcesOnNoDay.length === 1 ? 'says' : 'say'} no time a day can be read from;{' '}
          {sourcesOnNoDay.length === 1 ? 'it' : 'they'} could be of any day, this one too.
        </p>
      )}
      {storedOnNoDay.length > 0 && (
        <p className="text-body-3">
          {formatCount(storedOnNoDay.length, 'saved value')} left out{' '}
          {storedOnNoDay.length === 1 ? 'says' : 'say'} no time a day can be read from;{' '}
          {storedOnNoDay.length === 1 ? 'it' : 'they'} could be of any day, this one too.
        </p>
      )}
      {leftOut.undecodedSourceCount > 0 && (
        <p className="text-body-3">
          {formatCount(leftOut.undecodedSourceCount, 'entry', 'entries')} found with the{' '}
          {sourceNoun.plural} could not be read at all;{' '}
          {leftOut.undecodedSourceCount === 1 ? 'it' : 'they'} could be of any day, this one too.
        </p>
      )}
      {leftOut.undecodedStoredCount > 0 && (
        <p className="text-body-3">
          {formatCount(leftOut.undecodedStoredCount, 'entry', 'entries')} among the values on the
          server could not be read at all; {leftOut.undecodedStoredCount === 1 ? 'it' : 'they'}{' '}
          could be of any day, this one too.
        </p>
      )}
    </section>
  )
}

export { LeftOutOnDay }
