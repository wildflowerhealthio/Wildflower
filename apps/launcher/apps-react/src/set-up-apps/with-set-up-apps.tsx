import type { SetUpApp } from '@wildflowerhealthio/apps-core-js'
import type { JSX } from 'react'

import { useServerHasWhatTheLauncherNeeds } from '../server-support-query.ts'
import { useSetUpApps } from './set-up-apps-query.ts'

/** `render`, given the apps set up on the server, from the cache a loader has filled. */
const ReadSetUpApps = ({
  render,
}: {
  readonly render: (setUpApps: readonly SetUpApp[]) => JSX.Element
}): JSX.Element => {
  const { data: setUpApps } = useSetUpApps()
  return render(setUpApps)
}

/**
 * `render`, given the apps set up on the server, or given none, and reading
 * nothing, once the server is known to need an update.
 */
const WithSetUpApps = ({
  render,
}: {
  readonly render: (setUpApps: readonly SetUpApp[]) => JSX.Element
}): JSX.Element => {
  const serverSupport = useServerHasWhatTheLauncherNeeds()
  return serverSupport.data === false ? render([]) : <ReadSetUpApps render={render} />
}

export { WithSetUpApps }
