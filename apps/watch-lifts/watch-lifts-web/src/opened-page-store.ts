import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import { PhoneSettings } from '@wildflowerhealthio/watch-lifts-core-js'

import { readPageUrl, type PageInputs } from './page-url.ts'

/**
 * What the page was opened with, kept across a sign-in, which leaves for the
 * server's authorize page and lands back without the query.
 */
interface OpenedPageStore {
  /**
   * Keep `pageUrl` when it carries the settings or `return_to`: the address
   * the Pebble phone app opened. Any other, such as the sign-in's callback
   * landing, leaves what is kept alone.
   */
  readonly rememberFrom: (pageUrl: URL) => void
  /**
   * The inputs of the address kept (`readPageUrl`), or those of a page
   * opened with nothing when none was.
   */
  readonly recall: () => PageInputs
}

/** The Web Storage–shaped slice an {@link OpenedPageStore} keeps the address in. */
interface WebStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** An address with no query: a page opened with nothing. */
const OPENED_WITH_NOTHING = 'about:blank'

/**
 * An {@link OpenedPageStore} over Web Storage. The app hands it
 * `sessionStorage`: the address must outlive the sign-in's round trip in
 * this tab, and nothing longer.
 *
 * @param key - The key the address is kept under, one of the app's own
 */
const openedPageStoreOver = (storage: WebStorage, key: string): OpenedPageStore => ({
  rememberFrom: (pageUrl) => {
    if (
      pageUrl.searchParams.has(PhoneSettings.PARAM) ||
      pageUrl.searchParams.has(ReturnTarget.PARAM)
    ) {
      storage.setItem(key, pageUrl.href)
    }
  },
  recall: () => readPageUrl(new URL(storage.getItem(key) ?? OPENED_WITH_NOTHING)),
})

export { type OpenedPageStore, openedPageStoreOver }
