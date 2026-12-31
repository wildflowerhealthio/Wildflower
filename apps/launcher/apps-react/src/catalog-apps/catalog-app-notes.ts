import type { UseQueryResult } from '@tanstack/react-query'
import {
  addFailureReasonOf,
  CatalogAppStanding,
  type ChangeFailureReason,
  removeFailureReasonOf,
} from '@wildflowerhealthio/app-catalog-core-js/registration'
import { HomeScreenChangedElsewhere } from '@wildflowerhealthio/apps-core-js'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Match, Option } from 'effect'

import { CatalogAppChangeFailure } from './catalog-app-changes.ts'

/** What the row says about where its app stands, if anything. */
const standingMessageOf = (standing: CatalogAppStanding): Option.Option<string> =>
  CatalogAppStanding.$match(standing, {
    StartsFromItsOwnApp: () => Option.some('Can’t be added here: it connects from its own app.'),
    ConfirmedAtFirstSignIn: () =>
      Option.some(
        'Nothing to add in advance: the first time it signs in, your server will ask you to confirm it.'
      ),
    IncompleteEntry: () => Option.some('Can’t be added: its catalog entry is incomplete.'),
    NotAdded: () => Option.none(),
    Added: () => Option.some('Added.'),
    AddedOutsideCatalog: () => Option.some('On your server already, added outside this catalog.'),
    HeldByAnotherApp: () =>
      Option.some('Can’t be added: another app on your server already uses this app’s ID.'),
  })

/** Whether a read of a standing failed because the sign-in may not read clients, which reading again can't mend. */
const readIsForbidden = (failure: unknown): boolean =>
  isInsufficientScopeBody(unwrapFiberFailure(failure))

/** What the row says about its app's standing as read so far, if anything. */
const readingMessageOf = (standing: UseQueryResult<CatalogAppStanding>): Option.Option<string> =>
  Match.value(standing).pipe(
    Match.when({ status: 'pending' }, () => Option.none()),
    Match.when({ status: 'error' }, ({ error }) =>
      Option.some(
        readIsForbidden(error)
          ? 'Your sign-in here isn’t allowed to see which apps are added.'
          : 'Couldn’t check whether it’s added.'
      )
    ),
    Match.when({ status: 'success' }, ({ data }) => standingMessageOf(data)),
    Match.exhaustive
  )

/**
 * What a Browse apps row says about its app, as read so far: where it
 * stands, and, for an added app the home screen doesn't show, that too.
 */
const noteForBrowseRow = (
  standing: UseQueryResult<CatalogAppStanding>,
  onHomeScreen: Option.Option<boolean>
): Option.Option<string> =>
  standing.status === 'success' &&
  CatalogAppStanding.$is('Added')(standing.data) &&
  Option.contains(onHomeScreen, false)
    ? Option.some('Added, but not on your home screen.')
    : readingMessageOf(standing)

/** Why a remove failed with `failure`, for the Owner. */
const removeFailureNoteOf = (failure: unknown): ChangeFailureReason =>
  Match.value(unwrapFiberFailure(failure)).pipe(
    Match.when(Match.instanceOf(HomeScreenChangedElsewhere), () => ({
      message:
        'Couldn’t remove it: your home screen was changed in another tab or on another device. Try again.',
      serverSaid: Option.none(),
    })),
    Match.orElse(removeFailureReasonOf)
  )

/** Why an add or remove failed, for the Owner. */
const changeFailureNoteOf: (failure: CatalogAppChangeFailure) => ChangeFailureReason =
  CatalogAppChangeFailure.$match({
    AddFailed: ({ failure }) => addFailureReasonOf(unwrapFiberFailure(failure)),
    RemoveFailed: ({ failure }) => removeFailureNoteOf(failure),
  })

/**
 * Whether `standing` shows that a change that failed took effect all the
 * same: the server made it, and only its answer was lost.
 */
const tookEffect = (
  failure: CatalogAppChangeFailure,
  standing: UseQueryResult<CatalogAppStanding>
): boolean =>
  standing.data !== undefined &&
  CatalogAppStanding.$is(failure._tag === 'AddFailed' ? 'Added' : 'NotAdded')(standing.data)

export { noteForBrowseRow, changeFailureNoteOf, readIsForbidden, readingMessageOf, tookEffect }
