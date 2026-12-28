import { InsufficientScopeSchema } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Data, Match, Option, Schema } from 'effect'

/**
 * Why a launch didn't open its app, carried to the home screen in
 * `?launchError`, from this tab's launch or from the launch route's.
 */
const LaunchErrorBody = Schema.Union(
  /** The sign-in lacks `wildflower/launch`. */
  InsufficientScopeSchema,
  /** The server would not mint the launch; what its `outcome` said, if anything. */
  Schema.Struct({
    error: Schema.Literal('SetContextRefused'),
    appName: Schema.String,
    serverSaid: Schema.optional(Schema.String),
  }),
  /** The server has no `$set-context`: it is older than this launcher. */
  Schema.Struct({ error: Schema.Literal('ServerTooOld') }),
  /** The launch route's entry isn't on the home screen, or can't be opened from here. */
  Schema.Struct({ error: Schema.Literal('NotOnHomeScreen') }),
  /** The launch failed some other way: the request, most likely. */
  Schema.Struct({ error: Schema.Literal('LaunchFailed'), appName: Schema.String })
)
type LaunchErrorBody = typeof LaunchErrorBody.Type

/** The `?launchError` wire: URL-safe base64 (unpadded) of the body as UTF-8 JSON. */
const LaunchErrorParameter = Schema.compose(
  Schema.StringFromBase64Url,
  Schema.parseJson(LaunchErrorBody)
)

/** The body as the `?launchError` parameter value. */
const encodeLaunchError: (body: LaunchErrorBody) => string = Schema.encodeSync(LaunchErrorParameter)

const decodeLaunchError = Schema.decodeUnknownOption(LaunchErrorParameter)

/** What the home screen shows for a launch that didn't open its app. */
type LaunchProblem = Data.TaggedEnum<{
  /** The sign-in lacks a scope: the app's own renderer names it. */
  NotAllowed: { readonly insufficientScope: typeof InsufficientScopeSchema.Type }
  /** A plain sentence, and the server's own words beneath it as detail, when it gave any. */
  Refused: { readonly message: string; readonly serverSaid: Option.Option<string> }
  /** The server is too old for this launcher: the whole page says so. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ServerTooOld: Record<never, never>
}>
const LaunchProblem = Data.taggedEnum<LaunchProblem>()

const refused = (message: string): LaunchProblem =>
  LaunchProblem.Refused({ message, serverSaid: Option.none() })

/**
 * What the home screen shows for a `?launchError` value: none without one,
 * and a plain sentence for one that does not decode.
 */
const launchProblemOf = (parameter: string | undefined): Option.Option<LaunchProblem> =>
  Option.fromNullable(parameter).pipe(
    Option.filter((value) => value !== ''),
    Option.map((value) =>
      decodeLaunchError(value).pipe(
        Option.map((body) =>
          Match.value(body).pipe(
            Match.when({ error: 'InsufficientScope' }, (insufficientScope) =>
              LaunchProblem.NotAllowed({ insufficientScope })
            ),
            Match.when({ error: 'SetContextRefused' }, ({ appName, serverSaid }) =>
              LaunchProblem.Refused({
                message: `Your server wouldn’t open ${appName}.`,
                serverSaid: Option.fromNullable(serverSaid),
              })
            ),
            Match.when({ error: 'ServerTooOld' }, () => LaunchProblem.ServerTooOld()),
            Match.when({ error: 'NotOnHomeScreen' }, () =>
              refused('That app isn’t on your home screen any more.')
            ),
            Match.when({ error: 'LaunchFailed' }, ({ appName }) =>
              refused(`Couldn’t open ${appName}. Try again in a moment.`)
            ),
            Match.exhaustive
          )
        ),
        Option.getOrElse(() => refused('That app couldn’t be opened.'))
      )
    )
  )

export { encodeLaunchError, LaunchErrorBody, LaunchProblem, launchProblemOf }
