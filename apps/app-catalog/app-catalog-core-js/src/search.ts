/**
 * Finding apps in the catalog by what a reader types. Pure, so any page
 * showing a catalog can search it.
 */

import { Array, pipe, String } from 'effect'

import { type App, type Catalog, TAG_LABELS } from './app-catalog.ts'

/** `text` with case and accents folded away, so `Café` and `cafe` read the same. */
const foldedOf = (text: string): string =>
  pipe(text, String.normalize('NFD'), String.replace(/\p{M}/gu, ''), String.toLowerCase)

/**
 * What a search reads of `app`, folded: its name, both descriptions, its
 * tags' labels and its publisher's name.
 */
const searchedTextsOf = (app: App): readonly string[] =>
  Array.map(
    [
      app.name,
      app.descriptionShort,
      app.description,
      ...Array.map(app.tags ?? [], (tag) => TAG_LABELS[tag]),
      app.publisher.name,
    ],
    foldedOf
  )

/** The whitespace-separated words of `query`, folded. */
const termsOf = (query: string): readonly string[] =>
  pipe(query, foldedOf, String.split(/\s+/), Array.filter(String.isNonEmpty))

/**
 * The apps of `catalog` that `query` finds, in the catalog's order. Every
 * word of the query must appear, ignoring case and accents, in the app's
 * name, either description, a tag's label or its publisher's name; a query
 * of no words finds the whole catalog.
 */
const search = (catalog: Catalog, query: string): Catalog => {
  const terms = termsOf(query)
  return Array.filter(catalog, (app) => {
    const searchedTexts = searchedTextsOf(app)
    return Array.every(terms, (term) => Array.some(searchedTexts, String.includes(term)))
  })
}

export { search }
