import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query'
import { AuthorizationServerHttpApiClient } from '@wildflowerhealthio/authorization-core/clients'
import type { AccessManagement } from '@wildflowerhealthio/authorization-core/http-api-definition'
import { Effect, type Schema } from 'effect'

import { useRunAuthed } from './use-run-authed.ts'

/** `useResetAccessMutation`'s input: how far to start the server's access over. */
type ResetAccessVariables = Schema.Schema.Type<typeof AccessManagement.AccessResetSchema>

/**
 * `CreateReset` (POST): start the server's access over, at the depth
 * `reset` names. A reset changes everything this tree reads, and ends the
 * bearer it reads with, so once it lands every query is invalidated: the
 * refetch of what is on screen ends in the `401` that signs the page in
 * again.
 */
const useResetAccessMutation = (): UseMutationResult<void, Error, ResetAccessVariables> => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ reset }) =>
      runAuthed(
        Effect.flatMap(AuthorizationServerHttpApiClient, (c) =>
          c['access-management'].CreateReset({ payload: { reset } })
        )
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
    },
  })
}

export { useResetAccessMutation }
export type { ResetAccessVariables }
