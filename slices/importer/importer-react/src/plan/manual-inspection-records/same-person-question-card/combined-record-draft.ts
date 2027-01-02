/**
 * A combined record's draft: the record the ticked ones make together, and
 * its JSON as the reviewer edits it, read again at every change.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import type { OnePersonCombined } from '@wildflowerhealthio/importer-core/review'
import { Either, Option } from 'effect'

import {
  type EditRefusal,
  editableJsonOf,
  isSameResource,
  prettyPrintResource,
  tryKeep,
} from '../../record-sheet/resource-editor/resource-editor-helpers.ts'

interface Type {
  /** The ticked records combined, as built from them (`combinedRecordOf`). */
  readonly built: OnePersonCombined
  /** The JSON of the record as built, which says what an edit changed that it cannot. */
  readonly builtJson: unknown
  /** The JSON as the reviewer has it. */
  readonly text: string
  /** The last text that read as an edit of the record (`tryKeep`), and the record it read as. */
  readonly lastRead: { readonly text: string; readonly record: FhirResource }
  /** Why `text` does not read as an edit of the record; `None` while it does, and `lastRead` is it. */
  readonly refusal: Option.Option<EditRefusal>
  /** The values too long to show that `text` was seeded with shortened (`prettyPrintResource`). */
  readonly shortened: ReturnType<typeof prettyPrintResource>['substitutions']
  /** Whether the reviewer said to keep what they typed in place of shortened values. */
  readonly keepsEditedShortenedValues: boolean
}

/** The draft of `built`, unedited, or at `editOfCombined`, the edit an answer holds. */
const make = (
  built: OnePersonCombined,
  editOfCombined: Option.Option<FhirResource> = Option.none()
): Type => {
  const record = Option.getOrElse(editOfCombined, () => built.combination.synthesized)
  const { text, substitutions } = prettyPrintResource(editableJsonOf(record))
  return {
    built,
    builtJson: editableJsonOf(built.combination.synthesized),
    text,
    lastRead: { text, record },
    refusal: Option.none(),
    shortened: substitutions,
    keepsEditedShortenedValues: false,
  }
}

/** `draft` with its JSON changed to `text`, read as an edit of the record as built: `resourceType`, `id` and the identifiers cannot change. */
const withText = (draft: Type, text: string): Type =>
  Either.match(
    tryKeep({
      original: draft.builtJson,
      substitutions: draft.shortened,
      text,
      keepEditedShortenedValues: draft.keepsEditedShortenedValues,
    }),
    {
      onLeft: (refusal) => ({ ...draft, text, refusal: Option.some(refusal) }),
      onRight: (record) => ({
        ...draft,
        text,
        lastRead: { text, record },
        refusal: Option.none(),
      }),
    }
  )

/** `draft` with what the reviewer typed in place of shortened values kept, in this text and the ones after it. */
const withEditedShortenedValuesKept = (draft: Type): Type =>
  withText({ ...draft, keepsEditedShortenedValues: true }, draft.text)

/** `draft` back at the last text that read. */
const withLastRead = (draft: Type): Type => withText(draft, draft.lastRead.text)

/** The record as the reviewer edited it, as last read; `None` while it is as built. */
const editOfCombinedOf = ({ built, lastRead: { record } }: Type): Option.Option<FhirResource> =>
  isSameResource(built.combination.synthesized, record) ? Option.none() : Option.some(record)

/** Whether rebuilding the record would lose something the reviewer typed: an edit, or a text that does not read. */
const isEdited = (draft: Type): boolean =>
  Option.isSome(draft.refusal) || Option.isSome(editOfCombinedOf(draft))

export { editOfCombinedOf, isEdited, make, withEditedShortenedValuesKept, withLastRead, withText }
export type { Type }
