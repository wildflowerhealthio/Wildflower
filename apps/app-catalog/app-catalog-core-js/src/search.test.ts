import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { anyApp, anyCatalog, appWith, growthChart } from './catalog-arbitraries.test-helpers.ts'
import { search } from './index.ts'

/** A query a reader might type: words, stray spaces, anything at all. */
const anyQuery = fc.oneof(
  fc.string(),
  fc.array(fc.string({ minLength: 1 })).map((parts) => parts.join(' '))
)

/** A letter of a word, plain, and as written: with an accent or without. */
const letter = fc
  .tuple(
    fc.constantFrom('a', 'c', 'e', 'i', 'n', 'o', 'u', 'y', 'A', 'C', 'E', 'I', 'N', 'O', 'U', 'Y'),
    fc.constantFrom('', '\u0300', '\u0301', '\u0302', '\u0308', '\u0327')
  )
  .map(([plain, accent]) => ({ plain, written: `${plain}${accent}`.normalize('NFC') }))

/** A name of one to four words, as written and with its accents left off. */
const accentedName = fc
  .array(fc.array(letter, { minLength: 3, maxLength: 8 }), { minLength: 1, maxLength: 4 })
  .map((words) => ({
    written: words.map((letters) => letters.map(({ written }) => written).join('')).join(' '),
    plain: words.map((letters) => letters.map(({ plain }) => plain).join('')).join(' '),
  }))

describe('search', () => {
  it('should find only apps of the catalog, in the catalog order', () => {
    fc.assert(
      fc.property(anyCatalog, anyQuery, (catalog, query) => {
        const found = search(catalog, query)
        expect(found).toEqual(catalog.filter((app) => found.includes(app)))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should find the whole catalog, in order, for a query of no words', () => {
    fc.assert(
      fc.property(anyCatalog, fc.stringMatching(/^\s*$/), (catalog, blankQuery) => {
        expect(search(catalog, blankQuery)).toEqual(catalog)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should find an app by any word of its name, in any case', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(anyApp, { minLength: 1, maxLength: 8, selector: ({ id }) => id }),
        fc.nat(),
        fc.nat(),
        fc.boolean(),
        (catalog, appIndex, wordIndex, upperCase) => {
          const app = catalog[appIndex % catalog.length]
          const nameWords = app.name.split(' ')
          const nameWord = nameWords[wordIndex % nameWords.length]
          const query = upperCase ? nameWord.toUpperCase() : nameWord.toLowerCase()
          expect(search(catalog, query)).toContain(app)
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should find an app by its name with the accents left off, in any case', () => {
    fc.assert(
      fc.property(anyCatalog, accentedName, fc.boolean(), (others, name, upperCase) => {
        const app = appWith({ id: 'c4b3a291-8f7e-4d6c-9b5a-4f3e2d1c0b9a', name: name.written })
        const query = upperCase ? name.plain.toUpperCase() : name.plain.toLowerCase()
        expect(search([...others, app], query)).toContain(app)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should find an app by every word of its name, in any order', () => {
    fc.assert(
      fc.property(
        anyCatalog,
        anyApp.chain((app) => {
          const nameWords = app.name.split(' ')
          return fc
            .shuffledSubarray(nameWords, {
              minLength: nameWords.length,
              maxLength: nameWords.length,
            })
            .map((shuffledWords) => ({ app, query: shuffledWords.join(' ') }))
        }),
        (others, { app, query }) => {
          expect(search([...others, app], query)).toContain(app)
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should ignore accents in the app and in the query', () => {
    const cafe = appWith({ name: 'Café Crème' })
    expect([
      search([cafe], 'cafe creme'),
      search([appWith({ name: 'Cafe Creme' })], 'CAFÉ'),
    ]).toEqual([[cafe], [appWith({ name: 'Cafe Creme' })]])
  })

  it('should read both descriptions, the tag labels and the publisher name', () => {
    expect(
      ['standard curves', 'growth curves', "children's", 'charts over time', 'smart health it'].map(
        (query) => search([growthChart], query)
      )
    ).toEqual([[growthChart], [growthChart], [growthChart], [growthChart], [growthChart]])
  })

  it('should find an app only when every word of the query matches it', () => {
    const fitnessApp = appWith({
      id: '2d9e8f7a-6b5c-4d3e-8f1a-0b9c8d7e6f5a',
      name: 'Lift Log',
      description: 'Records each set of a workout as it is lifted.',
      descriptionShort: 'Workouts, set by set.',
      tags: ['fitness'],
    })
    const catalog = [growthChart, fitnessApp]
    expect([
      search(catalog, 'growth'),
      search(catalog, 'growth fitness'),
      search(catalog, 'lift fitness'),
    ]).toEqual([[growthChart], [], [fitnessApp]])
  })
})
