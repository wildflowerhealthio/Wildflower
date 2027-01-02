import { createRootRouteWithContext } from '@tanstack/react-router'
import { NoPageCard } from '@wildflowerhealthio/smart-app-react'

import type { RouterContext } from '../router-context.ts'

/**
 * The root route: `/`, which redirects, the patient picker at
 * `/patients`, a lifter's tabs under `/patients/$patientId`, every patient's
 * workouts at `/workouts`, and for a path none of them names (one under a
 * patient too: the router's `notFoundMode` is `'root'`), the no-page card.
 * Every page is drawn under the app's title, which `App`'s `TitledColumn`
 * holds.
 */
const Route = createRootRouteWithContext<RouterContext>()({
  notFoundComponent: NoPageCard,
})

export { Route }
