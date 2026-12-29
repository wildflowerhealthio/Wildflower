/**
 * A batch's import diagnostics as plain text, for its files' owner to copy
 * and share.
 *
 * @remarks
 * The text may be seen by anyone, so it holds only what the code wrote and
 * the counts: each question's id and what it asks, and its answer's words
 * and counts. The words are written in code (a question's own, an element
 * path a schema names) or copied from a file through `CopiedName`. No file
 * name, record or value reaches it, since none is in the diagnostics.
 *
 * @packageDocumentation
 */
import { DiagnosticQuestion } from '@wildflowerhealthio/import-diagnostics'

import type * as ImportDiagnostics from './import-diagnostics.ts'

/** The text's first line. */
const HEADING = 'Wildflower import diagnostics: counts only, with no record contents.'

/** How `answer` reads: each word beside its count, or that nothing was looked at. */
const answerText = (answer: DiagnosticQuestion.Answer): string =>
  answer.size === 0
    ? 'nothing looked at'
    : [...answer].map(([word, count]) => `${word} ${count}`).join(', ')

/** One question's lines: its id, marked when its answer is unexpected, what it asks, and its answer. */
const questionLines = (answered: DiagnosticQuestion.Answered): readonly string[] => [
  DiagnosticQuestion.hasUnexpectedAnswer(answered)
    ? `${answered.id} (unexpected answer)`
    : answered.id,
  `  ${answered.asks}`,
  `  ${answerText(answered.answer)}`,
]

/** How many groups of files a format read, in words. */
const readFileSetsText = (count: number): string =>
  count === 1 ? '1 group of files' : `${count} groups of files`

/** One format's lines: its kind and how many groups of files it read, then each question. */
const formatLines = ({
  format,
  readFileSetCount,
  answeredDiagnosticQuestions,
}: ImportDiagnostics.FormatDiagnostics): readonly string[] => [
  '',
  `${format}: ${readFileSetsText(readFileSetCount)}`,
  ...answeredDiagnosticQuestions.flatMap(questionLines),
]

/** `diagnostics` as plain text: a heading, then each format's questions and answers. */
const of = (diagnostics: ImportDiagnostics.Type): string =>
  [HEADING, ...diagnostics.flatMap(formatLines)].join('\n')

export { of }
