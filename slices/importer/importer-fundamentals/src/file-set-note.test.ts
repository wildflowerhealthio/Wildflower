import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { FileSetNote } from './index.ts'

/** A question about how dates are written, expecting two ways, its reviewer's note `reviewerNote` if any. */
const datesQuestion = (reviewerNote?: string): DecodeDiagnosticQuestion.Type =>
  DecodeDiagnosticQuestion.make({
    id: 'test/dates-are-written-one-way',
    asks: 'How are dates written?',
    tells: 'Whether the decode reads every date.',
    expecting: { only: ['date alone', 'instant in UTC'], reviewerNote },
  })

/** `question` answered with `counts`. */
const answeredWith = (
  question: DecodeDiagnosticQuestion.Type,
  counts: readonly (readonly [string, number])[]
): DecodeDiagnosticQuestion.Answered =>
  DecodeDiagnosticQuestion.ask(
    DecodeDiagnosticQuestion.answerable(question, () => new Map(counts)),
    null
  )

describe('FileSetNote.fromUnexpectedAnswer', () => {
  it('gives the reviewer’s note as AttentionNeeded only for an unexpected answer to a question with one', () => {
    const noted = datesQuestion('Some dates were misread.')
    expect([
      FileSetNote.fromUnexpectedAnswer(answeredWith(noted, [['no zone', 2]])),
      FileSetNote.fromUnexpectedAnswer(answeredWith(noted, [['date alone', 2]])),
      FileSetNote.fromUnexpectedAnswer(answeredWith(datesQuestion(), [['no zone', 2]])),
      FileSetNote.fromUnexpectedAnswer(
        answeredWith(
          DecodeDiagnosticQuestion.make({ id: 'test/how', asks: 'How?', tells: 'How.' }),
          [['anything', 1]]
        )
      ),
    ]).toEqual([
      Option.some(FileSetNote.attentionNeeded('Some dates were misread.')),
      Option.none(),
      Option.none(),
      Option.none(),
    ])
  })
})
