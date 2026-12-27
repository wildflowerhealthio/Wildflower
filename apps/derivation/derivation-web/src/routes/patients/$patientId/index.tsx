import { createFileRoute } from '@tanstack/react-router'
import type { JSX } from 'react'

import { RULES } from '../../../rules.tsx'
import { RuleSummary } from './-rule-summary.tsx'

/** Each rule, with where the patient's values stand and Generate. */
function RulesPage(): JSX.Element {
  const { patientId } = Route.useParams()
  return (
    <>
      {RULES.map((rule) => (
        <RuleSummary key={rule.slug} rule={rule} patientId={patientId} />
      ))}
    </>
  )
}

/** `/patients/$patientId`, the patient's rules. */
const Route = createFileRoute('/patients/$patientId/')({
  component: RulesPage,
})

export { Route }
