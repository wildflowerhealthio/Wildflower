import { Predicate } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { allRecordings, replay } from './hfs-recording.test-helpers.ts'

/** An exchange this server answers unlike HFS on purpose: why, and how it does answer. */
interface DeliberateDifference {
  readonly why: string
  readonly ownStatus: number
  /** The code of every issue in the answer, a Bundle's entries' among them. */
  readonly ownIssueCodes: readonly string[]
}

const REFUSED_RATHER_THAN_IGNORED =
  'HFS ignores what it does not know and finds more than was asked for, which hides a misspelt search'

/** The deliberate differences, by `<recording> / <exchange>`. Any other difference is a fault in this server. */
const DELIBERATE_DIFFERENCES: Readonly<Record<string, DeliberateDifference>> = {
  'batch / a search by a parameter the type lacks': {
    why: REFUSED_RATHER_THAN_IGNORED,
    ownStatus: 200,
    ownIssueCodes: ['not-supported'],
  },
  'search-filters / a parameter the type lacks': {
    why: REFUSED_RATHER_THAN_IGNORED,
    ownStatus: 400,
    ownIssueCodes: ['not-supported'],
  },
  'search-order-and-pages / by a parameter the type lacks': {
    why: REFUSED_RATHER_THAN_IGNORED,
    ownStatus: 400,
    ownIssueCodes: ['not-supported'],
  },
  'search-order-and-pages / a count that is no number': {
    why: REFUSED_RATHER_THAN_IGNORED,
    ownStatus: 400,
    ownIssueCodes: ['invalid'],
  },
  'search-filters / by query and form': {
    why: "HFS drops the address's parameters, so a search kept to one patient there finds everyone's",
    ownStatus: 400,
    ownIssueCodes: ['invalid'],
  },
  'search-filters / a modifier': {
    why: 'this server has no modifiers, and refuses one',
    ownStatus: 400,
    ownIssueCodes: ['not-supported'],
  },
  'search-reference-identifier / by identifier': {
    why: 'this server has no modifiers, and refuses one',
    ownStatus: 400,
    ownIssueCodes: ['not-supported'],
  },
  'search-reference-identifier / by identifier with no system': {
    why: 'this server has no modifiers, and refuses one',
    ownStatus: 400,
    ownIssueCodes: ['not-supported'],
  },
  'search-reference-identifier / by identifier that names nothing': {
    why: 'this server has no modifiers, and refuses one',
    ownStatus: 400,
    ownIssueCodes: ['not-supported'],
  },
  'search-reference-identifier / by subject identifier, which no fill holds': {
    why: 'this server has no modifiers, and refuses one',
    ownStatus: 400,
    ownIssueCodes: ['not-supported'],
  },
  'batch / a read of a type R4 lacks': {
    why: 'HFS codes the 404 not-found in a batch and not-supported alone; this server has one code',
    ownStatus: 200,
    ownIssueCodes: ['not-supported'],
  },
  'batch / a version conflict': {
    why: 'HFS words this issue in diagnostics and every other in details; this server uses details for all',
    ownStatus: 200,
    ownIssueCodes: ['conflict'],
  },
}

/** The `code` of every issue at any depth of `json`. */
const issueCodesIn = (json: unknown): readonly unknown[] => {
  if (Array.isArray(json)) return json.flatMap(issueCodesIn)
  if (!Predicate.isRecord(json)) return []
  return 'severity' in json ? [json['code']] : Object.values(json).flatMap(issueCodesIn)
}

describe.each([...allRecordings])('HFS recording %s', (recordingName, recording) => {
  const replayed = replay(recording)

  it.each(recording.exchanges.map(({ name }, index) => ({ name, index })))(
    '$name',
    async ({ name, index }) => {
      const { hfsAnswer, ownAnswer } = (await replayed)[index] ?? {}

      const deliberate = DELIBERATE_DIFFERENCES[`${recordingName} / ${name}`]

      if (deliberate === undefined) {
        expect(ownAnswer).toEqual(hfsAnswer)
      } else {
        const { ownStatus, ownIssueCodes } = deliberate
        expect(ownAnswer).not.toEqual(hfsAnswer)
        expect({
          ownStatus: ownAnswer?.status,
          ownIssueCodes: issueCodesIn(ownAnswer?.body),
        }).toEqual({ ownStatus, ownIssueCodes })
      }
    }
  )
})

describe('DELIBERATE_DIFFERENCES', () => {
  it('names only recorded exchanges', () => {
    const recorded = [...allRecordings].flatMap(([recordingName, { exchanges }]) =>
      exchanges.map(({ name }) => `${recordingName} / ${name}`)
    )
    expect(recorded).toEqual(expect.arrayContaining(Object.keys(DELIBERATE_DIFFERENCES)))
  })
})
