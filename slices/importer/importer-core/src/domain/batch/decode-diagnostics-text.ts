/**
 * A batch's decode diagnostics as plain text, for its files' owner to copy
 * and share.
 *
 * @remarks
 * The text may be seen by anyone, so it holds only what the code wrote and
 * the counts: each question's id and what it asks, and its answer's words
 * and counts. The words are written in code (a question's own, an element
 * path a schema names) or copied from a file through `CopiedName`. No file
 * name, record or value reaches it, since none is in the diagnostics.
 *
 * Every unexpected answer comes first, whatever its format, so a reader
 * finds what does not fit before what does.
 *
 * @packageDocumentation
 */
import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { Option } from 'effect'

import type * as DecodeDiagnostics from './decode-diagnostics.ts'

/**
 * The text in its parts, in order: what opens it, the unexpected answers
 * when there are any, and the rest. Joined as they are, they are the text
 * ({@link of}), so a page can set the unexpected answers apart and still
 * show what is copied.
 */
interface Parts {
  readonly opening: string
  readonly unexpectedAnswers: Option.Option<string>
  readonly otherAnswers: string
}

/** The text's first line. */
const HEADING = 'Wildflower decode diagnostics: counts only, with no record contents.'

/** How `answer` reads: each word beside its count, or that nothing was looked at. */
const answerText = (answer: DecodeDiagnosticQuestion.Answer): string =>
  answer.size === 0
    ? 'nothing looked at'
    : [...answer].map(([word, count]) => `${word} ${count}`).join(', ')

/** One unexpected answer's lines: its question's id and format, what it asks, then its unexpected counts apart from the expected ones. */
const unexpectedAnswerLines = (
  format: string,
  answered: DecodeDiagnosticQuestion.Answered
): readonly string[] => {
  const unexpected = DecodeDiagnosticQuestion.unexpectedCountsOf(answered)
  const expected = new Map([...answered.answer].filter(([word]) => !unexpected.has(word)))
  return [
    '',
    `${answered.id} (${format})`,
    `  ${answered.asks}`,
    `  unexpected: ${answerText(unexpected)}`,
    ...(expected.size === 0 ? [] : [`  expected: ${answerText(expected)}`]),
  ]
}

/** How many answers are unexpected, in words. */
const unexpectedAnswersText = (count: number): string =>
  count === 1 ? '1 unexpected answer' : `${count} unexpected answers`

/** `count` groups of files, in words. */
const groupsOfFilesText = (count: number): string =>
  count === 1 ? '1 group of files' : `${count} groups of files`

/** `count` files that are in no group, in words. */
const filesInNoGroupText = (count: number): string =>
  count === 1 ? '1 file in no group' : `${count} files in no group`

/** How many groups of files a format read, then how many groups and how many files in none it could not, if any, in words. */
const filesText = ({
  readFileSetCount,
  unreadableFileSetCount,
  unreadableFileCount,
}: DecodeDiagnostics.FormatDecodeDiagnostics): string =>
  [
    `${groupsOfFilesText(readFileSetCount)} read`,
    ...(unreadableFileSetCount === 0 ? [] : [`${unreadableFileSetCount} could not be read`]),
    ...(unreadableFileCount === 0
      ? []
      : [`${filesInNoGroupText(unreadableFileCount)} could not be read`]),
  ].join(', ')

/** One format's lines: its kind and how many files it read and could not ({@link filesText}), then each question whose answer is not unexpected. */
const otherAnswersLines = (
  decodeDiagnosticsOfFormat: DecodeDiagnostics.FormatDecodeDiagnostics
): readonly string[] => [
  '',
  `${decodeDiagnosticsOfFormat.format}: ${filesText(decodeDiagnosticsOfFormat)}`,
  ...decodeDiagnosticsOfFormat.answeredDecodeDiagnosticQuestions
    .filter((answered) => !DecodeDiagnosticQuestion.hasUnexpectedAnswer(answered))
    .flatMap(({ id, asks, answer }) => [id, `  ${asks}`, `  ${answerText(answer)}`]),
]

/** `diagnostics` as the {@link Parts} of their text. */
const partsOf = (diagnostics: DecodeDiagnostics.Type): Parts => {
  const unexpectedAnswers = diagnostics.flatMap(({ format, answeredDecodeDiagnosticQuestions }) =>
    answeredDecodeDiagnosticQuestions
      .filter(DecodeDiagnosticQuestion.hasUnexpectedAnswer)
      .map((answered) => unexpectedAnswerLines(format, answered))
  )
  const otherAnswers = diagnostics.flatMap(otherAnswersLines)
  return unexpectedAnswers.length === 0
    ? {
        opening: `${HEADING}\n\nNo unexpected answers\n`,
        unexpectedAnswers: Option.none(),
        otherAnswers: otherAnswers.join('\n'),
      }
    : {
        opening: `${HEADING}\n\n`,
        unexpectedAnswers: Option.some(
          [unexpectedAnswersText(unexpectedAnswers.length), ...unexpectedAnswers.flat()].join('\n')
        ),
        otherAnswers: ['', '', 'Other answers', ...otherAnswers].join('\n'),
      }
}

/** `diagnostics` as plain text: its {@link Parts} joined. */
const of = (diagnostics: DecodeDiagnostics.Type): string => {
  const { opening, unexpectedAnswers, otherAnswers } = partsOf(diagnostics)
  return [opening, ...Option.toArray(unexpectedAnswers), otherAnswers].join('')
}

export { of, partsOf }
export type { Parts }
