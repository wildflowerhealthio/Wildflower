/**
 * A file set note: one thing a format's decode says about a file set
 * beside its records, and the job the note does for the reviewer.
 *
 * @remarks
 * The job decides how the import plan page shows a note, and nothing else
 * about a note does: the page never reads a note's text or its format.
 * The format that writes a note says its job, since only the format knows
 * what is normal for its files.
 *
 * - `ActionRequired`: unless the reviewer acts, the import writes
 *   something wrong. DICOM's note that two file sets of the pick key one
 *   ImagingStudy under different patients is one.
 * - `AttentionNeeded`: something the reviewer would want to know
 *   happened: a record they may have expected is not in the plan, the
 *   decode chose between values the file disagrees on, or it keyed a value
 *   less precisely than the file states it. There may be nothing to do
 *   about it.
 * - `Routine`: how the decode ran. A captured response no importer
 *   matched, a duplicate response, which series and instance an image is.
 *
 * @packageDocumentation
 */
import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { Data, Option, pipe } from 'effect'

/** A note, by its job. `text` is the whole sentence the reviewer reads. */
type Type = Data.TaggedEnum<{
  ActionRequired: { readonly text: string }
  AttentionNeeded: { readonly text: string }
  Routine: { readonly text: string }
}>

const { ActionRequired, AttentionNeeded, Routine, $is: is, $match: match } = Data.taggedEnum<Type>()

/** A note that the import writes something wrong unless the reviewer acts. */
const actionRequired = (text: string): Type => ActionRequired({ text })

/** A note of something the reviewer would want to know happened. */
const attentionNeeded = (text: string): Type => AttentionNeeded({ text })

/** A note of how the decode ran. */
const routine = (text: string): Type => Routine({ text })

/**
 * The note a reviewer reads for `answered`: its question's reviewer's note,
 * as `AttentionNeeded`, when the answer counts something the question did
 * not expect (`DecodeDiagnosticQuestion.hasUnexpectedAnswer`); `None` otherwise,
 * or when its question has no reviewer's note.
 *
 * @remarks
 * Never `ActionRequired`: an unexpected answer says the files are not what
 * the decode was built for, not that the import writes something wrong.
 */
const fromUnexpectedAnswer = (answered: DecodeDiagnosticQuestion.Answered): Option.Option<Type> =>
  pipe(
    Option.liftPredicate(answered, DecodeDiagnosticQuestion.hasUnexpectedAnswer),
    Option.flatMap(({ expectation }) => expectation),
    Option.flatMap(({ reviewerNote }) => reviewerNote),
    Option.map(attentionNeeded)
  )

export { actionRequired, attentionNeeded, is, match, fromUnexpectedAnswer, routine }
export type { Type }
