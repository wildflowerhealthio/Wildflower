/**
 * HALO's `$set-context` as the Wildflower server serves it, at its FHIR
 * base, the origin's root: `POST /$set-context` with a `Parameters` naming
 * the app by the `softwareId` its client was registered for (`appID`) and,
 * when the launch is for one, the patient (`patient`), answered with a
 * `Parameters` holding the launch it minted (`launchID`), or the `outcome`
 * saying why not. Gated on `wildflower/launch`.
 *
 * Namespace module (`import { SetContext } from '@wildflowerhealthio/apps-core-js/http-api-definition'`).
 * The statuses are the server's: `400` for the request, `403` for a disabled
 * app or a token without `wildflower/launch` (`InsufficientScope`), `404`
 * for an app no client is registered for (`AppNotRegistered`), `409` for several, `413`, `415`,
 * `500`.
 */

import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from '@effect/platform'
import { operationOutcomeTextOf } from '@wildflowerhealthio/fhir-r4/clients'
import { InsufficientScopeSchema } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Array, Option, ParseResult, Schema } from 'effect'

/** The `Parameters` resource as `$set-context` answers it, read for its parameters' names, strings and resources. */
const ParametersJson = Schema.Struct({
  resourceType: Schema.Literal('Parameters'),
  parameter: Schema.optionalWith(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        valueString: Schema.optional(Schema.String),
        resource: Schema.optional(Schema.Unknown),
      })
    ),
    { default: () => [] }
  ),
})

/** The `resourceType/` a `patient` reference to a patient on the server starts with. */
const PATIENT_REFERENCE_PREFIX = 'Patient/'

/**
 * The request: the app to launch, by its `softwareId`, sent as `appID`,
 * HALO's spelling, then the patient the launch is for, when it is for one,
 * sent as `patient`, a reference to `Patient/<id>` on the server.
 */
const SetContextRequestSchema = Schema.transform(
  Schema.Struct({
    resourceType: Schema.Literal('Parameters'),
    parameter: Schema.Tuple(
      Schema.Struct({ name: Schema.Literal('appID'), valueString: Schema.NonEmptyString }),
      Schema.optionalElement(
        Schema.Struct({
          name: Schema.Literal('patient'),
          valueReference: Schema.Struct({
            reference: Schema.TemplateLiteral(PATIENT_REFERENCE_PREFIX, Schema.String),
          }),
        })
      )
    ),
  }),
  Schema.Struct({
    appId: Schema.NonEmptyString,
    patientId: Schema.OptionFromSelf(Schema.String),
  }),
  {
    strict: true,
    decode: ({ parameter: [{ valueString }, patient] }) => ({
      appId: valueString,
      patientId: Option.fromNullable(patient).pipe(
        Option.map(({ valueReference }) =>
          valueReference.reference.slice(PATIENT_REFERENCE_PREFIX.length)
        )
      ),
    }),
    encode: ({ appId, patientId }) => {
      const app = { name: 'appID' as const, valueString: appId }
      return {
        resourceType: 'Parameters' as const,
        parameter: Option.match(patientId, {
          onNone: () => [app] as const,
          onSome: (id) =>
            [
              app,
              {
                name: 'patient' as const,
                valueReference: { reference: `${PATIENT_REFERENCE_PREFIX}${id}` as const },
              },
            ] as const,
        }),
      }
    },
  }
).pipe(HttpApiSchema.withEncoding({ kind: 'Json', contentType: 'application/fhir+json' }))

/** The answer to a launch minted: its `launchID`, which the app is sent as `launch`. */
const LaunchMintedSchema = Schema.transformOrFail(
  ParametersJson,
  Schema.Struct({ launchId: Schema.NonEmptyString }),
  {
    strict: true,
    decode: (parameters, _, ast) =>
      Array.findFirst(parameters.parameter, ({ name }) => name === 'launchID').pipe(
        Option.flatMapNullable(({ valueString }) => valueString),
        Option.match({
          onNone: () => ParseResult.fail(new ParseResult.Type(ast, parameters, 'no launchID')),
          onSome: (launchId) => ParseResult.succeed({ launchId }),
        })
      ),
    encode: ({ launchId }) =>
      ParseResult.succeed({
        resourceType: 'Parameters' as const,
        parameter: [{ name: 'launchID', valueString: launchId }],
      }),
  }
)

/**
 * The server would not mint the launch: what its `outcome` said, when it
 * said anything a person can read.
 */
class SetContextRefused extends Schema.TaggedError<SetContextRefused>()('SetContextRefused', {
  outcomeText: Schema.OptionFromSelf(Schema.String),
}) {}

/** {@link SetContextRefused}, read from the `Parameters` a refusal carries. */
const SetContextRefusedSchema = Schema.transform(
  ParametersJson,
  Schema.typeSchema(SetContextRefused),
  {
    strict: true,
    decode: ({ parameter }) =>
      new SetContextRefused({
        outcomeText: Array.findFirst(parameter, ({ name }) => name === 'outcome').pipe(
          Option.flatMap(({ resource }) => operationOutcomeTextOf(resource))
        ),
      }),
    encode: ({ outcomeText }) => ({
      resourceType: 'Parameters' as const,
      parameter: [
        {
          name: 'outcome',
          resource: {
            resourceType: 'OperationOutcome',
            issue: [{ details: { text: Option.getOrElse(outcomeText, () => '') } }],
          },
        },
      ],
    }),
  }
)

/**
 * `404`: no client is registered for the app's `softwareId`, so the app isn't
 * set up on the server; what the `outcome` said, if anything, is kept.
 */
class AppNotRegistered extends Schema.TaggedError<AppNotRegistered>()('AppNotRegistered', {
  outcomeText: Schema.OptionFromSelf(Schema.String),
}) {}

/** {@link AppNotRegistered}, read from the `Parameters` a `404` carries. */
const AppNotRegisteredSchema = Schema.transform(
  SetContextRefusedSchema,
  Schema.typeSchema(AppNotRegistered),
  {
    strict: true,
    decode: ({ outcomeText }) => new AppNotRegistered({ outcomeText }),
    encode: ({ outcomeText }) => new SetContextRefused({ outcomeText }),
  }
)

const httpApiGroup = HttpApiGroup.make('set-context', { topLevel: false }).add(
  HttpApiEndpoint.post('SetContext', '/$set-context')
    .setPayload(SetContextRequestSchema)
    .addSuccess(LaunchMintedSchema)
    .addError(SetContextRefusedSchema, { status: 400 })
    .addError(InsufficientScopeSchema, { status: 403 })
    .addError(SetContextRefusedSchema, { status: 403 })
    .addError(AppNotRegisteredSchema, { status: 404 })
    .addError(SetContextRefusedSchema, { status: 409 })
    .addError(SetContextRefusedSchema, { status: 413 })
    .addError(SetContextRefusedSchema, { status: 415 })
    .addError(SetContextRefusedSchema, { status: 500 })
)

export { AppNotRegistered, httpApiGroup, SetContextRefused }
