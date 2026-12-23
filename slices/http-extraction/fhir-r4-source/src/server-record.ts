/**
 * A record a FHIR server served, and how it is detached from that server:
 * left with no `id`, named by an identifier in the server's own system, and
 * naming the server's other records by logical reference.
 *
 * @packageDocumentation
 */
import { Array as Arr, Option, pipe } from 'effect'

import { IdentifierAndReference, type WithoutId } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithoutId,
  hasIdentifier,
  identifiersOf,
  ResourceAttachments,
  resourceTypeCannotHoldIdentifiers,
  ResourceReferences,
  ResourceType,
} from '@wildflowerhealthio/fhir-r4/resources'

/**
 * FHIR R4's relative-reference grammar: a resource-type token, `/`, and a
 * logical id.
 *
 * @remarks
 * The only literal {@link withServerIdsAsKeys} reads a target's id from, and only when the
 * token is an R4 resource type (`ResourceType.is`). Everything else is left
 * verbatim — a `#fragment` contained reference, a `urn:uuid:`, a foreign
 * absolute URL, a versioned `Type/id/_history/v`, any id carrying a character
 * outside the spec's set (a space, a slash), and a token R4 does not define
 * (carebook's `PrescriptionOrder`) all pass through untouched.
 */
const RELATIVE_REFERENCE = /^([A-Za-z]+)\/([A-Za-z0-9\-.]{1,64})$/

/**
 * `new URL`, memoised for one {@link withServerIdsAsKeys}.
 *
 * @remarks
 * `new URL` is the most expensive thing in this file, and a page of 250
 * `Observation`s carries a few thousand references — so each system is parsed
 * once. The one instance is written into every `Identifier.system` in that
 * system, so they alias: **treat it as immutable**, and clone before mutating.
 *
 * A system that is not an absolute URI throws a `TypeError` here. That
 * reaches the caller as a defect rather than as a failed parse, deliberately:
 * it means the source is misconfigured, not that a response was bad.
 */
const memoisedUrlOf = (): ((url: string) => URL) => {
  const urls = new Map<string, URL>()
  return (url) => {
    const known = urls.get(url)
    if (known !== undefined) {
      return known
    }
    const parsed = new URL(url)
    urls.set(url, parsed)
    return parsed
  }
}

/**
 * The system a FHIR server at `baseUrl` keys its records of `resourceType` in,
 * `<baseUrl>/<Type>`: the `[base]/[type]` of its `[base]/[type]/[id]`, since
 * a FHIR server's ids are unique per type.
 */
const serverSystemOf = (baseUrl: string, resourceType: string): string =>
  `${baseUrl}/${resourceType}`

/**
 * A reference literal as the relative `Type/id` {@link withServerIdsAsKeys} reads a
 * target's id from: a FHIR server at `baseUrl` may spell a reference to its own
 * record absolutely, `<baseUrl>/Type/id`, which is the same target as
 * `Type/id`, so that prefix is read back off. Any other literal as it is.
 */
const relativise = (baseUrl: string, reference: string): string =>
  reference.startsWith(`${baseUrl}/`) ? reference.slice(baseUrl.length + 1) : reference

/** The server's own record a literal names, by its R4 resource type and id. */
interface ServerRecordName {
  readonly resourceType: ResourceType.Type
  readonly id: string
}

/**
 * The server's own record `literal` names: its type and id when the literal,
 * {@link relativise}d against `baseUrl`, is a relative `Type/id` of an R4
 * resource type; `None` for any other literal.
 */
const serverRecordNamedBy = (baseUrl: string, literal: string): Option.Option<ServerRecordName> =>
  pipe(
    Option.fromNullable(RELATIVE_REFERENCE.exec(relativise(baseUrl, literal))),
    Option.flatMap(([, resourceType, id]) =>
      resourceType !== undefined && id !== undefined && ResourceType.is(resourceType)
        ? Option.some({ resourceType, id })
        : Option.none()
    )
  )

/**
 * A relative literal read loosely: a resource-type token, `/`, and one URL
 * path segment, its id.
 *
 * @remarks
 * Looser than {@link RELATIVE_REFERENCE}'s id grammar on purpose, and read
 * only for a type that cannot hold identifiers
 * (`resourceTypeCannotHoldIdentifiers`). A record of such a type is named by
 * its server's URL and stored under a minted id, never one derived from the
 * server's, so any id the server serves a read at (one past 64 characters,
 * one with a `_`) names it: the same segment the read kinds claim a
 * `Binary/<id>` URL by (`UrlMatch.id`, anything but `/`, `?` and `#`).
 */
const LOOSE_RELATIVE_REFERENCE = /^([A-Za-z]+)\/([^/?#]+)$/

/** The server's own record a literal names, of a type that cannot hold identifiers. */
interface ServerRecordNamedByUrl {
  readonly resourceType: string
  readonly id: string
}

/**
 * The server's own record of a type that cannot hold identifiers that
 * `literal`, {@link relativise}d against `baseUrl`, names: `None` for any
 * other literal.
 */
const serverRecordNamedByUrlIn = (
  baseUrl: string,
  literal: string
): Option.Option<ServerRecordNamedByUrl> =>
  pipe(
    Option.fromNullable(LOOSE_RELATIVE_REFERENCE.exec(relativise(baseUrl, literal))),
    Option.flatMap(([, resourceType, id]) =>
      resourceType !== undefined &&
      id !== undefined &&
      resourceTypeCannotHoldIdentifiers(resourceType)
        ? Option.some({ resourceType, id })
        : Option.none()
    )
  )

/**
 * The server's absolute URL for its record `id` of `resourceType`,
 * `<baseUrl>/<Type>/<id>`: what a reference or an `Attachment.url` naming a
 * record that cannot hold identifiers is detached to, and, through
 * {@link sourceUrlIfTypeCannotHoldIdentifiers}, the source URL of such a
 * record a read served.
 *
 * @remarks
 * R4 gives such a type (`Binary`, `Provenance`) no `identifier` element, so
 * nothing can name a record of it by a key; the import plan resolves this URL
 * against the source URLs of the import's records, and one naming a record the
 * import does not hold points at the server's record.
 */
const serverUrlOf = (baseUrl: string, { resourceType, id }: ServerRecordNamedByUrl): string =>
  `${serverSystemOf(baseUrl, resourceType)}/${id}`

/**
 * The server's URL for the record a read at `readUrl` served, when its type
 * cannot hold identifiers: the read's URL less its query and fragment,
 * `<base>/<Type>/<id>`, built by {@link serverUrlOf} under the rule a
 * reference to it is detached by ({@link serverRecordNamedByUrlIn}), so the
 * two spell it alike. `None` for a URL that is no read of such a type.
 *
 * @remarks
 * The source URL a decoder gives such a record: detached, it carries neither
 * its id nor its server's base, and it has no identifier, so the read's URL
 * is what names it.
 */
const sourceUrlIfTypeCannotHoldIdentifiers = (readUrl: string): Option.Option<URL> =>
  pipe(
    Option.fromNullable(URL.parse(readUrl)),
    Option.flatMap(({ origin, pathname }) =>
      pipe(
        // The read's last two path segments are `<Type>/<id>`; what is before them is the base.
        Option.fromNullable(/^(.*)\/[A-Za-z]+\/[^/]+$/.exec(pathname)?.[1]),
        Option.map((basePath) => `${origin}${basePath}`),
        Option.flatMap((baseUrl) =>
          Option.map(
            serverRecordNamedByUrlIn(baseUrl, `${origin}${pathname}`),
            (named) => new URL(serverUrlOf(baseUrl, named))
          )
        )
      )
    )
  )

/**
 * A reference whose literal, relativised against `baseUrl`, is a relative
 * `Type/id`, as the logical reference to its target: no literal, `type` the
 * target's type, and `identifier` the target's key, `<baseUrl>/<Type>` and
 * the id as its value. A reference to a record of a type that cannot hold
 * identifiers (`Binary/<id>`, `Provenance/<id>`) instead keeps a literal, the
 * server's absolute URL for the record ({@link serverUrlOf}), its `type` and
 * `identifier` as they were. Every other reference exactly as it is.
 *
 * @remarks
 * The literal is read through {@link relativise}, so a FHIR server's absolute
 * `<baseUrl>/Type/id` detaches exactly as its `Type/id`. A literal that is
 * still not a relative `Type/id` of an R4 resource type once relativised — a
 * `#fragment`, a `urn:uuid:`, a foreign absolute URL, a versioned
 * `Type/id/_history/v`, a search URL, an id past 64 characters, a base that is
 * only a prefix of the server's, a type R4 does not define — is kept in its
 * original spelling, absolute or not, its `identifier` included. A reference
 * with no literal (an identifier-only or display-only one) is kept as the
 * source wrote it.
 *
 * An `identifier` the server had also put on a reference it is turned
 * logical is **replaced** by the target's key: the slot is 0..1, and the key
 * is what names the target now that the literal is gone. A FHIR server may
 * send both on one reference, so this is not a rule only one source needs.
 * The target carries its own identifiers, so the server's are not lost when it
 * was decoded too.
 * `display` and `extension` are kept.
 */
const detachReference =
  (baseUrl: string, urlOf: (url: string) => URL) =>
  (reference: IdentifierAndReference.ReferenceType): IdentifierAndReference.ReferenceType =>
    pipe(
      Option.fromNullable(reference.reference),
      Option.flatMap((literal) =>
        Option.orElse(
          Option.map(
            serverRecordNamedByUrlIn(baseUrl, literal),
            (named): IdentifierAndReference.ReferenceType => ({
              ...reference,
              reference: serverUrlOf(baseUrl, named),
            })
          ),
          () =>
            Option.map(
              serverRecordNamedBy(baseUrl, literal),
              ({ resourceType, id }): IdentifierAndReference.ReferenceType => ({
                ...reference,
                reference: null,
                type: resourceType,
                identifier: IdentifierAndReference.makeIdentifier(
                  urlOf(serverSystemOf(baseUrl, resourceType)),
                  id
                ),
              })
            )
        )
      ),
      Option.getOrElse(() => reference)
    )

/**
 * An `Attachment.url` naming the server's own record of a type that cannot
 * hold identifiers (a `Binary`, as a rule), relative or under `baseUrl`, as
 * the server's absolute URL for it ({@link serverUrlOf}); every other URL
 * exactly as it is.
 */
const detachAttachmentUrl =
  (baseUrl: string) =>
  (url: string): string =>
    Option.match(serverRecordNamedByUrlIn(baseUrl, url), {
      onNone: () => url,
      onSome: (named) => serverUrlOf(baseUrl, named),
    })

/**
 * A record a FHIR server served, detached: the server's id becomes the key
 * identifier in `<base>/<Type>`, and references to the server's own records
 * become logical, or, to a record of a type that cannot hold identifiers, its
 * absolute URL.
 *
 * @param baseUrl - The server's base URL, the `[base]` of its
 *   `[base]/[type]/[id]`
 * @returns A function from one served resource to its detached form, of the
 *   same resource type
 *
 * @remarks
 * For a response kind whose records really were a FHIR server's (a FHIR R4
 * server's reads, carebook's STU3 searchset), as a private step of its
 * `parse`. A decoder that synthesizes its records writes them detached
 * instead, keyed by the identifier it writes first and naming other records
 * with `LogicalReference.makeEncodedReference`.
 *
 * - `id` becomes `null`. When it was set and the type has an `identifier`
 *   element, `{ system: <baseUrl>/<Type>, value: id }` is prepended as
 *   `identifier[0]`, the record's key; every identifier the server wrote is
 *   kept behind it. A record of a type that cannot hold identifiers and a
 *   record with no `id` keep only what they had, so they are keyless unless
 *   the server's own first identifier names them.
 * - Every reference it carries, at any depth (`ResourceReferences.mapReferences`),
 *   is run through {@link detachReference}, and every `Attachment.url`
 *   (`ResourceAttachments.mapUrls`) through {@link detachAttachmentUrl}.
 *
 * There is deliberately no "already keyed?" guard: a server that publishes
 * its own id as an identifier in the same system yields a benign duplicate.
 */
const withServerIdsAsKeys = (baseUrl: string) => {
  const urlOf = memoisedUrlOf()
  const detachOne = detachReference(baseUrl, urlOf)
  const detachUrl = detachAttachmentUrl(baseUrl)
  return <TResource extends FhirResource>(resource: TResource): WithoutId<TResource> => {
    const detached: FhirResource = ResourceAttachments.mapUrls(
      ResourceReferences.mapReferences(resource, detachOne),
      detachUrl
    )
    const { id } = resource
    const keyed: FhirResourceWithoutId =
      id !== null && hasIdentifier(detached)
        ? {
            ...detached,
            id: null,
            identifier: [
              IdentifierAndReference.makeIdentifier(
                urlOf(serverSystemOf(baseUrl, detached.resourceType)),
                id
              ),
              ...detached.identifier,
            ],
          }
        : { ...detached, id: null }
    // Both walks keep `resource`'s shape, so `keyed`
    // is `resource`'s own type, detached; the type system cannot see that
    // through the distributive `WithoutId`.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return keyed as WithoutId<TResource>
  }
}

/**
 * Whether `reference` names its target by the key a server at `baseUrl`
 * gives it, `<baseUrl>/<Type>` and an id, with no literal: what
 * {@link detachReference} makes of a literal naming the server's own record.
 *
 * @remarks
 * The key system is compared as a parsed URL, as it is held, so a base URL
 * written with an upper-case host or a default port names the same system.
 * A reference the server itself wrote with no literal, a `type` and an
 * identifier in exactly that system reads the same, as nothing can tell
 * the two apart once detached.
 */
const namesByServerKey = (
  baseUrl: string,
  reference: IdentifierAndReference.ReferenceType
): boolean =>
  reference.reference === null &&
  reference.type !== null &&
  reference.identifier?.system?.href !== undefined &&
  reference.identifier.system.href === URL.parse(serverSystemOf(baseUrl, reference.type))?.href

/**
 * The id a server at `baseUrl` gave `record`, as {@link withServerIdsAsKeys}
 * keeps it: the value of its identifier in `<baseUrl>/<Type>`, the system
 * compared as a parsed URL. `None` for a record that holds no such key.
 */
const serverIdOf = (baseUrl: string, record: FhirResourceWithoutId): Option.Option<string> => {
  const keySystem = URL.parse(serverSystemOf(baseUrl, record.resourceType))?.href
  return Arr.findFirst(identifiersOf(record), ({ system, value }) =>
    system?.href !== undefined && system.href === keySystem
      ? Option.fromNullable(value)
      : Option.none()
  )
}

/**
 * Whether `literal` is the server URL {@link detachReference} gives a
 * record of a type that cannot hold identifiers, `<baseUrl>/<Type>/<id>`:
 * the one literal under `baseUrl` that detaching keeps and that names a
 * record of the import. Any other literal under `baseUrl` is one detaching
 * could not read, and names nothing.
 */
const namesServerRecordByUrl = (baseUrl: string, literal: string): boolean =>
  Option.isSome(serverRecordNamedByUrlIn(baseUrl, literal))

export {
  namesByServerKey,
  namesServerRecordByUrl,
  serverIdOf,
  sourceUrlIfTypeCannotHoldIdentifiers,
  withServerIdsAsKeys,
}
