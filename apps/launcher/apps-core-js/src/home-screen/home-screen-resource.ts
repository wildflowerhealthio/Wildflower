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
import type { ResourceWrite } from '@wildflowerhealthio/fhir-r4/clients'
import { ETag } from '@wildflowerhealthio/fhir-r4/http'
import { Array, Either, Option, type ParseResult, Schema } from 'effect'

import { HomeScreenText, homeScreenTextOf, readHomeScreenText } from './home-screen-payload.ts'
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

/** An extension, read for its URL and its text; its other fields are kept as read. */
const ExtensionJson = Schema.Struct(
  { url: Schema.String, valueString: Schema.optional(Schema.Unknown) },
  HomeScreen.KeptProperties
)
const decodeExtension = Schema.decodeUnknownOption(ExtensionJson)
const decodeExtensions = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown))

/** Whether `extension` is the one that holds the home screen. */
const isHomeScreenExtension = (extension: unknown): boolean =>
  decodeExtension(extension).pipe(Option.exists(({ url }) => url === HOME_SCREEN_EXTENSION_URL))

/** What the extensions `extensions` hold of the home screen: exactly one must hold its text. */
const homeScreenTextIn = (extensions: readonly unknown[]): HomeScreenText => {
  const homeScreenExtensions = Array.filterMap(extensions, (extension) =>
    decodeExtension(extension).pipe(Option.filter(({ url }) => url === HOME_SCREEN_EXTENSION_URL))
  )
  return homeScreenExtensions.length === 1
    ? readHomeScreenText(homeScreenExtensions[0]?.valueString)
    : HomeScreenText.Damaged({
        reason: `${homeScreenExtensions.length} extensions ${HOME_SCREEN_EXTENSION_URL}`,
      })
}

/** A resource as JSON: what the server stores, every field kept. */
type ResourceJson = typeof HomeScreen.KeptProperties.Type

/**
 * A stored home-screen resource as the server answers it: the fields that
 * say which stored version it is, and everything else, kept as read.
 */
const StoredResourceJson = Schema.Struct(
  {
    resourceType: Schema.Literal('Basic'),
    id: Schema.NonEmptyString,
    meta: Schema.Struct({ versionId: Schema.NonEmptyString }, HomeScreen.KeptProperties),
    extension: Schema.optionalWith(Schema.Array(Schema.Unknown), { default: () => [] }),
  },
  HomeScreen.KeptProperties
)

/** The home screen the server holds: which resource and version, what its text holds, and the resource as read. */
interface StoredHomeScreen {
  readonly id: string
  /** The stored version, `meta.versionId`. */
  readonly versionId: string
  /** What the home screen's text holds. */
  readonly text: HomeScreenText
  /** The resource as the server answered it, which a write changes only the home screen's text of. */
  readonly resource: ResourceJson
}

const decodeStoredResource = Schema.decodeUnknownEither(StoredResourceJson)

/**
 * The home screen a stored resource holds. Fails only when `resource` is not
 * a stored `Basic` (no `id` or `meta.versionId`); text this build can't read
 * is said so in {@link StoredHomeScreen.text}.
 */
const storedHomeScreenOf = (
  resource: unknown
): Either.Either<StoredHomeScreen, ParseResult.ParseError> =>
  decodeStoredResource(resource).pipe(
    Either.map((storedResource): StoredHomeScreen => ({
      id: storedResource.id,
      versionId: storedResource.meta.versionId,
      text: homeScreenTextIn(storedResource.extension),
      resource: Schema.encodeSync(StoredResourceJson)(storedResource),
    }))
  )

/** The `If-Match` that names `storedHomeScreen`'s version: `W/"<versionId>"`, built from the body because a page on another origin can't read the `ETag` header. */
const versionTagOf = ({ versionId }: Pick<StoredHomeScreen, 'versionId'>): string =>
  ETag.fromVersionId(versionId)

/** The extension that holds `homeScreen`'s text. */
const homeScreenExtensionOf = (homeScreen: HomeScreen.Type): ResourceJson => ({
  url: HOME_SCREEN_EXTENSION_URL,
  valueString: homeScreenTextOf(homeScreen),
})

/** The `Basic` resource that keeps `homeScreen` on the server at `fhirBaseUrl`, as JSON, with no id: a create's body. */
const makeHomeScreenResource = (
  fhirBaseUrl: string,
  homeScreen: HomeScreen.Type
): ResourceWrite.ResourceJson => ({
  resourceType: 'Basic',
  code: { coding: [{ system: LAUNCHER_ORIGIN, code: HOME_SCREEN_CODE }] },
  subject: { reference: ownerReferenceOf(fhirBaseUrl) },
  extension: [homeScreenExtensionOf(homeScreen)],
})

/**
 * The stored resource of `storedHomeScreen` holding `homeScreen`: an
 * update's body. Only the home screen's text changes; every other field and
 * extension stays as read, and the home screen's one extension stands where
 * the first stood (or last, when there was none).
 */
const rewriteHomeScreenResource = (
  storedHomeScreen: StoredHomeScreen,
  homeScreen: HomeScreen.Type
): ResourceWrite.ResourceJson => {
  const storedExtensions = decodeExtensions(storedHomeScreen.resource['extension']).pipe(
    Option.getOrElse((): readonly unknown[] => [])
  )
  const firstHomeScreenExtension = Array.findFirstIndex(storedExtensions, isHomeScreenExtension)
  const extensions = Array.filter(
    storedExtensions,
    (extension, index) =>
      !isHomeScreenExtension(extension) || Option.contains(firstHomeScreenExtension, index)
  )
  const rewritten = Array.findFirstIndex(extensions, isHomeScreenExtension).pipe(
    Option.match({
      onNone: () => Array.append(extensions, homeScreenExtensionOf(homeScreen)),
      onSome: (index) =>
        Array.modify(extensions, index, (extension) => ({
          ...decodeExtension(extension).pipe(Option.getOrElse(() => ({}))),
          valueString: homeScreenTextOf(homeScreen),
        })),
    })
  )
  return {
    ...storedHomeScreen.resource,
    resourceType: 'Basic',
    id: storedHomeScreen.id,
    extension: rewritten,
  }
}

export {
  HOME_SCREEN_CODE,
  HOME_SCREEN_EXTENSION_URL,
  homeScreenSearchOf,
  LAUNCHER_ORIGIN,
  makeHomeScreenResource,
  ownerReferenceOf,
  rewriteHomeScreenResource,
  storedHomeScreenOf,
  versionTagOf,
}
export type { ResourceJson, StoredHomeScreen }
