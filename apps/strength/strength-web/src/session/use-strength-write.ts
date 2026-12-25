import {
  useIsMutating,
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query'
import {
  type BatchEntryOutcome,
  persistBatchBundleOrFail,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'

import { strengthKeyOf, type StrengthSession } from './strength-session.ts'

/**
 * A write of lifting resources: one batch `Bundle` through
 * `persistBatchBundleOrFail`, failing unless every entry was accepted.
 *
 * @param session - The launch it writes through
 * @param writeName - What it writes, the last segment of its mutation key
 * @param onWritten - Run once a write succeeds, even after the screen that
 *   started it has unmounted (a `mutate` call's own `onSuccess` is not)
 *
 * @remarks
 * Once it settles — failed or not, since a batch's entries land independently
 * and a partly rejected write still changed the record — it refetches the
 * lifter's record and stays pending until the refetch lands, so no screen
 * offers a control over what the server no longer holds. There are no
 * optimistic cache edits. A retry is the caller's to make with the same ids.
 */
const useStrengthWrite = (
  session: StrengthSession,
  writeName: string,
  onWritten: () => void = () => undefined
): UseMutationResult<readonly BatchEntryOutcome[], Error, readonly FhirResourceWithId[]> => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...strengthKeyOf(session.patientId), writeName],
    mutationFn: (resources: readonly FhirResourceWithId[]) =>
      session.runAuthed(persistBatchBundleOrFail(resources)),
    onSuccess: onWritten,
    onSettled: () => queryClient.invalidateQueries({ queryKey: strengthKeyOf(session.patientId) }),
  })
}

/** Whether any lifting write for the lifter is in flight: every screen's controls wait on it. */
const useStrengthWriting = (session: StrengthSession): boolean =>
  useIsMutating({ mutationKey: strengthKeyOf(session.patientId) }) > 0

export { useStrengthWrite, useStrengthWriting }
