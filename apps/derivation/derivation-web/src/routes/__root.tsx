import { createRootRouteWithContext } from '@tanstack/react-router'
import type { SmartRouterContext } from '@wildflowerhealthio/fhir-r4-react/smart'
import { NoPageCard } from '@wildflowerhealthio/smart-app-react'

/**
 * The root route: `/`, which redirects, the patient picker at `/patients`,
 * one patient's rules, a rule's days and a day's values under
 * `/patients/$patientId`, every patient's `/rules`, and for a path none of
 * them names, the no-page card. Every page is drawn under the app's title,
 * in the titled column `SmartAppRoot` draws the app in.
 */
const Route = createRootRouteWithContext<SmartRouterContext>()({
  notFoundComponent: NoPageCard,
})

export { Route }
