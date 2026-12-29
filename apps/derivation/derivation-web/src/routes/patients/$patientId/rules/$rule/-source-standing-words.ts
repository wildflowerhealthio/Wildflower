import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import { NotCountingNow, SavedNaming, type SourceRow, SourceStanding } from './-source-rows.ts'

/** The resource a row's source is read as now; none when the searches did not find it. */
const resourceOfStanding: (standing: SourceStanding) => Option.Option<FhirResourceWithId> =
  SourceStanding.$match({
    CountsNow: ({ resource }) => Option.some(resource),
    CountsNoLonger: ({ now }) =>
      NotCountingNow.$match(now, {
        Read: ({ resource }) => Option.some(resource),
        Unreadable: ({ resource }) => Option.some(resource),
        NotRead: ({ resource }) => Option.some(resource),
        NotFound: () => Option.none(),
      }),
  })

/** A resource's version as the server gives it, or that it gives none. */
const versionOf = (resource: FhirResourceWithId): string => resource.meta?.versionId ?? 'not given'

/** A retracting status as a person reads it: "entered in error", "cancelled". */
const statusWordsOf = (status: string): string => status.replaceAll('-', ' ')

/**
 * The version a source is read at now, with why it counts no longer: it no
 * longer counts (only of one the Provenance named), it does not count, it
 * could not be read, it is retracted or no longer of a kind the rule reads,
 * or it is not among what the searches found.
 */
const versionNowWordsOf = ({
  whenSaved,
  now,
}: {
  readonly whenSaved: SavedNaming
  readonly now: NotCountingNow
}): string =>
  NotCountingNow.$match(now, {
    Read: ({ resource }) =>
      `${versionOf(resource)}, ${
        SavedNaming.$is('ByProvenance')(whenSaved) ? 'counts no more' : 'does not count'
      }`,
    Unreadable: ({ resource }) => `${versionOf(resource)}, could not be read`,
    NotRead: ({ resource, retractedAs }) =>
      `${versionOf(resource)}, ${Option.match(retractedAs, {
        onNone: () => 'no longer one the rule reads',
        onSome: (status) => `retracted (${statusWordsOf(status)})`,
      })}`,
    NotFound: () => "not among what the rule's searches found",
  })

/** Whether only the saved value names the row's source: neither its Provenance nor what counts now. */
const isNamedBySavedValueOnly = ({ standing }: SourceRow): boolean =>
  SourceStanding.$match(standing, {
    CountsNow: ({ whenSaved }) => Option.exists(whenSaved, SavedNaming.$is('BySavedValueOnly')),
    CountsNoLonger: ({ whenSaved }) => SavedNaming.$is('BySavedValueOnly')(whenSaved),
  })

/**
 * The "Version read now" cell; in a table with no "Version when saved"
 * column, a source only the saved value names says so here.
 */
const versionNowTextOf = (row: SourceRow, comparesWithSaved: boolean): string => {
  const words = SourceStanding.$match(row.standing, {
    CountsNow: ({ resource }) => versionOf(resource),
    CountsNoLonger: versionNowWordsOf,
  })
  return isNamedBySavedValueOnly(row) && !comparesWithSaved
    ? `${words}, named by the saved value only`
    : words
}

/** How the saved value names a source, in the "Version when saved" cell. */
const savedNamingTextOf: (naming: SavedNaming) => string = SavedNaming.$match({
  ByProvenance: ({ version }) => Option.getOrElse(version, () => 'not given'),
  BySavedValueOnly: () => 'named by the saved value only',
})

/** The "Version when saved" cell. */
const versionWhenSavedTextOf = ({ standing }: SourceRow): string =>
  SourceStanding.$match(standing, {
    CountsNow: ({ whenSaved }) =>
      Option.match(whenSaved, {
        onNone: () => 'counts now, not when saved',
        onSome: savedNamingTextOf,
      }),
    CountsNoLonger: ({ whenSaved }) => savedNamingTextOf(whenSaved),
  })

export { isNamedBySavedValueOnly, resourceOfStanding, versionNowTextOf, versionWhenSavedTextOf }
