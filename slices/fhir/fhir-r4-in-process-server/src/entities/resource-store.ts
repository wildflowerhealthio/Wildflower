import { Array as Arr, type DateTime, HashMap, Option } from 'effect'

import * as StoredResource from './stored-resource.ts'

/**
 * Every resource the server holds, keyed by its literal reference.
 *
 * @remarks
 * An immutable value: {@link written} gives a new store and leaves the one it
 * was given alone. A transaction is therefore a fold over a store that is
 * kept only if every entry succeeds, and a store that outlives a reload is a
 * question of where the current value is kept (a ref today, IndexedDB later),
 * not of this type. The map is Effect's `HashMap`, so a write shares every
 * entry it leaves alone rather than copying it.
 *
 * @packageDocumentation
 */

/** Opaque outside this file: only the functions here read or build one. */
interface ResourceStore {
  readonly resourceByLiteralReference: HashMap.HashMap<
    StoredResource.LiteralReference,
    StoredResource.Type
  >
}

/** What a write did to the store: the new store and the resource as now stored. */
interface Written {
  readonly store: ResourceStore
  readonly stored: StoredResource.Type
  /** Whether the write made the resource (`201`) or replaced one (`200`). */
  readonly wasCreated: boolean
}

const empty: ResourceStore = { resourceByLiteralReference: HashMap.empty() }

/** The resource stored at `literalReference`, if one is. */
const get = (
  store: ResourceStore,
  literalReference: StoredResource.LiteralReference
): Option.Option<StoredResource.Type> =>
  HashMap.get(store.resourceByLiteralReference, literalReference)

/** Every stored resource. */
const all = (store: ResourceStore): readonly StoredResource.Type[] =>
  Arr.fromIterable(HashMap.values(store.resourceByLiteralReference))

/** Every stored resource of `resourceType`, in no promised order. */
const ofType = (store: ResourceStore, resourceType: string): readonly StoredResource.Type[] =>
  all(store).filter((resource) => resource.resourceType === resourceType)

/**
 * `store` with `resource` written at `writtenAt`: created at version 1 when
 * nothing is stored at its address, otherwise the stored one's next version.
 */
const written = (
  store: ResourceStore,
  resource: StoredResource.IdentifiedResource,
  writtenAt: DateTime.Utc
): Written => {
  const literalReference = StoredResource.literalReferenceOf(resource)
  const replaced = get(store, literalReference)
  const stored = Option.match(replaced, {
    onNone: () => StoredResource.created(resource, writtenAt),
    onSome: (previous) => StoredResource.updated(previous, resource, writtenAt),
  })
  return {
    store: {
      resourceByLiteralReference: HashMap.set(
        store.resourceByLiteralReference,
        literalReference,
        stored
      ),
    },
    stored,
    wasCreated: Option.isNone(replaced),
  }
}

/**
 * The store seeded with `resources`, each written in order at its own
 * `meta.lastUpdated`, or at `seededAt` when it has none.
 */
const make = (
  resources: readonly StoredResource.IdentifiedResource[],
  seededAt: DateTime.Utc
): ResourceStore =>
  Arr.reduce(resources, empty, (store, resource) => {
    const lastUpdated = Option.getOrElse(
      StoredResource.submittedLastUpdatedOf(resource),
      () => seededAt
    )
    return written(store, resource, lastUpdated).store
  })

export { all, empty, get, make, ofType, type ResourceStore as Type, type Written, written }
