/**
 * Narrowing the catalog by tag and publisher, and the tags and publishers a
 * reader can narrow it by, each with how many apps it holds. Pure, so any
 * page showing a catalog can filter it.
 */

import { Array, Option, pipe, Record } from 'effect'

import { type App, type Catalog, type Publisher, Tag } from './app-catalog.ts'

/** What a reader has selected to narrow the catalog by. */
interface SelectedFilters {
  /** Tags an app must carry, every one of them. */
  readonly tags: readonly Tag[]
  /** Publishers an app must come from, any one of them; none selected admits every publisher. */
  readonly publisherIds: readonly Publisher['id'][]
}

/** A tag some app of the catalog carries, and how many do. */
interface TagCount {
  readonly tag: Tag
  readonly appCount: number
}

/** A publisher of some app of the catalog, and how many apps it publishes there. */
interface PublisherCount {
  readonly publisher: Publisher
  readonly appCount: number
}

const carriesTag = (tag: Tag, app: App): boolean => Array.contains(app.tags ?? [], tag)

/**
 * The apps of `catalog` that `selectedFilters` admit, in the catalog's order:
 * those carrying every selected tag and, when any publisher is selected,
 * published by one of them.
 */
const filter = (catalog: Catalog, { tags, publisherIds }: SelectedFilters): Catalog =>
  Array.filter(
    catalog,
    (app) =>
      Array.every(tags, (tag) => carriesTag(tag, app)) &&
      (Array.isEmptyReadonlyArray(publisherIds) || Array.contains(publisherIds, app.publisher.id))
  )

/** The tags the apps of `catalog` carry, in {@link Tag}'s order, each with how many apps carry it. */
const tagsOf = (catalog: Catalog): readonly TagCount[] =>
  Array.filterMap(Tag.literals, (tag) =>
    pipe(
      { tag, appCount: Array.countBy(catalog, (app) => carriesTag(tag, app)) },
      Option.liftPredicate(({ appCount }) => appCount > 0)
    )
  )

/**
 * The publishers of the apps of `catalog`, told apart by `id`, in the order
 * each first appears, each with how many apps it publishes.
 */
const publishersOf = (catalog: Catalog): readonly PublisherCount[] =>
  pipe(
    Array.groupBy(catalog, ({ publisher }) => publisher.id),
    Record.values,
    Array.map((apps) => ({ publisher: Array.headNonEmpty(apps).publisher, appCount: apps.length }))
  )

export { filter, publishersOf, tagsOf }
export type { PublisherCount, SelectedFilters, TagCount }
