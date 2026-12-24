import { APP_DESCRIPTIONS, type AppSectionId } from '@wildflowerhealthio/branding-core'
import {
  appRootRedirectUri,
  type RootArrival,
  type SmartRegistration,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { type Data, Option } from 'effect'
import { useEffect, useRef, type JSX } from 'react'

import { LaunchPage } from './launch-page.tsx'
import { redirectForLaunchRequest } from './redirect-for-launch-request.ts'

/** Whether the browser loaded this page by Back or Forward, not by opening its URL. */
const isLoadedByBackOrForward = (): boolean =>
  window.performance
    .getEntriesByType('navigation')
    .some((entry) => 'type' in entry && entry.type === 'back_forward')

/**
 * The launch page, and the sign-in for the launch the page arrived with,
 * once: mounted only under the consent gate, so the sign-in starts once the
 * visitor has answered. The ref holds under StrictMode's second effect run,
 * and the launch works only once. A launch that fails before it leaves
 * replaces the page with the app root carrying `?launchError`.
 *
 * A page reached again by Back or Forward after leaving to sign in holds a
 * launch that is already spent, so it replaces itself with the bare app root:
 * a plain visit, with the connect menu. That holds whether the browser
 * restores it from the back-forward cache or loads it afresh.
 */
function LaunchingApp({
  app,
  registration,
  launchRequest,
  basepath,
  replaceLocation,
}: {
  /** Which app this is, named on the launch page. */
  readonly app: AppSectionId
  /** The app's SMART registration, which the launch signs in as. */
  readonly registration: SmartRegistration
  readonly launchRequest: Data.TaggedEnum.Value<RootArrival, 'LaunchRequest'>
  /** The directory the app is served from; see `SmartAppRoot`'s `basepath`. */
  readonly basepath: string | undefined
  /** Replaces the page with `url` in the session history. */
  readonly replaceLocation: (url: string) => void
}): JSX.Element {
  const launchAuthorized = useRef(false)
  useEffect(() => {
    if (launchAuthorized.current) return
    launchAuthorized.current = true
    if (isLoadedByBackOrForward()) {
      replaceLocation(appRootRedirectUri(window.location.href, basepath))
      return
    }
    void redirectForLaunchRequest(registration, launchRequest, window.location.href, basepath).then(
      Option.map(replaceLocation)
    )
  }, [registration, launchRequest, basepath, replaceLocation])

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) {
        replaceLocation(appRootRedirectUri(window.location.href, basepath))
      }
    }
    window.addEventListener('pageshow', onPageShow)
    return (): void => {
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [basepath, replaceLocation])

  return <LaunchPage message={`Launching ${APP_DESCRIPTIONS[app].name}…`} />
}

export { LaunchingApp }
