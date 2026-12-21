import { Schema } from 'effect'

/**
 * `TResource` with no `id`, distributed over a union so each variant keeps
 * its own `resourceType`: a resource that carries no server's id, because no
 * server has stored it or because it was detached from the one that did.
 * FHIR's logical id only means something within the server that assigned it.
 */
export type WithoutId<TResource extends { readonly id: string | null }> = TResource extends unknown
  ? TResource & { readonly id: null }
  : never

const hasNoId = <TResource extends { readonly id: string | null }>(
  resource: TResource
): resource is WithoutId<TResource> => resource.id === null

/**
 * Narrows a resource schema to a resource with no `id`: what `schema`
 * decodes, failing one that carries an `id`.
 *
 * @remarks
 * For a caller that writes resources as wire with no `id` (an importer's
 * decoder): a wire that does carry one was written as a stored resource by
 * mistake, and fails the decode.
 */
export const withForbiddenId = <TResource extends { readonly id: string | null }, TEncoded>(
  schema: Schema.Schema<TResource, TEncoded>
): Schema.Schema<WithoutId<TResource>, TEncoded> =>
  schema.pipe(Schema.filter(hasNoId, { message: () => 'expected a resource with no id' }))
