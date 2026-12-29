import { DerivationPlanReading } from '@wildflowerhealthio/derivation-react'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { LoadingLine } from '@wildflowerhealthio/smart-app-react'
import type { JSX, ReactNode } from 'react'

import type { ReadPlanReading } from '../../-stale-region.tsx'
import type { ShownRule } from '../../../../../rules.tsx'

/**
 * `reading` once read, as `children` render it; a loading line before; when
 * it cannot be read, what failed and Read again, unless the notice above
 * already says so.
 */
const ReadPlan = ({
  rule,
  reading,
  noticeAbove,
  children,
}: {
  readonly rule: ShownRule
  readonly reading: DerivationPlanReading
  readonly noticeAbove: boolean
  readonly children: (read: ReadPlanReading) => ReactNode
}): ReactNode => {
  if (DerivationPlanReading.$is('Reading')(reading)) {
    return <LoadingLine subject={rule.derivation.title} />
  }
  if (DerivationPlanReading.$is('Unreadable')(reading)) {
    return noticeAbove ? null : (
      <>
        <p className="text-body-3">
          The record could not be read, so nothing is worked out from it.
        </p>
        <ErrorBanner error={reading.problem} />
        <button type="button" className="button-2 filled" onClick={reading.readAgain}>
          Read again
        </button>
      </>
    )
  }
  return children(reading)
}

/**
 * The patient's reading of `rule`: a loading line while it is read, what
 * failed and Read again when it cannot be (said by the notice instead when
 * `noticeAbove`), and `children` over the reading once it is.
 */
function PlanReadingGate({
  rule,
  patientId,
  noticeAbove = false,
  children,
}: {
  readonly rule: ShownRule
  readonly patientId: string
  readonly noticeAbove?: boolean
  readonly children: (read: ReadPlanReading) => ReactNode
}): JSX.Element {
  const { PlanReading } = rule
  return (
    <PlanReading patientId={patientId}>
      {(reading) => (
        <ReadPlan rule={rule} reading={reading} noticeAbove={noticeAbove}>
          {children}
        </ReadPlan>
      )}
    </PlanReading>
  )
}

export { PlanReadingGate }
