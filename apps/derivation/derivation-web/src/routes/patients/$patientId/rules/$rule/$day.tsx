import { createFileRoute, notFound, useLoaderData } from '@tanstack/react-router'
import type { JSX } from 'react'

import { DayValues } from './-day-values.tsx'
import { PlanReadingGate } from './-plan-reading-gate.tsx'
import { isDay } from './-value-text.ts'

/** One day of one rule's plan: everything behind each of its values. */
function DayPage(): JSX.Element {
  const { patientId, day } = Route.useParams()
  const rule = useLoaderData({ from: '/patients/$patientId/rules/$rule' })
  return (
    <PlanReadingGate rule={rule} patientId={patientId}>
      {(read) => <DayValues rule={rule} patientId={patientId} read={read} day={day} />}
    </PlanReadingGate>
  )
}

/**
 * `/patients/$patientId/rules/$rule/$day`, one day's values, `$day` as
 * `2026-12-26`. A `$day` that is no date shows the rule's no-page card.
 */
const Route = createFileRoute('/patients/$patientId/rules/$rule/$day')({
  beforeLoad: ({ params }) => {
    if (!isDay(params.day)) throw notFound()
  },
  component: DayPage,
})

export { Route }
