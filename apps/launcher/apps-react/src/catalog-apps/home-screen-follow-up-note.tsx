import { Option } from 'effect'
import type { JSX } from 'react'

/**
 * What the last add or remove did to the home screen when it didn't match
 * the app's change: the app was added or removed, the home screen not.
 */
function HomeScreenFollowUpNote({
  followUp,
}: {
  readonly followUp: Option.Option<string>
}): JSX.Element | null {
  return followUp.pipe(
    Option.map((message) => (
      <p key="follow-up" className="text-body-2" role="status">
        {message}
      </p>
    )),
    Option.getOrNull
  )
}

export { HomeScreenFollowUpNote }
