import { LiftSettings, PhoneSettings } from '@wildflowerhealthio/watch-lifts-core-js'
import { Either } from 'effect'

/**
 * The weights the page was opened with, kept across a sign-in, which leaves
 * for the server's authorize page and lands back without the query.
 *
 * @remarks
 * `pebble-configuration`'s `ReturnTargetStore` keeps `return_to` the same
 * way; the weights are this app's own input, so their store is here.
 */
interface OpenedWeightsStore {
  /**
   * Keep the weights the page was opened with. A page URL without them — the
   * sign-in's callback landing — leaves what is kept alone.
   */
  readonly rememberFrom: (pageUrl: URL) => void
  /**
   * The kept weights, or `LiftSettings.DEFAULT` when the page was never
   * opened with any, or with something that is not the settings: the
   * watchapp's PebbleKit JS only ever writes valid ones.
   */
  readonly recall: () => LiftSettings.Type
}

/** The Web Storage–shaped slice an {@link OpenedWeightsStore} keeps the weights in. */
interface WebStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/**
 * An {@link OpenedWeightsStore} over Web Storage. The app hands it
 * `sessionStorage`: the weights must outlive the sign-in's round trip in this
 * tab, and nothing longer.
 *
 * @param key - The key the weights are kept under, one of the app's own
 */
const openedWeightsStoreOver = (storage: WebStorage, key: string): OpenedWeightsStore => ({
  rememberFrom: (pageUrl) => {
    const weights = pageUrl.searchParams.get(PhoneSettings.PARAM)
    if (weights !== null) storage.setItem(key, weights)
  },
  recall: () => {
    const weights = storage.getItem(key)
    return weights === null
      ? LiftSettings.DEFAULT
      : Either.getOrElse(LiftSettings.fromJson(weights), () => LiftSettings.DEFAULT)
  },
})

export { type OpenedWeightsStore, openedWeightsStoreOver }
