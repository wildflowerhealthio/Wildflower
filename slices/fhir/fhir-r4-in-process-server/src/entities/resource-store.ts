import type { DateTime, Option } from 'effect'

import type * as StoredResource from './stored-resource.ts'

/**
 * Every resource the server holds, keyed by its literal reference.
 *
 * @remarks
 * An immutable value: {@link written} gives a new store and leaves the one it
 * was given alone. A transaction is therefore a fold over a store that is
 * kept only if every entry succeeds, and a store that outlives a reload is a
 * question of where the current value is kept (a ref today, IndexedDB later),
 * not of this type.
 *
 * @packageDocumentation
 */

/** Opaque outside this file: only the functions here read or build one. */
interface ResourceStore {
  readonly resourceByLiteralReference: ReadonlyMap<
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

declare const empty: ResourceStore

/** The resource stored at `literalReference`, if one is. */
declare const get: (
  store: ResourceStore,
  literalReference: StoredResource.LiteralReference
) => Option.Option<StoredResource.Type>

/** Every stored resource of `resourceType`, in no promised order. */
declare const ofType: (store: ResourceStore, resourceType: string) => readonly StoredResource.Type[]

/** Every stored resource. */
declare const all: (store: ResourceStore) => readonly StoredResource.Type[]

/**
 * `store` with `resource` written at `writtenAt`: created at version 1 when
 * nothing is stored at its address, otherwise the stored one's next version.
 */
declare const written: (
  store: ResourceStore,
  resource: StoredResource.IdentifiedResource,
  writtenAt: DateTime.Utc
) => Written

export { all, empty, get, ofType, type ResourceStore as Type, type Written, written }
