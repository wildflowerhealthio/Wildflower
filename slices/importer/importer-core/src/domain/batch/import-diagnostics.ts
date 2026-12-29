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
import type { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr } from 'effect'

import * as FileSet from './file-set.ts'

/**
 * One format's diagnostics: how many of its file sets were read and how many
 * could not be, how many files it claimed that are in no file set, and the
 * answers of the file sets read summed by question.
 */
interface FormatDiagnostics {
  readonly format: string
  readonly readFileSetCount: number
  readonly unreadableFileSetCount: number
  /** The files in no file set, because the format could not group them (`FormatDecode.UnreadableFile`). */
  readonly unreadableFileCount: number
  /** Each question once, in the order its file sets answered it, its answers summed (`DiagnosticQuestion.sumById`). */
  readonly answeredDiagnosticQuestions: readonly DiagnosticQuestion.Answered[]
}

/** A batch's import diagnostics: one entry per format that claimed a file, those with a file set first, in plan order. */
type Type = readonly FormatDiagnostics[]

/**
 * The import diagnostics of a batch: the answered questions of every one of
 * its `fileSets` read, by format and summed by question id. A file set that
 * could not be read and a file in none (`unreadableFiles`) answered nothing,
 * and are counted.
 */
const of = ({
  fileSets,
  unreadableFiles,
}: {
  readonly fileSets: readonly FileSet.Type[]
  readonly unreadableFiles: readonly FormatDecode.UnreadableFile[]
}): Type => {
  const formats = Arr.dedupe([...fileSets, ...unreadableFiles].map(({ format }) => format))
  return formats.map((format) => {
    const fileSetsOfFormat = fileSets.filter((fileSet) => fileSet.format === format)
    const readFileSets = fileSetsOfFormat.filter(FileSet.isRead)
    return {
      format,
      readFileSetCount: readFileSets.length,
      unreadableFileSetCount: fileSetsOfFormat.length - readFileSets.length,
      unreadableFileCount: unreadableFiles.filter((file) => file.format === format).length,
      answeredDiagnosticQuestions: DiagnosticQuestion.sumById(
        readFileSets.flatMap(({ answeredDiagnosticQuestions }) => answeredDiagnosticQuestions)
      ),
    }
  })
}

export { of }
export type { FormatDiagnostics, Type }
