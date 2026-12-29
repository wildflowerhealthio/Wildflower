import { ResourcePageRequestError, SmartClient } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Effect } from 'effect'

/**
 * Whether the server has ever stored a `Procedure` under `procedureId`,
 * whatever its status: a workout written and since removed
 * (`entered-in-error`) or deleted (410) counts, though
 * `readTrainingRecord` leaves it out.
 *
 * @returns `false` only when the server answers 404
 *
 * @remarks
 * For a writer whose `Procedure` ids say which workout they are: it asks
 * before writing, so a workout is not put back after someone took it off the
 * record.
 */
const isProcedureStored = (
  procedureId: string
): Effect.Effect<boolean, ResourcePageRequestError, SmartClient> =>
  SmartClient.pipe(
    Effect.flatMap((client) => client.request(`Procedure/${encodeURIComponent(procedureId)}`)),
    Effect.as(true),
    Effect.catchTag('FhirHttpError', (error) =>
      error.status === 404 || error.status === 410
        ? Effect.succeed(error.status === 410)
        : Effect.fail(error)
    ),
    Effect.mapError((cause) => new ResourcePageRequestError({ cause }))
  )

export { isProcedureStored }
