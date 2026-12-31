/**
 * What adding a catalog app hands to it, in the terms the Owner confirms:
 * read from the very metadata Add sends, so what is shown is what is sent.
 */

import { Array, Option, String } from 'effect'
import type * as AppCatalog from '../app-catalog.ts'
import { scopePhraseOf } from '../scope-phrase.ts'

import type * as ClientRegistration from './client-registration.ts'

/** What registering a client with some metadata lets the app do, in words. */
interface WhatAddingTrusts {
  /**
   * The hosts the app may send the Owner back to after sign-in: its redirect
   * URIs' hosts, each once, in order.
   */
  readonly returnHosts: Array.NonEmptyReadonlyArray<string>
  /** The host the app starts from, when none of `returnHosts` is it. */
  readonly launchHostIfElsewhere: Option.Option<string>
  /** What the app may ask for, in words, each once, in its scopes' order. */
  readonly scopePhrases: readonly string[]
}

/**
 * What adding the app `launchUrl` starts, with `clientMetadata`, trusts it
 * with.
 */
const whatAddingTrustsOf = (
  launchUrl: Option.Option<string>,
  clientMetadata: ClientRegistration.ClientMetadata
): WhatAddingTrusts => {
  const returnHosts = Array.dedupe(
    Array.map(clientMetadata.redirect_uris, (redirectUri) => new URL(redirectUri).host)
  )
  return {
    returnHosts,
    launchHostIfElsewhere: launchUrl.pipe(
      Option.map((url) => new URL(url).host),
      Option.filter((launchHost) => !Array.contains(returnHosts, launchHost))
    ),
    scopePhrases: clientMetadata.scope.pipe(
      Option.map((scope) => Array.dedupe(Array.map(String.split(scope, ' '), scopePhraseOf))),
      Option.getOrElse(() => [])
    ),
  }
}

/** The launch URL of `app`, which only a SMART app has. */
const launchUrlOf = (app: AppCatalog.App): Option.Option<string> =>
  Option.fromNullable(app.launchUrl)

export { launchUrlOf, whatAddingTrustsOf }
export type { WhatAddingTrusts }
