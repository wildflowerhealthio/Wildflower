/**
 * The FHIR base of the server the launcher is signed in to: what the home
 * screen names its Owner by, and what a launched app is sent as `iss`.
 */

import { trimTrailingSlashes } from '@wildflowerhealthio/fhir-r4/clients'
import { Context, Effect, Layer, Option } from 'effect'

/**
 * Effect Service giving the signed-in server's FHIR base, with no trailing
 * slash, read when it is asked for, since one page's runtime outlives its
 * sign-ins.
 */
class SignedInFhirBase extends Context.Tag('SignedInFhirBase')<
  SignedInFhirBase,
  { readonly fhirBaseUrl: Effect.Effect<string> }
>() {
  /**
   * The FHIR base `readFhirBaseUrl` gives each time it is asked, its
   * trailing slashes trimmed. Asking while it gives none is a defect: only
   * a signed-in page asks.
   */
  static readonly layerOf = (
    readFhirBaseUrl: () => string | undefined
  ): Layer.Layer<SignedInFhirBase> =>
    Layer.succeed(SignedInFhirBase, {
      fhirBaseUrl: Effect.suspend(() =>
        Option.fromNullable(readFhirBaseUrl()).pipe(
          Option.match({
            onNone: () => Effect.dieMessage('no server is signed in to'),
            onSome: (fhirBaseUrl) => Effect.succeed(trimTrailingSlashes(fhirBaseUrl)),
          })
        )
      ),
    })
}

/** The signed-in server's FHIR base, with no trailing slash. */
const signedInFhirBaseUrl: Effect.Effect<string, never, SignedInFhirBase> = Effect.flatMap(
  SignedInFhirBase,
  ({ fhirBaseUrl }) => fhirBaseUrl
)

export { SignedInFhirBase, signedInFhirBaseUrl }
