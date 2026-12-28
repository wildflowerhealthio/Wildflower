import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Option } from 'effect'
import type { JSX } from 'react'

import { HomeScreenSaveFailure } from './home-screen-changes.ts'

/** What the Owner is told when a change to the home screen was made elsewhere first. */
const CHANGED_ELSEWHERE_MESSAGE =
  'Your change wasn’t saved: your home screen was changed somewhere else, so this is how it is now. Make the change again if you still want it.'

/**
 * What the banner shows for `saveFailure`: a sentence, or a refusal for
 * permission, which the app's own renderer names.
 */
const bannerErrorOf: (saveFailure: HomeScreenSaveFailure) => unknown = HomeScreenSaveFailure.$match(
  {
    ChangedElsewhere: () => CHANGED_ELSEWHERE_MESSAGE,
    Unreadable: () => 'Your change wasn’t saved: your home screen can’t be read.',
    Failed: ({ failure }) => {
      const cause = unwrapFiberFailure(failure)
      return isInsufficientScopeBody(cause)
        ? cause
        : 'Your change wasn’t saved. Try again in a moment.'
    },
  }
)

/** Why the last change to the home screen was not saved, as an alert; nothing while there is none. */
function HomeScreenSaveNotice({
  saveFailure,
}: {
  readonly saveFailure: Option.Option<HomeScreenSaveFailure>
}): JSX.Element {
  return <ErrorBanner error={saveFailure.pipe(Option.map(bannerErrorOf), Option.getOrNull)} />
}

export { CHANGED_ELSEWHERE_MESSAGE, HomeScreenSaveNotice }
