import {
  AppCatalog,
  type PublisherCount,
  type SelectedFilters,
  type TagCount,
} from '@wildflowerhealthio/app-catalog-core-js'
import { TextField } from '@wildflowerhealthio/react-tundraish'
import { Array } from 'effect'
import { type JSX, useId, useState } from 'react'

import { useFiltersOpen } from './-filters-open.tsx'
import styles from './-search-controls.module.css'

/** Props for {@link FilterChip}. */
interface FilterChipProps {
  readonly label: string
  /** How many apps of the catalog the chip's choice holds. */
  readonly appCount: number
  readonly selected: boolean
  readonly toggle: () => void
}

/**
 * One choice to narrow the list by: a button, pressed while selected,
 * showing its label and app count. A screen reader hears one hidden phrase
 * instead, "Fitness, 3 apps": hidden pieces beside visible ones read with
 * stray spaces ("Fitness , 3 apps") in Chromium.
 */
const FilterChip = ({ label, appCount, selected, toggle }: FilterChipProps): JSX.Element => (
  <button
    type="button"
    className={styles['search-controls__chip']}
    aria-pressed={selected}
    onClick={toggle}
  >
    <span aria-hidden="true">{label}</span>
    <span aria-hidden="true" className={styles['search-controls__chip-count']}>
      {appCount}
    </span>
    <span className="sr-only">{`${label}, ${appCount} ${appCount === 1 ? 'app' : 'apps'}`}</span>
  </button>
)

/** Props for {@link SearchControls}. */
interface SearchControlsProps {
  /** The words searched for, as the URL holds them. */
  readonly query: string
  /** The tags offered, with their app counts. */
  readonly tagCounts: readonly TagCount[]
  /** The publishers offered, with their app counts. */
  readonly publisherCounts: readonly PublisherCount[]
  readonly selectedFilters: SelectedFilters
  readonly changeQuery: (typedQuery: string) => void
  readonly toggleTag: (tag: AppCatalog.Tag) => void
  readonly togglePublisher: (publisherId: AppCatalog.Publisher['id']) => void
}

/**
 * The search field over the tag and publisher chips, which a phone keeps
 * behind a Filter button that says how many are on, so the apps are in sight
 * from the start; a wider screen always shows them.
 *
 * The field shows what was typed rather than the URL's `query`, which
 * catches up a moment later; an input bound to the URL alone would lose
 * its caret on every key. It takes the URL's `query` whenever that changes:
 * after typing, that is what was typed; after Clear or Back, it is not.
 */
function SearchControls({
  query,
  tagCounts,
  publisherCounts,
  selectedFilters,
  changeQuery,
  toggleTag,
  togglePublisher,
}: SearchControlsProps): JSX.Element {
  const [typedQuery, setTypedQuery] = useState(query)
  const [lastSeenQuery, setLastSeenQuery] = useState(query)
  const { filtersOpen, toggleFilters } = useFiltersOpen()
  const filtersDomId = useId()
  const selectedCount = selectedFilters.tags.length + selectedFilters.publisherIds.length
  if (query !== lastSeenQuery) {
    setLastSeenQuery(query)
    setTypedQuery(query)
  }
  return (
    <search className={styles['search-controls']}>
      <TextField
        label="Search"
        type="search"
        value={typedQuery}
        onChange={(nextTypedQuery) => {
          setTypedQuery(nextTypedQuery)
          changeQuery(nextTypedQuery)
        }}
      />
      <button
        type="button"
        className={`button-2 outline ${styles['search-controls__filter-toggle']}`}
        aria-expanded={filtersOpen}
        aria-controls={filtersDomId}
        onClick={toggleFilters}
      >
        {selectedCount === 0 ? 'Filter' : `Filter (${selectedCount} on)`}
      </button>
      <div id={filtersDomId} className={styles['search-controls__filters']} data-open={filtersOpen}>
        <fieldset className={styles['search-controls__chips']}>
          <legend className={styles['search-controls__legend']}>Tags</legend>
          {tagCounts.map(({ tag, appCount }) => (
            <FilterChip
              key={tag}
              label={AppCatalog.TAG_LABELS[tag]}
              appCount={appCount}
              selected={Array.contains(selectedFilters.tags, tag)}
              toggle={() => {
                toggleTag(tag)
              }}
            />
          ))}
        </fieldset>
        <fieldset className={styles['search-controls__chips']}>
          <legend className={styles['search-controls__legend']}>Publishers</legend>
          {publisherCounts.map(({ publisher, appCount }) => (
            <FilterChip
              key={publisher.id}
              label={publisher.name}
              appCount={appCount}
              selected={Array.contains(selectedFilters.publisherIds, publisher.id)}
              toggle={() => {
                togglePublisher(publisher.id)
              }}
            />
          ))}
        </fieldset>
      </div>
    </search>
  )
}

export { SearchControls }
