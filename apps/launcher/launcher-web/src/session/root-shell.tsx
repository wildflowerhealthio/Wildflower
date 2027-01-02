import { Outlet, useMatches } from '@tanstack/react-router'
import { BrandBar } from '@wildflowerhealthio/branding-react'
import { ConsentStatusControl } from '@wildflowerhealthio/telemetry-react'
import type { JSX } from 'react'

import styles from './root-shell.module.css'

// Every slice's client DI (apps, authorization, fhir-r4, databases, request log)
// runs through TanStack Query + the router-context runAuthed/runtimeLayer, so no
// slice client providers nest here. Auth/runtime providers wrap the router from
// above (app-root.tsx and app-root-tree.tsx).

/**
 * The root of every route: `BrandBar`, with the telemetry status control at
 * its end, over the matched route, so the bar the launch page draws stays
 * where it is as the first page replaces it, and from one page to the next.
 * The landing (`/`) has chrome of its own, the site header or, while it
 * signs in, the launch page's bar.
 */
const RootShell = (): JSX.Element => {
  const showsLanding = useMatches({
    select: (matches) => matches.some(({ routeId }) => routeId === '/'),
  })
  return (
    <div className={styles['root-shell']}>
      {showsLanding ? null : <BrandBar trailing={<ConsentStatusControl />} />}
      <Outlet />
    </div>
  )
}

export { RootShell }
