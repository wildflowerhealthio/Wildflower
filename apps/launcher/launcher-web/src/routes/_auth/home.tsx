import { createFileRoute, Outlet } from '@tanstack/react-router'
import { signedInFhirBaseUrl } from '@wildflowerhealthio/apps-core-js'
import { PickedLaunchPatientProvider } from '@wildflowerhealthio/apps-react'
import { pageLayoutStyles } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import type { RouterContext } from '../../router-context.ts'

/**
 * Apps landing layout. Wraps the apps-slice landing screen in the
 * shared `pageLayoutStyles['page']` shell so the leaf renders content
 * only, under one `PickedLaunchPatientProvider` for the signed-in server,
 * whose FHIR base the loader reads: Home picks who apps are opened for, and
 * Home and its launch route launch for that pick.
 *
 * Owned at the app level (not in the package): the router-plugin's
 * `physical()` mounts compute generated-variable names from the in-mount
 * path only, so package-level section layouts could collide across
 * buckets. Owning every section layout at the app level removes that
 * constraint.
 */
function AppsHomeLayout(): JSX.Element {
  // The annotated `select` keeps the result typed, as `index.tsx`'s context reads do.
  const fhirBaseUrl = Route.useLoaderData({
    select: (signedInFhirBase: string) => signedInFhirBase,
  })
  return (
    <div className={pageLayoutStyles['page']}>
      <PickedLaunchPatientProvider key={fhirBaseUrl} fhirBaseUrl={fhirBaseUrl}>
        <Outlet />
      </PickedLaunchPatientProvider>
    </div>
  )
}

/** The signed-in server's FHIR base, which the pick is held for. */
const signedInFhirBaseLoader = ({
  context,
}: {
  readonly context: RouterContext
}): Promise<string> => context.runAuthed(signedInFhirBaseUrl)

export const Route = createFileRoute('/_auth/home')({
  loader: signedInFhirBaseLoader,
  component: AppsHomeLayout,
})
