import { ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Either, Match, Option, pipe, Schema } from 'effect'

import { type FhirRequest, RequestBody } from '../entities/fhir-exchange.ts'
import * as Interaction from '../entities/interaction.ts'
import * as Refusal from '../entities/refusal.ts'
import * as StoredResource from '../entities/stored-resource.ts'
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
  const [resourceType, second, ...rest] = path.split('/').filter((segment) => segment !== '')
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

/** A `batch` or `transaction` Bundle, as far as the server reads it: each entry's request and resource. */
const SubmittedBundle = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  type: Schema.Literal('batch', 'transaction'),
  entry: Schema.optionalWith(
    Schema.Array(
      Schema.Struct({
        request: Schema.Struct({
          method: Schema.String,
          url: Schema.String,
          ifMatch: Schema.optional(Schema.NullOr(Schema.String)),
        }),
        resource: Schema.optional(Schema.Unknown),
      })
    ),
    { default: () => [] }
  ),
})

/** Each entry of `bundle` as the request it makes. */
const entryRequestsOf = (bundle: typeof SubmittedBundle.Type): readonly FhirRequest[] =>
  bundle.entry.map(({ request, resource }) => ({
    method: request.method,
    target: request.url,
    ifMatch: Option.fromNullable(request.ifMatch),
    body: Option.map(Option.fromNullable(resource), (json) => RequestBody.Json({ json })),
  }))

/** The Bundle `POST`ed to the base: a batch or a transaction of its entries' requests. */
const bundleInteractionOf = (
  body: Option.Option<RequestBody>
): Either.Either<Interaction.Type, Refusal.Type> =>
  Either.flatMap(jsonBodyOf(body), (json) => decodedBody(SubmittedBundle, json)).pipe(
    Either.map((bundle) =>
      bundle.type === 'batch'
        ? Interaction.Batch({ entries: entryRequestsOf(bundle) })
        : Interaction.Transaction({ entries: entryRequestsOf(bundle) })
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

/** An entity tag as `If-Match` names a version: `W/"3"`, or `"3"`. */
const ENTITY_TAG = /^(?:W\/)?"(?<versionId>[^"]*)"$/u

const decodeVersionId = Schema.decodeOption(StoredResource.VersionId)

/** The version `ifMatch` names, or the refusal saying it names none. */
const versionOfIfMatch = (ifMatch: string): Either.Either<StoredResource.VersionId, Refusal.Type> =>
  pipe(
    Option.fromNullable(ENTITY_TAG.exec(ifMatch)?.groups?.['versionId']),
    Option.flatMap(decodeVersionId),
    Either.fromOption(() => Refusal.MalformedIfMatch({ ifMatch }))
  )

/** `PUT <resourceType>/<id>`: its body, that resource; `If-Match`, the version it replaces. */
const updateInteraction = (
  resourceType: ResourceType.Type,
  id: StoredResource.Id,
  request: FhirRequest
): Either.Either<Interaction.Type, Refusal.Type> =>
  Either.all({
    resource: Either.flatMap(jsonBodyOf(request.body), (json) =>
      decodedBody(StoredResource.SubmittedResource, json)
    ).pipe(
      Either.flatMap((resource): Either.Either<StoredResource.IdentifiedResource, Refusal.Type> =>
        resource.resourceType === resourceType && resource.id === id
          ? Either.right({ ...resource, id })
          : Either.left(
              Refusal.AddressMismatch({
                literalReference: `${resourceType}/${id}`,
                resourceType: resource.resourceType,
                id: resource.id ?? null,
              })
            )
      )
    ),
    expectedVersion: Either.transposeMapOption(request.ifMatch, versionOfIfMatch),
  }).pipe(Either.map(Interaction.Update))

/** A search of `resourceType` by `parameters`. */
const searchInteraction = (
  resourceType: ResourceType.Type,
  parameters: URLSearchParams
): Either.Either<Interaction.Type, Refusal.Type> =>
  Either.map(searchQueryOf(resourceType, parameters), (query) => Interaction.Search({ query }))

/** A `POST <Type>/_search`'s parameters: the query's, then its form's. */
const searchParametersWithForm = (
  queryParameters: URLSearchParams,
  body: Option.Option<RequestBody>
): Either.Either<URLSearchParams, Refusal.Type> =>
  Option.match(body, {
    onNone: () => Either.right(queryParameters),
    onSome: RequestBody.$match({
      Form: ({ parameters }) =>
        Either.right(new URLSearchParams([...queryParameters, ...parameters])),
      Json: () =>
        Either.left(
          Refusal.MalformedBody({
            diagnostics: 'A search takes its parameters as application/x-www-form-urlencoded',
          })
        ),
    }),
  })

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
          ? Either.flatMap(searchParametersWithForm(queryParameters, body), (parameters) =>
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

export { interactionOfRequest }
