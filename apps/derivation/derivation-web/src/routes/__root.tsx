import { createRootRouteWithContext, Outlet } from '@tanstack/react-router'
import type { SmartRouterContext } from '@wildflowerhealthio/fhir-r4-react/smart'
import { NoPageCard } from '@wildflowerhealthio/smart-app-react'
import type { JSX } from 'react'

import { AppTitle } from '../app-title.tsx'

/** Every page: the app's title over the open route. */
function DerivationRoot(): JSX.Element {
  return (
    <>
      <AppTitle />
      <Outlet />
    </>
  )
}

/**
 * The root route: `/`, which redirects, the patient picker at `/patients`,
 * one patient's rules, a rule's days and a day's values under
 * `/patients/$patientId`, every patient's `/rules`, and for a path none of
 * them names, the no-page card.
 */
const Route = createRootRouteWithContext<SmartRouterContext>()({
  component: DerivationRoot,
  notFoundComponent: NoPageCard,
})

export { Route }
