/**
 * How a kind's or a source's diagnostic questions are frozen when it is
 * made.
 *
 * @packageDocumentation
 */
import type { DiagnosticQuestion } from '@wildflowerhealthio/import-diagnostics'
import { Option } from 'effect'

/**
 * `questions` as a frozen list of frozen copies, each question's expected
 * words frozen too.
 *
 * @remarks
 * Shallow, never `deepFreeze`: a question holds an `Option`, and
 * `Option.none()` is shared process-wide, so freezing it would break every
 * later holder that hashes it. Only the plain parts are frozen: the
 * question's own fields and its `only` list.
 */
const frozenQuestions = <Read>(
  questions: readonly DiagnosticQuestion.Answerable<Read>[]
): readonly DiagnosticQuestion.Answerable<Read>[] =>
  Object.freeze(
    questions.map((question) => {
      for (const { only } of Option.toArray(question.expectation)) Object.freeze(only)
      return Object.freeze({ ...question })
    })
  )

export { frozenQuestions }
