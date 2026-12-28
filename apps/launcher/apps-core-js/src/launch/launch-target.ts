/**
 * Where the launcher sends the Owner to open a catalog app: the app's launch
 * URL with the SMART launch's two parameters added, and nothing else, since
 * an app asks for whatever else it needs itself.
 */

/** What a launch of a catalog app joins: the app's launch URL, the server's FHIR base and the minted launch. */
interface LaunchTargetParts {
  /** The app's `launchUrl` from its catalog entry, which may already carry a query. */
  readonly launchUrl: string
  /** The FHIR base the launcher is signed in to, which the app is sent as `iss`. */
  readonly fhirBaseUrl: string
  /** The launch `$set-context` minted, which the app is sent as `launch`. */
  readonly launchId: string
}

/**
 * The URL that opens the app at `launchUrl` against `fhirBaseUrl` with the
 * launch `launchId`: `iss` and `launch` added after any query the launch URL
 * already has, which is kept as written, and before its fragment.
 */
const makeLaunchTarget = ({ launchUrl, fhirBaseUrl, launchId }: LaunchTargetParts): string => {
  const launchTarget = new URL(launchUrl)
  const launchParameters = new URLSearchParams({ iss: fhirBaseUrl, launch: launchId }).toString()
  launchTarget.search =
    launchTarget.search === ''
      ? launchParameters
      : `${launchTarget.search.slice(1)}&${launchParameters}`
  return launchTarget.href
}

export { makeLaunchTarget }
export type { LaunchTargetParts }
