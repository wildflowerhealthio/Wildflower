import { HomeScreen } from '@wildflowerhealthio/apps-core-js'
import type { JSX } from 'react'

/**
 * How many entries of the home screen this build doesn't show, because a
 * newer launcher wrote them: they stay where they are, and every change
 * keeps them. Nothing when there are none.
 */
function UnknownEntriesNote({
  homeScreen,
}: {
  readonly homeScreen: HomeScreen.Type
}): JSX.Element | null {
  const hidden = HomeScreen.unknownEntryCountOf(homeScreen)
  if (hidden === 0) return null
  return (
    <p className="text-body-3">
      {hidden === 1
        ? '1 item from a newer version of the launcher is hidden.'
        : `${hidden} items from a newer version of the launcher are hidden.`}
    </p>
  )
}

export { UnknownEntriesNote }
