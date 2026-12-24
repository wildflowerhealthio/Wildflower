import { ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Either, Match, Option, pipe, Predicate, Schema, Struct } from 'effect'

import { type FhirRequest, pathSegmentsOf, RequestBody } from '../entities/fhir-exchange.ts'
import * as Interaction from '../entities/interaction.ts'
import * as Refusal from '../entities/refusal.ts'
import * as StoredResource from '../entities/stored-resource.ts'
import * as SubmittedBundle from '../entities/submitted-bundle.ts'
import { searchQueryOf } from './search.ts'

/**
 * Which interaction a request is: the server's routing table.
 *
 * @packageDocumentation
 */

/** What a target's path names under the FHIR base (R4 § http.html#general). */
type Address = Data.TaggedEnum<{
  /** The base itself, where a Bundle is `POST`ed. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Base: Record<never, never>
  /** `<Type>`: where a resource is created and a type is searched. */
  Type: { readonly resourceType: ResourceType.Type }
  /** `<Type>/_search`: where a type is searched by form. */
  TypeSearch: { readonly resourceType: ResourceType.Type }
  /** `<Type>/<id>`: where a resource is read and updated. */
  Instance: { readonly resourceType: ResourceType.Type; readonly id: StoredResource.Id }
}>

const Address = Data.taggedEnum<Address>()

/** The path segment that searches a type by form. */
const SEARCH_SEGMENT = '_search'

const decodeId = Schema.decodeOption(StoredResource.Id)

/** What `path` names, or `None` for a type R4 lacks or a path no interaction has. */
const addressOf = (path: string): Option.Option<Address> => {
  const [resourceType, second, ...rest] = pathSegmentsOf(path)
  if (resourceType === undefined) return Option.some(Address.Base())
  if (!ResourceType.is(resourceType) || Arr.isNonEmptyReadonlyArray(rest)) return Option.none()
  if (second === undefined) return Option.some(Address.Type({ resourceType }))
  if (second === SEARCH_SEGMENT) return Option.some(Address.TypeSearch({ resourceType }))
  return Option.map(decodeId(second), (id) => Address.Instance({ resourceType, id }))
}

/** The JSON `body` carries, or the refusal saying the interaction takes one. */
const jsonBodyOf = (body: Option.Option<RequestBody>): Either.Either<unknown, Refusal.Type> =>
  pipe(
    body,
    Option.filter(RequestBody.$is('Json')),
    Option.map(({ json }) => json),
    Either.fromOption(() =>
      Refusal.MalformedBody({ diagnostics: 'The interaction takes a JSON resource or Bundle' })
    )
  )

/** `json` decoded by `schema`, or the refusal carrying why it does not decode. */
const decodedBody = <A, I>(
  schema: Schema.Schema<A, I>,
  json: unknown
): Either.Either<A, Refusal.Type> =>
  Either.mapLeft(Schema.decodeUnknownEither(schema)(json), (error) =>
    Refusal.MalformedBody({ diagnostics: error.message })
  )

/** The Bundle `POST`ed to the base: a batch or a transaction of its entries' requests. */
const bundleInteractionOf = (
  body: Option.Option<RequestBody>
): Either.Either<Interaction.Type, Refusal.Type> =>
  Either.flatMap(jsonBodyOf(body), (json) => decodedBody(SubmittedBundle.Schema, json)).pipe(
    Either.map((bundle) =>
      bundle.type === 'batch'
        ? Interaction.Batch({ entries: SubmittedBundle.entryRequestsOf(bundle) })
        : Interaction.Transaction({
            entries: Arr.zipWith(
              SubmittedBundle.entryRequestsOf(bundle),
              bundle.entry,
              (entryRequest, { fullUrl }) => ({
                request: entryRequest,
                fullUrl: Option.fromNullable(fullUrl),
              })
            ),
          })
    )
  )

/** `POST <resourceType>`: its body, a resource of that type. */
const createInteraction = (
  resourceType: ResourceType.Type,
  body: Option.Option<RequestBody>
): Either.Either<Interaction.Type, Refusal.Type> =>
  Either.flatMap(jsonBodyOf(body), (json) =>
    decodedBody(StoredResource.SubmittedResource, json)
  ).pipe(
    Either.filterOrLeft(
      (resource) => resource.resourceType === resourceType,
      (resource) =>
        Refusal.MalformedBody({
          diagnostics: `The body is a ${resource.resourceType}, not the ${resourceType} it was sent to create`,
        })
    ),
    Either.map((resource) => Interaction.Create({ resource }))
  )

/** The entity tag that any stored version matches (RFC 9110 § 13.1.1). */
const ANY_ENTITY_TAG = '*'

/** Which stored version `ifMatch` names, or the refusal saying it names none. */
const expectedVersionOf = (
  ifMatch: string
): Either.Either<Interaction.ExpectedVersion, Refusal.Type> =>
  ifMatch === ANY_ENTITY_TAG
    ? Either.right(Interaction.ExpectedVersion.AnyStored())
    : Option.match(StoredResource.versionIdOfEntityTag(ifMatch), {
        onNone: () => Either.left(Refusal.MalformedIfMatch({ ifMatch })),
        onSome: (versionId) => Either.right(Interaction.ExpectedVersion.Exactly({ versionId })),
      })

/**
 * `PUT <resourceType>/<id>`: its body, that resource, which may leave its id
 * to the address; `If-Match`, the version it replaces.
 */
const updateInteraction = (
  resourceType: ResourceType.Type,
  id: StoredResource.Id,
  request: FhirRequest
): Either.Either<Interaction.Type, Refusal.Type> =>
  Either.all({
    resource: Either.flatMap(jsonBodyOf(request.body), (json) =>
      decodedBody(StoredResource.SubmittedResource, json)
    ).pipe(
      Either.flatMap((resource): Either.Either<StoredResource.IdentifiedResource, Refusal.Type> => {
        const { id: bodyId = id } = resource
        return resource.resourceType === resourceType && bodyId === id
          ? Either.right({ ...resource, id })
          : Either.left(
              Refusal.AddressMismatch({
                literalReference: `${resourceType}/${id}`,
                resourceType: resource.resourceType,
                id: bodyId,
              })
            )
      })
    ),
    expectedVersion: Either.transposeMapOption(request.ifMatch, expectedVersionOf),
  }).pipe(Either.map(Interaction.Update))

/** A search of `resourceType` by `parameters`. */
const searchInteraction = (
  resourceType: ResourceType.Type,
  parameters: URLSearchParams
): Either.Either<Interaction.Type, Refusal.Type> =>
  Either.map(searchQueryOf(resourceType, parameters), (query) => Interaction.Search({ query }))

/**
 * A `POST <Type>/_search`'s parameters: its form's. One whose address has
 * parameters too is refused, because HFS drops those and answers the form
 * alone, so that a search kept to one patient in its address finds everyone's
 * resources.
 */
const formSearchParametersOf = (
  queryParameters: URLSearchParams,
  body: Option.Option<RequestBody>
): Either.Either<URLSearchParams, Refusal.Type> => {
  if (queryParameters.size > 0) {
    return Either.left(
      Refusal.MalformedBody({
        diagnostics: 'A search by form takes every parameter in the form, and none in its address',
      })
    )
  }
  return Option.match(body, {
    onNone: () => Either.right(new URLSearchParams()),
    onSome: RequestBody.$match({
      Form: ({ parameters }) => Either.right(parameters),
      Json: () =>
        Either.left(
          Refusal.MalformedBody({
            diagnostics: 'A search takes its parameters as application/x-www-form-urlencoded',
          })
        ),
    }),
  })
}

/** `target` split at its first `?`: the path, and the query's parameters. */
const pathAndQueryOf = (
  target: string
): { readonly path: string; readonly queryParameters: URLSearchParams } => {
  const [path = '', ...query] = target.split('?')
  return { path, queryParameters: new URLSearchParams(query.join('?')) }
}

/**
 * The interaction `request`'s method, target and body name, or why it names
 * none: a method or target the server lacks, a body that is not what the
 * interaction takes, a search parameter the type lacks.
 */
const interactionOfRequest = (
  request: FhirRequest
): Either.Either<Interaction.Type, Refusal.Type> => {
  const { method, target, body } = request
  const { path, queryParameters } = pathAndQueryOf(target)
  const unsupportedMethod = Either.left(Refusal.UnsupportedMethod({ method, target }))
  return Option.match(addressOf(path), {
    onNone: () => Either.left(Refusal.UnknownTarget({ method, target })),
    onSome: Address.$match({
      Base: () => (method === 'POST' ? bundleInteractionOf(body) : unsupportedMethod),
      Type: ({ resourceType }) =>
        Match.value(method).pipe(
          Match.when('GET', () => searchInteraction(resourceType, queryParameters)),
          Match.when('POST', () => createInteraction(resourceType, body)),
          Match.orElse(() => unsupportedMethod)
        ),
      TypeSearch: ({ resourceType }) =>
        method === 'POST'
          ? Either.flatMap(formSearchParametersOf(queryParameters, body), (parameters) =>
              searchInteraction(resourceType, parameters)
            )
          : unsupportedMethod,
      Instance: ({ resourceType, id }) =>
        Match.value(method).pipe(
          Match.when('GET', () =>
            Either.right(Interaction.Read({ literalReference: `${resourceType}/${id}` }))
          ),
          Match.when('PUT', () => updateInteraction(resourceType, id, request)),
          Match.orElse(() => unsupportedMethod)
        ),
    }),
  })
}

/**
 * `body`, an update's, with no id of its own: HFS writes a Bundle's `PUT` at
 * its url whatever id its resource has, where it refuses one sent alone.
 */
const withoutId: (body: RequestBody) => RequestBody = RequestBody.$match({
  Form: (form): RequestBody => form,
  Json: ({ json }) =>
    RequestBody.Json({ json: Predicate.isRecord(json) ? Struct.omit(json, 'id') : json }),
})

/** The interaction a Bundle's entry makes with `request`, or why it makes none. */
const interactionOfBundleEntry = (
  request: FhirRequest
): Either.Either<Interaction.Type, Refusal.Type> => {
  if (Arr.isEmptyReadonlyArray(pathSegmentsOf(request.target))) {
    return Either.left(Refusal.UnaddressedEntry())
  }
  return interactionOfRequest(
    request.method === 'PUT' ? { ...request, body: Option.map(request.body, withoutId) } : request
  )
}

export { interactionOfBundleEntry, interactionOfRequest }
