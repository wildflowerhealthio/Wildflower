import { describe, expect, it } from 'vite-plus/test'

import { allRecordings, replay } from './hfs-recording.test-helpers.ts'

const REFUSED_RATHER_THAN_IGNORED =
  'HFS ignores what it does not know and finds more than was asked for, which hides a misspelt search'

/**
 * The exchanges, as `<recording> / <name>`, that this server answers unlike
 * HFS on purpose, each with why. Any other difference is a fault in this
 * server.
 */
const DELIBERATE_DIFFERENCES: ReadonlyMap<string, string> = new Map([
  ['batch / a search by a parameter the type lacks', REFUSED_RATHER_THAN_IGNORED],
  ['search-filters / a parameter the type lacks', REFUSED_RATHER_THAN_IGNORED],
  ['search-order-and-pages / by a parameter the type lacks', REFUSED_RATHER_THAN_IGNORED],
  ['search-order-and-pages / a count that is no number', REFUSED_RATHER_THAN_IGNORED],
  [
    'search-filters / by query and form',
    "HFS drops the address's parameters, so a search kept to one patient there finds everyone's",
  ],
  ['search-filters / a modifier', 'this server has no modifiers, and refuses one'],
  [
    'batch / a read of a type R4 lacks',
    'HFS codes the 404 not-found in a batch and not-supported alone; this server has one code',
  ],
])

describe.each([...allRecordings])('HFS recording %s', (recordingName, recording) => {
  const replayed = replay(recording)

  it.each(recording.exchanges.map(({ name }, index) => ({ name, index })))(
    '$name',
    async ({ name, index }) => {
      const { hfsAnswer, ownAnswer } = (await replayed)[index] ?? {}

      if (DELIBERATE_DIFFERENCES.has(`${recordingName} / ${name}`)) {
        expect(ownAnswer).not.toEqual(hfsAnswer)
      } else {
        expect(ownAnswer).toEqual(hfsAnswer)
      }
    }
  )
})

describe('DELIBERATE_DIFFERENCES', () => {
  it('names only recorded exchanges', () => {
    const recorded = [...allRecordings].flatMap(([recordingName, { exchanges }]) =>
      exchanges.map(({ name }) => `${recordingName} / ${name}`)
    )
    expect(recorded).toEqual(expect.arrayContaining([...DELIBERATE_DIFFERENCES.keys()]))
  })
})
