/**
 * A resource edit draft: the text a reviewer edits one resource's JSON as,
 * and the try to keep it, which the resource editor and the combine dialog
 * both hold.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Either, Option } from 'effect'
import { useMemo, useState } from 'react'

import {
  type EditRefusal,
  editableJsonOf,
  prettyPrintResource,
  resourceIfReadableOf,
  tryKeep,
} from './resource-editor-helpers.ts'

/** What {@link useResourceEditDraft} gives an editor of one resource's JSON. */
interface ResourceEditDraft {
  /** The JSON as the reviewer has it. */
  readonly text: string
  /** Whether the text is other than it was seeded: the reviewer typed something that is still there. */
  readonly isTextChanged: boolean
  /** Whether `text` is other than the text was seeded: what {@link isTextChanged} would be once the text is `text`. */
  readonly isChangedFromSeed: (text: string) => boolean
  /** The resource `text` reads as, shortened values restored; `None` while it does not parse or decode (`resourceIfReadableOf`). */
  readonly resourceIfReadable: Option.Option<FhirResource>
  /** Make `text` the JSON as the reviewer has it. */
  readonly changeText: (text: string) => void
  /** Why the last try to keep the text was refused; `None` before a try, after one that kept it, and once dismissed. */
  readonly refusal: Option.Option<EditRefusal>
  /** Take the refusal away, the text as it is. */
  readonly dismissRefusal: () => void
  /**
   * Try to keep the text as an edit of the resource (`tryKeep`), an edited
   * shortened value only when `keepEditedShortenedValues`: the resource it
   * decodes to, or `None` when it is refused, which sets `refusal`.
   */
  readonly tryKeepText: (keepEditedShortenedValues: boolean) => Option.Option<FhirResource>
}

/**
 * The draft of an edit of `resource`: its JSON as it is edited
 * (`editableJsonOf`), pretty-printed with each value too long to show
 * shortened (`prettyPrintResource`), as the reviewer changes it.
 *
 * @remarks
 * The text is seeded once, from the resource the hook is first called with.
 * A draft is kept only when it parses as JSON and decodes as a FHIR
 * resource, with `resourceType`, `id` and the identifiers as they were
 * (`tryKeep`).
 */
const useResourceEditDraft = (resource: FhirResource): ResourceEditDraft => {
  const [original] = useState(() => editableJsonOf(resource))
  const [seeded] = useState(() => prettyPrintResource(original))
  const [text, setText] = useState(seeded.text)
  const [refusal, setRefusal] = useState<Option.Option<EditRefusal>>(Option.none())
  const isChangedFromSeed = (changed: string): boolean => changed !== seeded.text
  const resourceIfReadable = useMemo(
    () => resourceIfReadableOf(seeded.substitutions, text),
    [seeded, text]
  )
  return {
    text,
    isTextChanged: isChangedFromSeed(text),
    isChangedFromSeed,
    resourceIfReadable,
    changeText: setText,
    refusal,
    dismissRefusal: () => {
      setRefusal(Option.none())
    },
    tryKeepText: (keepEditedShortenedValues) => {
      const kept = tryKeep({
        original,
        substitutions: seeded.substitutions,
        text,
        keepEditedShortenedValues,
      })
      setRefusal(Either.getLeft(kept))
      return Either.getRight(kept)
    },
  }
}

export { useResourceEditDraft }
export type { ResourceEditDraft }
