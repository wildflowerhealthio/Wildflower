/**
 * A batch's import diagnostics: what the diagnostic questions answered
 * about its files, format by format, each question once.
 *
 * @remarks
 * Each file set holds what its decode's questions answered about it. A
 * batch's diagnostics sum them, so the files' owner can share how well each
 * decode fits their files without sharing the files: an answer is counts
 * under words, never a value from a file. Nothing is asked of a batch as
 * a whole: the sums are only of what each file set answered.
 *
 * @packageDocumentation
 */
import { DiagnosticQuestion } from '@wildflowerhealthio/import-diagnostics'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'

import type { FormatKind } from '../../formats/index.ts'
import * as FileSet from './file-set.ts'

/** One format's diagnostics: how many of its file sets were read and how many could not be, and the answers of those read summed by question. */
interface FormatDiagnostics {
  readonly format: FormatKind
  readonly readFileSetCount: number
  readonly unreadableFileSetCount: number
  /** Each question once, in the order its file sets answered it, its answers summed (`DiagnosticQuestion.sumById`). */
  readonly answeredDiagnosticQuestions: readonly DiagnosticQuestion.Answered[]
}

/** A batch's import diagnostics: one entry per format with a file set, in plan order. */
type Type = readonly FormatDiagnostics[]

/**
 * The import diagnostics of a batch's `fileSets`: the answered questions of
 * every file set read, grouped by format and summed by question id. A file
 * set that could not be read answered nothing, and is counted.
 */
const of = ({ fileSets }: { readonly fileSets: readonly FileSet.Type[] }): Type =>
  groupInOrder(fileSets, ({ format }) => format).map(({ key: format, items }) => {
    const readFileSets = items.filter(FileSet.isRead)
    return {
      format,
      readFileSetCount: readFileSets.length,
      unreadableFileSetCount: items.length - readFileSets.length,
      answeredDiagnosticQuestions: DiagnosticQuestion.sumById(
        readFileSets.flatMap(({ answeredDiagnosticQuestions }) => answeredDiagnosticQuestions)
      ),
    }
  })

export { of }
export type { FormatDiagnostics, Type }
