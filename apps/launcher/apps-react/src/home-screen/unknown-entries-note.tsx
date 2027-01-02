import { HomeScreen } from '@wildflowerhealthio/apps-core-js'
import type { JSX } from 'react'

import { hiddenEntriesPhraseOf } from './hidden-entries-phrase.ts'

/**
 * How many entries of the home screen this build doesn't show, because a
 * newer launcher wrote them: they stay where they are, and every change
 * but a reset keeps them. Nothing when there are none.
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
      {`${hiddenEntriesPhraseOf(hidden)} ${hidden === 1 ? 'is' : 'are'} hidden.`}
    </p>
  )
}

export { UnknownEntriesNote }
