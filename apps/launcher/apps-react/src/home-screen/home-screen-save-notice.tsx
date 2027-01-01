import { HomeScreenText, type StoredHomeScreen } from '@wildflowerhealthio/apps-core-js'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Option } from 'effect'
import type { JSX } from 'react'

import { HomeScreenSaveFailure } from './home-screen-changes.ts'
import { homeScreenCanBeChanged } from './home-screen-query.ts'

/** What the Owner is told when a change to the home screen was made elsewhere first. */
const CHANGED_ELSEWHERE_MESSAGE =
  'Your change wasn’t saved because your home screen was changed in another tab or on another device. This is the latest version; make the change again if you still want it.'

/** What the Owner is told of a home screen a newer launcher saved: this build changes nothing of it. */
const FROM_NEWER_LAUNCHER_MESSAGE =
  'Your home screen was saved by a newer version of the launcher. This version can’t show or change it.'

/** What the Owner is told of a home screen an older launcher saved: this build shows none of it. */
const FROM_OLDER_LAUNCHER_MESSAGE =
  'Your home screen was saved by an older version of the launcher and can’t be shown.'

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
    FromOlderLauncher: () => FROM_OLDER_LAUNCHER_MESSAGE,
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

/**
 * Why a page that would change `storedHomeScreen` offers no way to, as an
 * alert in place of its form; nothing while it can be changed.
 */
function HomeScreenUnchangeableNotice({
  storedHomeScreen,
}: {
  readonly storedHomeScreen: Option.Option<StoredHomeScreen>
}): JSX.Element | null {
  return homeScreenCanBeChanged(storedHomeScreen)
    ? null
    : storedHomeScreen.pipe(
        Option.map(({ text }) =>
          HomeScreenText.$match(text, {
            Readable: () => DAMAGED_MESSAGE,
            FromNewerLauncher: () => FROM_NEWER_LAUNCHER_MESSAGE,
            FromOlderLauncher: () => `${FROM_OLDER_LAUNCHER_MESSAGE} Open Home to start a new one.`,
            Damaged: () => `${DAMAGED_MESSAGE} Open Home to start a new one.`,
          })
        ),
        Option.map((message) => (
          <p key="unchangeable" className="text-body-2" role="alert">
            {message}
          </p>
        )),
        Option.getOrNull
      )
}

export {
  DAMAGED_MESSAGE,
  FROM_OLDER_LAUNCHER_MESSAGE,
  FROM_NEWER_LAUNCHER_MESSAGE,
  HomeScreenSaveNotice,
  HomeScreenUnchangeableNotice,
}
