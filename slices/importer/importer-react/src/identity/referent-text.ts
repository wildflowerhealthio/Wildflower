/**
 * The referent rows' user-visible strings and the helpers that build them,
 * held apart from the components so the rows, the screen and the tests all
 * name the same text.
 *
 * @packageDocumentation
 */

import type {
  DifferingDemographics,
  LinkableLogicalReference,
  Referent,
  ReferentTally,
} from '@wildflowerhealthio/importer-fundamentals'

import { plural } from '../preview/preview-text.ts'

/** The heading of the block above the format groups. */
const REFERENTS_HEADING = 'People and providers in this import'

/** The heading over each resource type's referents. */
const GROUP_HEADINGS: Readonly<Record<LinkableLogicalReference.ResourceType, string>> = {
  Patient: 'People',
  Practitioner: 'Providers',
}

/** The status line while the batch's match is in flight. */
const SEARCHING_SERVER_MESSAGE = 'Looking for these people and providers on the server…'

/** The alert when the batch's match failed, in place of the review. */
const SEARCH_ERROR_MESSAGE =
  'Could not search the server for the records it already holds. Importing without that could add a second copy of a person, so search again to review this import.'

/** The action that searches again after the batch's match failed. */
const SEARCH_AGAIN_LABEL = 'Search again'

/** The alert under a group whose stored list could not be read, when only the stored resources the defaults link to or update are offered. */
const STORED_LIST_ERROR_MESSAGE =
  'Could not list the records on the server. Only the ones the search found are offered.'

/** The note under a group whose stored list the page limit cut off. */
const STORED_LIST_TRUNCATED_MESSAGE =
  'The server holds more records than are offered here. Only the first pages were read.'

/** The alert when the files hold one person or provider twice, under different ids, so the import cannot be resolved. */
const duplicateReferentMessage = ({
  logicalReference,
  reviewKeys,
}: Referent.DuplicateReferent): string =>
  `These files hold two ${logicalReference.resourceType} records with the identifier ${logicalReference.identifier[0].value} under different ids (${reviewKeys.join(', ')}). The import cannot tell which one its references mean, so these files cannot be imported together.`

/** Under the refusal, when the review shown is the batch as it resolved before the change that refused it. */
const REFUSED_OVER_PREVIOUS_HINT =
  'The review below is from before that change. Undo it, or choose other files.'

/** The action that leaves a batch with no review to show for another pick. */
const CHOOSE_OTHER_FILES_LABEL = 'Choose other files'

/** The choice that writes the referent's own record as a new record. */
const NEW_LABEL = 'New'

/** The choice that writes the referent's own resource over the stored copy the search found under its id. */
const UPDATE_LABEL = 'Update the record on the server'

/** The choice that leaves a mention linked to nothing. */
const DONT_LINK_LABEL = "Don't link"

/** The option group of stored resources. */
const ON_SERVER_GROUP = 'On the server'

/** Each compared demographic as {@link differingDemographicsWarning} names it. */
const DEMOGRAPHIC_NAMES: Readonly<Record<DifferingDemographics.Demographic, string>> = {
  FamilyName: 'family name',
  GivenName: 'given name',
  BirthDate: 'birth date',
}

/**
 * The warning under a referent linked to a stored resource whose demographics
 * differ: which of them differ, never a block.
 */
const differingDemographicsWarning = (
  differing: readonly DifferingDemographics.Demographic[]
): string =>
  `The record on the server has a different ${differing.map((demographic) => DEMOGRAPHIC_NAMES[demographic]).join(' and ')}. Check it is the same person.`

/** The tally line: how many stored records are linked to, and how many records this import writes. */
const referentTallyLine = ({ onServer, fromImport }: ReferentTally.Type): string =>
  `${onServer} ${plural(onServer, 'record')} on the server, ${fromImport} ${plural(fromImport, 'record')} from this import`

export {
  CHOOSE_OTHER_FILES_LABEL,
  differingDemographicsWarning,
  DONT_LINK_LABEL,
  duplicateReferentMessage,
  GROUP_HEADINGS,
  NEW_LABEL,
  ON_SERVER_GROUP,
  REFERENTS_HEADING,
  referentTallyLine,
  REFUSED_OVER_PREVIOUS_HINT,
  SEARCH_AGAIN_LABEL,
  SEARCH_ERROR_MESSAGE,
  SEARCHING_SERVER_MESSAGE,
  STORED_LIST_ERROR_MESSAGE,
  STORED_LIST_TRUNCATED_MESSAGE,
  UPDATE_LABEL,
}
