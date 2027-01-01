import type { SetUpApp } from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { JSX } from 'react'

import { AppIcon } from '../../../set-up-apps/app-icon.tsx'
import styles from './-offered-apps.module.css'

/** Props for {@link OfferedApps}. */
interface OfferedAppsProps {
  /** The apps set up on the server that the home screen neither shows nor keeps off (`makeAppsOfferedForHomeScreen`). */
  readonly offeredApps: readonly SetUpApp[]
  /** Puts the app on the home screen. */
  readonly addToHomeScreen: (setUpApp: SetUpApp) => void
  /** Keeps the app off the home screen, so it isn't offered again; Settings still lists it. */
  readonly keepOffHomeScreen: (setUpApp: SetUpApp) => void
}

/**
 * Above the tiles, one offer for each app newly set up on the server: its
 * icon and a question, then Add to home screen or No, thanks. Either answer
 * is kept with the home screen, so each app is offered once; one declined
 * is listed in Settings, under "Not on your home screen".
 */
function OfferedApps({
  offeredApps,
  addToHomeScreen,
  keepOffHomeScreen,
}: OfferedAppsProps): JSX.Element | null {
  if (offeredApps.length === 0) return null
  return (
    <ul className={styles['offered-apps']} aria-label="Newly set up apps">
      {offeredApps.map((setUpApp) => (
        <li
          key={setUpApp.softwareId}
          className={styles['offered-apps__offer']}
          // Read back by `focusNextOffer`, to move focus on once it is answered.
          data-offered-app={setUpApp.softwareId}
        >
          <div className={styles['offered-apps__question']}>
            <AppIcon logo={setUpApp.logo} name={setUpApp.name} />
            <p className={cn('text-body-2', styles['offered-apps__text'])}>
              <strong>{setUpApp.name}</strong> is set up on your server. Add it to your home screen?
              You can also add it later in Settings, under Apps.
            </p>
          </div>
          <div className={styles['offered-apps__answers']}>
            <button
              type="button"
              className="button-3 filled"
              aria-label={`Add ${setUpApp.name} to home screen`}
              onClick={() => {
                addToHomeScreen(setUpApp)
              }}
            >
              Add to home screen
            </button>
            <button
              type="button"
              className="button-3 outline"
              aria-label={`No, thanks, keep ${setUpApp.name} off home screen`}
              onClick={() => {
                keepOffHomeScreen(setUpApp)
              }}
            >
              No, thanks
            </button>
          </div>
        </li>
      ))}
    </ul>
  )
}

/**
 * Moves focus to the first answer of the offer after `answeredSoftwareId`'s,
 * or of the one before it when it was the last, among those not yet
 * answered (`answeredBefore`, whose answers may not show yet), and says
 * whether there was one to move to.
 */
const focusNextOffer = (
  answeredSoftwareId: string,
  answeredBefore: ReadonlySet<string>
): boolean => {
  const offers = [...document.querySelectorAll<HTMLElement>('[data-offered-app]')].filter(
    (offer) => !answeredBefore.has(offer.dataset['offeredApp'] ?? '')
  )
  const answered = offers.findIndex((offer) => offer.dataset['offeredApp'] === answeredSoftwareId)
  const next = (offers[answered + 1] ?? offers[answered - 1])?.querySelector<HTMLElement>('button')
  next?.focus()
  return next !== undefined
}

export { focusNextOffer, OfferedApps }
