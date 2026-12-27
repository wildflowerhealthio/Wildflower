import { createFileRoute, useLoaderData } from '@tanstack/react-router'
import { Option, Schema } from 'effect'
import type { JSX } from 'react'

import { PlanReadingGate } from './-plan-reading-gate.tsx'
import { RuleDays } from './-rule-days.tsx'
import { RuleHeading } from './-rule-heading.tsx'
import { STATES_WORST_FIRST } from './-value-state.ts'

/**
 * What the rule page's address says beyond the path: the month shown, as
 * `2026-12`, and the one state its days are filtered to. Either may be
 * absent: the newest month, and every day.
 */
const MonthSearchSchema = Schema.Struct({
  month: Schema.optional(Schema.String.pipe(Schema.pattern(/^\d{4}-\d{2}$/u))),
})

const StateSearchSchema = Schema.Struct({
  state: Schema.optional(Schema.Literal(...STATES_WORST_FIRST)),
})

/** Each part is read on its own, so one the page cannot read never discards the other. */
type RuleSearch = typeof MonthSearchSchema.Type & typeof StateSearchSchema.Type

/** One rule's plan for the patient, month by month, Generate, and what its reading left out. */
function RulePage(): JSX.Element {
  const { patientId } = Route.useParams()
  const search = Route.useSearch()
  const rule = useLoaderData({ from: '/patients/$patientId/rules/$rule' })
  const { connection } = Route.useRouteContext()
  const { Notice } = rule
  return (
    <>
      <RuleHeading rule={rule} />
      <Notice patientId={patientId} titleShownAbove />
      <PlanReadingGate rule={rule} patientId={patientId} noticeAbove>
        {(read) => (
          <RuleDays
            rule={rule}
            patientId={patientId}
            fhirBaseUrl={connection.fhirBaseUrl}
            read={read}
            search={search}
          />
        )}
      </PlanReadingGate>
    </>
  )
}

/**
 * `/patients/$patientId/rules/$rule`, the rule's days, one month at a time:
 * `?month=2026-12&state=updated`. An address it cannot read shows the
 * newest month and every day.
 */
const Route = createFileRoute('/patients/$patientId/rules/$rule/')({
  // Each key is set, to `undefined` when it cannot be read: the router keeps
  // a raw key the result leaves out.
  validateSearch: (search: Record<string, unknown>): RuleSearch => ({
    month: Option.getOrUndefined(
      Option.flatMap(Schema.decodeUnknownOption(MonthSearchSchema)(search), ({ month }) =>
        Option.fromNullable(month)
      )
    ),
    state: Option.getOrUndefined(
      Option.flatMap(Schema.decodeUnknownOption(StateSearchSchema)(search), ({ state }) =>
        Option.fromNullable(state)
      )
    ),
  }),
  component: RulePage,
})

export { Route }
export type { RuleSearch }
