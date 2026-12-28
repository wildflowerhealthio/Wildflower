import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  anyCatalog,
  appWith,
  growthChart,
  smartHealthIt,
  wildflowerHealth,
} from './catalog-arbitraries.test-helpers.ts'
import { filter, publishersOf, tagsOf } from './index.ts'

/** Tagged pediatrics and charts, from SMART Health IT. */
const growth = growthChart

/** Tagged fitness and charts, from Wildflower Health. */
const liftLog = appWith({
  id: '2d9e8f7a-6b5c-4d3e-8f1a-0b9c8d7e6f5a',
  name: 'Lift Log',
  tags: ['fitness', 'charts'],
  publisher: wildflowerHealth,
})

/** Tagged vitals, listed twice, from Wildflower Health. */
const heartRate = appWith({
  id: '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d',
  name: 'Heart Rate',
  tags: ['vitals', 'vitals'],
  publisher: wildflowerHealth,
})

/** No tags, from SMART Health IT. */
const untagged = appWith({
  id: '9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
  name: 'Untagged',
  tags: undefined,
})

const catalog = [growth, liftLog, heartRate, untagged]

describe('filter', () => {
  it('should keep the whole catalog when nothing is selected', () => {
    fc.assert(
      fc.property(anyCatalog, (anyApps) => {
        expect(filter(anyApps, { tags: [], publisherIds: [] })).toEqual(anyApps)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should keep the apps carrying every selected tag', () => {
    expect([
      filter(catalog, { tags: ['charts'], publisherIds: [] }),
      filter(catalog, { tags: ['charts', 'fitness'], publisherIds: [] }),
      filter(catalog, { tags: ['pediatrics', 'fitness'], publisherIds: [] }),
    ]).toEqual([[growth, liftLog], [liftLog], []])
  })

  it('should keep the apps from any one of the selected publishers', () => {
    expect([
      filter(catalog, { tags: [], publisherIds: [wildflowerHealth.id] }),
      filter(catalog, { tags: [], publisherIds: [wildflowerHealth.id, smartHealthIt.id] }),
    ]).toEqual([
      [liftLog, heartRate],
      [growth, liftLog, heartRate, untagged],
    ])
  })

  it('should keep the apps both the tags and the publishers admit', () => {
    expect(filter(catalog, { tags: ['charts'], publisherIds: [smartHealthIt.id] })).toEqual([
      growth,
    ])
  })
})

describe('tagsOf', () => {
  it("should count each app carrying a tag once, in Tag's order, leaving out tags no app carries", () => {
    expect(tagsOf(catalog)).toEqual([
      { tag: 'vitals', appCount: 1 },
      { tag: 'charts', appCount: 2 },
      { tag: 'fitness', appCount: 1 },
      { tag: 'pediatrics', appCount: 1 },
    ])
  })
})

describe('publishersOf', () => {
  it('should count the apps of each publisher, in the order each first appears', () => {
    expect(publishersOf(catalog)).toEqual([
      { publisher: smartHealthIt, appCount: 2 },
      { publisher: wildflowerHealth, appCount: 2 },
    ])
  })
})
