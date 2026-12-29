import { createFileRoute, Link, notFound, useLoaderData } from '@tanstack/react-router'
import type { JSX } from 'react'

import { DayValues } from './-day-values.tsx'
import { PlanReadingGate } from './-plan-reading-gate.tsx'
import { RuleHeading } from './-rule-heading.tsx'
import { dayTextOf, isDay } from './-value-text.ts'

/**
 * One day of one rule's plan: the day and the rule that works it out, a
 * link to every day, then everything behind each of its values.
 */
function DayPage(): JSX.Element {
  const { patientId, day } = Route.useParams()
  const { connection } = Route.useRouteContext()
  const rule = useLoaderData({ from: '/patients/$patientId/rules/$rule' })
  return (
    <>
      <RuleHeading rule={rule} title={dayTextOf(day)} />
      <p className="text-body-3">
        <Link to="/patients/$patientId/rules/$rule" params={{ patientId, rule: rule.slug }}>
          Every day of {rule.derivation.title}
        </Link>
      </p>
      <PlanReadingGate rule={rule} patientId={patientId}>
        {(read) => (
          <DayValues
            rule={rule}
            patientId={patientId}
            fhirBaseUrl={connection.fhirBaseUrl}
            read={read}
            day={day}
          />
        )}
      </PlanReadingGate>
    </>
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
