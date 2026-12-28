/**
 * The home screen as the FHIR server keeps it: one `Basic` resource the
 * launcher owns, kept as SMART App State
 * (https://hl7.org/fhir/smart-app-launch/STU2.1/app-state.html).
 *
 * - `code` is the launcher's: its published origin as the system, `home-screen`
 *   as the code. The published origin, never the page's own, so a PR preview
 *   and the production launcher keep one home screen.
 * - `subject` is the server's Owner, `<FHIR base>/Person/owner`, absolute:
 *   the server finds state stored with an absolute subject by an absolute
 *   search only, so the launcher stores and searches by that one form.
 * - The home screen is the one top-level extension, its JSON text in
 *   `valueString` (`home-screen-payload.ts`).
 */

import { sectionUrl } from '@wildflowerhealthio/branding-core'
import { ResourceWrite } from '@wildflowerhealthio/fhir-r4/clients'
import { Array, Either, type ParseResult, Schema } from 'effect'

import { HomeScreenPayload } from './home-screen-payload.ts'
import * as HomeScreen from './home-screen.ts'

/** The launcher's published origin, `https://launcher.wildflowerhealth.io`: the system of the codes it keeps state under. */
const LAUNCHER_ORIGIN = new URL(sectionUrl('launcher')).origin

/** The home screen's code, in the system {@link LAUNCHER_ORIGIN}. */
const HOME_SCREEN_CODE = 'home-screen'

/** The URL of the extension that holds the home screen's JSON text. */
const HOME_SCREEN_EXTENSION_URL = `${LAUNCHER_ORIGIN}/home-screen`

/**
 * The Owner as the subject of the server at `fhirBaseUrl` (with no trailing
 * slash): the server's `Person/owner`, as an absolute reference.
 */
const ownerReferenceOf = (fhirBaseUrl: string): string => `${fhirBaseUrl}/Person/owner`

/**
 * The search that finds the home screen on the server at `fhirBaseUrl`, as
 * `GET /Basic`'s parameters, and as `If-None-Exist` asks for it on create.
 */
const homeScreenSearchOf = (
  fhirBaseUrl: string
): { readonly code: string; readonly subject: string } => ({
  code: `${LAUNCHER_ORIGIN}|${HOME_SCREEN_CODE}`,
  subject: ownerReferenceOf(fhirBaseUrl),
})

const hasHomeScreenExtensionUrl = Schema.is(
  Schema.Struct({ url: Schema.Literal(HOME_SCREEN_EXTENSION_URL) })
)

/** The extension that holds the home screen, its text decoded. */
const HomeScreenExtension = Schema.Struct({
  url: Schema.Literal(HOME_SCREEN_EXTENSION_URL),
  valueString: HomeScreenPayload,
})

/**
 * A resource's extensions, read for the home screen: exactly one extension
 * has {@link HOME_SCREEN_EXTENSION_URL}, and its text decodes. The others are
 * left unread.
 */
const HomeScreenFromExtensions = Schema.transform(
  Schema.Array(Schema.Unknown),
  Schema.Tuple(HomeScreenExtension),
  {
    strict: false,
    decode: Array.filter(hasHomeScreenExtensionUrl),
    encode: (homeScreenExtensions) => homeScreenExtensions,
  }
).pipe(
  Schema.transform(Schema.typeSchema(HomeScreen.Schema), {
    strict: true,
    decode: ([{ valueString: homeScreen }]) => homeScreen,
    encode: (homeScreen) => [{ url: HOME_SCREEN_EXTENSION_URL, valueString: homeScreen }] as const,
  })
)

/**
 * A stored home-screen resource as the server answers it: the fields that
 * say which stored version it is. Its extensions are read apart, so text
 * that does not decode still leaves the resource to replace.
 */
const StoredResourceJson = Schema.Struct({
  resourceType: Schema.Literal('Basic'),
  id: Schema.NonEmptyString,
  meta: Schema.Struct({ versionId: Schema.NonEmptyString }),
  extension: Schema.optionalWith(Schema.Array(Schema.Unknown), { default: () => [] }),
})

/** The home screen the server holds: which resource and version, and what it says. */
interface StoredHomeScreen {
  readonly id: string
  /** The stored version, `meta.versionId`. */
  readonly versionId: string
  /** The home screen, or why its text does not decode. */
  readonly homeScreen: Either.Either<HomeScreen.Type, ParseResult.ParseError>
}

const decodeStoredResource = Schema.decodeUnknownEither(StoredResourceJson)
const decodeHomeScreenFromExtensions = Schema.decodeUnknownEither(HomeScreenFromExtensions)
const encodeHomeScreenAsExtensions = Schema.encodeSync(HomeScreenFromExtensions)

/**
 * The home screen a stored resource holds. Fails only when `resource` is not
 * a stored `Basic` (no `id` or `meta.versionId`); text that does not decode
 * is kept as the reason, in {@link StoredHomeScreen.homeScreen}.
 */
const storedHomeScreenOf = (
  resource: unknown
): Either.Either<StoredHomeScreen, ParseResult.ParseError> =>
  decodeStoredResource(resource).pipe(
    Either.map(({ id, meta: { versionId }, extension }): StoredHomeScreen => ({
      id,
      versionId,
      homeScreen: decodeHomeScreenFromExtensions(extension),
    }))
  )

/** The `If-Match` that names `storedHomeScreen`'s version: `W/"<versionId>"`, built from the body because a page on another origin can't read the `ETag` header. */
const versionTagOf = ({ versionId }: Pick<StoredHomeScreen, 'versionId'>): string =>
  ResourceWrite.weakETagOf(versionId)

/** The `Basic` resource that keeps `homeScreen` on the server at `fhirBaseUrl`, as JSON, with no id: a create's body. */
const homeScreenResourceOf = (
  fhirBaseUrl: string,
  homeScreen: HomeScreen.Type
): ResourceWrite.ResourceJson => ({
  resourceType: 'Basic',
  code: { coding: [{ system: LAUNCHER_ORIGIN, code: HOME_SCREEN_CODE }] },
  subject: { reference: ownerReferenceOf(fhirBaseUrl) },
  extension: encodeHomeScreenAsExtensions(homeScreen),
})

export {
  HOME_SCREEN_CODE,
  HOME_SCREEN_EXTENSION_URL,
  homeScreenResourceOf,
  homeScreenSearchOf,
  LAUNCHER_ORIGIN,
  ownerReferenceOf,
  storedHomeScreenOf,
  versionTagOf,
}
export type { StoredHomeScreen }
