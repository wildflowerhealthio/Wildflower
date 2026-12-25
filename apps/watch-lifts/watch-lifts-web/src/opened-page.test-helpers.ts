import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import { type LiftSettings, PhoneSettings } from '@wildflowerhealthio/watch-lifts-core-js'

import type { OpenedPageStore } from './opened-page-store.ts'
import { readPageUrl } from './page-url.ts'

/** The names and weights the page is opened with in these tests. */
const OPENED_SETTINGS: LiftSettings.Type = {
  lifterNames: ['Ruth', 'Chloe'],
  weights: [
    [115, 110, 95, 75, 185],
    [120, 90, 85, 60, 205],
  ],
}

/** The address of the page in these tests. */
const PAGE_URL = 'https://watch-lifts.wildflowerhealth.io/'

/** A store holding a page opened with {@link OPENED_SETTINGS} and `returnTo`. */
const openedPageWith = (returnTo: string = ReturnTarget.DEFAULT): OpenedPageStore => ({
  rememberFrom: (): void => undefined,
  recall: () =>
    readPageUrl(
      new URL(
        `${PhoneSettings.configurationUrl(PAGE_URL, OPENED_SETTINGS)}&${ReturnTarget.PARAM}=${encodeURIComponent(returnTo)}`
      )
    ),
})

export { openedPageWith }
