import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { DecodeDiagnosticQuestion } from './index.ts'

const question = DecodeDiagnosticQuestion.make({
  id: 'test/dates-are-written-one-way',
  asks: 'How are dates written?',
  tells: 'Whether the decode reads every date.',
  expecting: { only: ['date alone', 'instant in UTC'], reviewerNote: 'Some dates were misread.' },
})

const answeredWith = (
  counts: readonly (readonly [string, number])[]
): DecodeDiagnosticQuestion.Answered =>
  DecodeDiagnosticQuestion.ask(
    DecodeDiagnosticQuestion.answerable(question, () => new Map(counts)),
    null
  )

const wordsArbitrary = fc.array(fc.constantFrom('date alone', 'instant in UTC', 'no zone'))

describe('DecodeDiagnosticQuestion.countYesOrNo', () => {
  it('counts the things that pass under yes and the rest under no, yes first, leaving out a word nothing fell under', () => {
    expect([
      DecodeDiagnosticQuestion.countYesOrNo([3, 8, 1, 9], (n) => n > 2),
      DecodeDiagnosticQuestion.countYesOrNo([3, 8], (n) => n > 2),
      DecodeDiagnosticQuestion.countYesOrNo([1], (n) => n > 2),
      DecodeDiagnosticQuestion.countYesOrNo([], (n: number) => n > 2),
    ]).toEqual([
      new Map([
        ['yes', 3],
        ['no', 1],
      ]),
      new Map([['yes', 2]]),
      new Map([['no', 1]]),
      new Map(),
    ])
  })
})

describe('DecodeDiagnosticQuestion.countByWord', () => {
  it('counts each word in the order it first appears, even a word that reads as a number', () => {
    expect([...DecodeDiagnosticQuestion.countByWord(['b', 'a', 'b', '7'], (word) => word)]).toEqual(
      [
        ['b', 2],
        ['a', 1],
        ['7', 1],
      ]
    )
  })

  it('property: the counts add up to the things looked at, and every count is above zero', () => {
    fc.assert(
      fc.property(wordsArbitrary, (words) => {
        const counts = [...DecodeDiagnosticQuestion.countByWord(words, (word) => word).values()]
        expect({
          total: counts.reduce((sum, count) => sum + count, 0),
          allAboveZero: counts.every((count) => count > 0),
        }).toEqual({ total: words.length, allAboveZero: true })
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('DecodeDiagnosticQuestion.sumById', () => {
  const other = DecodeDiagnosticQuestion.ask(
    DecodeDiagnosticQuestion.answerable(
      DecodeDiagnosticQuestion.make({ id: 'test/other', asks: 'Other?', tells: 'Other.' }),
      () => new Map([['yes', 1]])
    ),
    null
  )

  it('gives each question once, in the order it first appears, its answers summed word by word', () => {
    expect(
      DecodeDiagnosticQuestion.sumById([
        answeredWith([['date alone', 2]]),
        other,
        answeredWith([
          ['no zone', 1],
          ['date alone', 3],
        ]),
        answeredWith([]),
      ])
    ).toEqual([
      answeredWith([
        ['date alone', 5],
        ['no zone', 1],
      ]),
      other,
    ])
  })

  it('property: summing answers counts every word as counting the words together does', () => {
    fc.assert(
      fc.property(fc.array(wordsArbitrary, { minLength: 1 }), (fileSets) => {
        const answered = fileSets.map((words) =>
          answeredWith([...DecodeDiagnosticQuestion.countByWord(words, (word) => word)])
        )
        const summed = DecodeDiagnosticQuestion.sumById(answered)
        expect(summed.map(({ answer }) => new Map(answer))).toEqual([
          DecodeDiagnosticQuestion.countByWord(fileSets.flat(), (word) => word),
        ])
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('DecodeDiagnosticQuestion.hasUnexpectedAnswer', () => {
  it('is true only when an expectation is stated and something counts under a word outside it', () => {
    const unexpecting = DecodeDiagnosticQuestion.ask(
      DecodeDiagnosticQuestion.answerable(
        DecodeDiagnosticQuestion.make({ id: 'test/no-expectation', asks: 'How?', tells: 'How.' }),
        () => new Map([['anything', 4]])
      ),
      null
    )
    expect({
      expectedOnly: DecodeDiagnosticQuestion.hasUnexpectedAnswer(answeredWith([['date alone', 4]])),
      nothingLookedAt: DecodeDiagnosticQuestion.hasUnexpectedAnswer(answeredWith([])),
      unexpectedWord: DecodeDiagnosticQuestion.hasUnexpectedAnswer(
        answeredWith([
          ['date alone', 4],
          ['no zone', 1],
        ])
      ),
      noExpectation: DecodeDiagnosticQuestion.hasUnexpectedAnswer(unexpecting),
    }).toEqual({
      expectedOnly: false,
      nothingLookedAt: false,
      unexpectedWord: true,
      noExpectation: false,
    })
  })

  it('gives apart the counts under words the question did not expect', () => {
    expect([
      ...DecodeDiagnosticQuestion.unexpectedCountsOf(
        answeredWith([
          ['date alone', 4],
          ['no zone', 1],
        ])
      ),
    ]).toEqual([['no zone', 1]])
  })

  it('reads the expectation make gives', () => {
    expect(question.expectation).toEqual(
      Option.some({
        only: ['date alone', 'instant in UTC'],
        reviewerNote: Option.some('Some dates were misread.'),
      })
    )
  })
})
