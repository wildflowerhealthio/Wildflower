import { createFileRoute, notFound } from '@tanstack/react-router'
import { NoPageCard } from '@wildflowerhealthio/smart-app-react'
import { Option } from 'effect'

import { ruleOfSlug } from '../../../../../rules.tsx'

/**
 * `/patients/$patientId/rules/$rule`, one rule's pages: its days, and each
 * day's values. The loader finds the rule the path names, and a name no rule
 * has shows the no-page card.
 */
const Route = createFileRoute('/patients/$patientId/rules/$rule')({
  loader: ({ params }) => Option.getOrThrowWith(ruleOfSlug(params.rule), () => notFound()),
  notFoundComponent: NoPageCard,
})

export { Route }
