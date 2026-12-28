import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Option } from 'effect'
import type { JSX } from 'react'

import { HomeScreenSaveFailure } from './home-screen-changes.ts'

/** What the Owner is told when a change to the home screen was made elsewhere first. */
const CHANGED_ELSEWHERE_MESSAGE =
  'Your change wasn’t saved because your home screen was changed in another tab or on another device. This is the latest version; make the change again if you still want it.'

/** What the Owner is told of a home screen a newer launcher saved: this build changes nothing of it. */
const FROM_NEWER_LAUNCHER_MESSAGE =
  'Your home screen was saved by a newer version of the launcher. Reload this page to get it.'

/** What the Owner is told of a home screen whose text is damaged. */
const DAMAGED_MESSAGE = 'Your saved home screen is damaged and can’t be shown.'

/**
 * What the banner shows for `saveFailure`: a sentence, or a refusal for
 * permission, which the app's own renderer names.
 */
const bannerErrorOf: (saveFailure: HomeScreenSaveFailure) => unknown = HomeScreenSaveFailure.$match(
  {
    ChangedElsewhere: () => CHANGED_ELSEWHERE_MESSAGE,
    FromNewerLauncher: () => FROM_NEWER_LAUNCHER_MESSAGE,
    Damaged: () => DAMAGED_MESSAGE,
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

export { DAMAGED_MESSAGE, FROM_NEWER_LAUNCHER_MESSAGE, HomeScreenSaveNotice }
