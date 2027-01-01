import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Option } from 'effect'
import type { JSX } from 'react'

import { SetUpAppsReading, type SetUpAppsOnPage } from './set-up-apps-query.ts'
import styles from './set-up-apps-unread-notice.module.css'

/** What the Owner is told when the apps set up on the server couldn't be read. */
const SET_UP_APPS_UNREAD_MESSAGE =
  'Couldn’t read the apps set up on your server. Try again in a moment.'

/**
 * What the banner shows for `failure`, what a read of the list of clients
 * failed with: a sign-in without the scope, which the app's own renderer
 * names and offers to ask for, or else one plain sentence, never the
 * failure itself.
 */
const bannerErrorOf = (failure: unknown): unknown => {
  const cause = unwrapFiberFailure(failure)
  return isInsufficientScopeBody(cause) ? cause : SET_UP_APPS_UNREAD_MESSAGE
}

/**
 * Why the apps set up on the server aren't shown, above a way to read them
 * again, which stays, focus on it, while they are read again; nothing while
 * they are read, or first being read.
 */
function SetUpAppsUnreadNotice({
  reading,
  isReading,
  readAgain,
}: SetUpAppsOnPage): JSX.Element | null {
  return SetUpAppsReading.$is('Unread')(reading)
    ? reading.failure.pipe(
        Option.map((failure) => (
          <div key="unread" className={styles['set-up-apps-unread-notice']}>
            <ErrorBanner error={bannerErrorOf(failure)} />
            <button
              type="button"
              className="button-2 outline"
              // `aria-disabled`, not `disabled`, so focus stays on it meanwhile.
              aria-disabled={isReading}
              onClick={() => {
                if (!isReading) readAgain()
              }}
            >
              {isReading ? 'Trying…' : 'Try again'}
            </button>
          </div>
        )),
        Option.getOrNull
      )
    : null
}

export { SET_UP_APPS_UNREAD_MESSAGE, SetUpAppsUnreadNotice }
