import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query'
import { AuthorizationServerHttpApiClient } from '@wildflowerhealthio/authorization-core/clients'
import type { AccessManagement } from '@wildflowerhealthio/authorization-core/http-api-definition'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Data, Effect, type Schema } from 'effect'

import { useRunAuthed } from './use-run-authed.ts'

/** `useResetAccessMutation`'s input: how far to start the server's access over. */
type ResetAccessVariables = Schema.Schema.Type<typeof AccessManagement.AccessResetSchema>

/**
 * A reset the server refused because the page's token lacks a scope it
 * takes: one from before the app asked for them, or one a sign-in granted
 * less to. A sign-in that asks the server to show its limited page again
 * (`prompt=consent`) can grant them. Its message is what the Owner reads if nothing handles it.
 */
class ResetNeedsWiderSignIn extends Data.TaggedError('ResetNeedsWiderSignIn')<{
  readonly missingScopes: readonly string[]
}> {
  override readonly message =
    'Wildflower Authorization needs to sign in again before it may reset the server’s access.'
}

/**
 * `CreateReset` (POST): start the server's access over, at the depth
 * `reset` names. A reset changes everything this tree reads, and ends the
 * bearer it reads with, so once it lands every query is invalidated: the
 * refetch of what is on screen ends in the `401` that signs the page in
 * again. The server's `403 InsufficientScope` fails the mutation with
 * {@link ResetNeedsWiderSignIn}.
 */
const useResetAccessMutation = (): UseMutationResult<void, Error, ResetAccessVariables> => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ reset }) =>
      runAuthed(
        Effect.flatMap(AuthorizationServerHttpApiClient, (c) =>
          c['access-management'].CreateReset({ payload: { reset } })
        ).pipe(
          Effect.catchIf(isInsufficientScopeBody, ({ missingScopes }) =>
            Effect.fail(new ResetNeedsWiderSignIn({ missingScopes }))
          )
        )
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
    },
  })
}

export { ResetNeedsWiderSignIn, useResetAccessMutation }
export type { ResetAccessVariables }
