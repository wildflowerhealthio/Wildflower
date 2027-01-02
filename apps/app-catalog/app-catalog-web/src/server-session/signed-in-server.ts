/**
 * Which server this tab is signed in to, kept in its `sessionStorage` so a
 * reload signs in there again. Kept out of the URL, so a copied link names no
 * server. Taken before a sign-in starts and remembered only once it works, so
 * neither a failed one nor coming Back from the server starts another.
 */

import {
  type RetainedRequestStorage,
  sessionStorageBackedRetainedRequestStore,
} from '@wildflowerhealthio/authorization-core/smart-client'
import { Effect, Option } from 'effect'

const SIGNED_IN_SERVER_KEY = 'app-catalog-web.signed-in-server'

/** The slice of `window` the server is kept in. A real `Window` satisfies it. */
interface SignedInServerPage {
  readonly sessionStorage: RetainedRequestStorage
}

const storeOf = (
  page: SignedInServerPage
): ReturnType<typeof sessionStorageBackedRetainedRequestStore> =>
  sessionStorageBackedRetainedRequestStore(page, SIGNED_IN_SERVER_KEY)

/** Remembers `serverUrl`; a browser that blocks storage just doesn't sign in again on a reload. */
const rememberSignedInServer = (page: SignedInServerPage, serverUrl: string): void => {
  Effect.runSync(Effect.ignore(storeOf(page).retain(serverUrl)))
}

/** The server this tab was signed in to, if any. */
const readSignedInServer = (page: SignedInServerPage): Option.Option<string> =>
  Effect.runSync(Effect.orElseSucceed(storeOf(page).read, () => Option.none()))

const forgetSignedInServer = (page: SignedInServerPage): void => {
  Effect.runSync(Effect.ignore(storeOf(page).forget))
}

export { forgetSignedInServer, readSignedInServer, rememberSignedInServer }
