import type { DerivationRead } from '@wildflowerhealthio/derivation-react'
import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import type { JSX } from 'react'

import { leftOutOfRecord } from '../../-left-out.ts'
import type { RuleAbout } from '../../../../../rules.tsx'
import { LeftOutList } from './-left-out-list.tsx'

/**
 * What the reading left out: the patient's own sources and stored values,
 * each with its reason, then how many entries did not decode at all, and
 * how many were another patient's, none of which is shown.
 */
function LeftOutSection({
  derivation,
  read,
  patientId,
}: {
  readonly derivation: RuleAbout
  /** The reading of `patientId`'s record whose left-out this is. */
  readonly read: Pick<DerivationRead, 'sources' | 'stored'>
  readonly patientId: string
}): JSX.Element {
  const leftOut = leftOutOfRecord(read, patientId)
  const { sourceNoun } = derivation
  return (
    <section aria-label="Left out">
      <h3 className="text-heading-1">Left out</h3>
      {leftOut.ownSources.length === 0 && leftOut.undecodedSourceCount === 0 && (
        <p className="text-body-3">No {sourceNoun.plural} were left out.</p>
      )}
      {leftOut.ownSources.length > 0 && (
        <>
          <p className="text-body-3">
            {formatCount(leftOut.ownSources.length, sourceNoun.singular, sourceNoun.plural)} could
            not be read, so {leftOut.ownSources.length === 1 ? 'it counts' : 'they count'} for no
            value:
          </p>
          <LeftOutList leftOut={leftOut.ownSources} />
        </>
      )}
      {leftOut.ownStored.length > 0 && (
        <>
          <p className="text-body-3">
            {formatCount(leftOut.ownStored.length, 'value')} on the server could not be read:
          </p>
          <LeftOutList leftOut={leftOut.ownStored} />
        </>
      )}
      {leftOut.undecodedSourceCount > 0 && (
        <p className="text-body-3">
          {formatCount(leftOut.undecodedSourceCount, 'entry', 'entries')} found with the{' '}
          {sourceNoun.plural} could not be read at all, so nothing of{' '}
          {leftOut.undecodedSourceCount === 1 ? 'it' : 'them'} can be shown.
        </p>
      )}
      {leftOut.undecodedStoredCount > 0 && (
        <p className="text-body-3">
          {formatCount(leftOut.undecodedStoredCount, 'entry', 'entries')} among the values on the
          server could not be read at all, so nothing of{' '}
          {leftOut.undecodedStoredCount === 1 ? 'it' : 'them'} can be shown.
        </p>
      )}
      {leftOut.otherPatientsCount > 0 && (
        <p className="text-body-3">
          {formatCount(leftOut.otherPatientsCount, 'entry', 'entries')} the server answered with{' '}
          {leftOut.otherPatientsCount === 1 ? 'is' : 'are'} about another patient, so{' '}
          {leftOut.otherPatientsCount === 1 ? 'it is' : 'they are'} left out and not shown.
        </p>
      )}
    </section>
  )
}

export { LeftOutSection }
