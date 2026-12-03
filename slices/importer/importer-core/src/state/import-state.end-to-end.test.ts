// oxlint-disable import/max-dependencies -- runs the real handlers end to end, over a fake registry and server
import { HttpClient, HttpClientRequest, HttpClientResponse } from '@effect/platform'
import { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Deferred, Effect, Fiber, Layer, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as ReviewMachine from '../phases/review-machine.ts'
import * as IncomingRecord from '../pipeline/4-group/incoming-record.ts'
import type * as RecordKey from '../pipeline/4-group/record-key.ts'
import { matchAgainstServer } from '../pipeline/5-match/matcher.ts'
import * as ImportPlan from '../pipeline/plan/import-plan.ts'
import * as RecordChoice from '../pipeline/plan/record-choice.ts'
import {
  patientsPlannedIn,
  registry,
  REPORT_PICKS,
} from '../read/read-batch-copies.test-helpers.ts'
import { defaultFormatSettings } from '../registry.ts'
import { handleSideEffect } from './handle-side-effect.ts'
import * as ImportEvent from './import-event.ts'
import type * as ImportSideEffect from './import-side-effect.ts'
import { lifeLabsZoneChanged } from './import-state.test-helpers.ts'
import * as ImportState from './import-state.ts'

/**
 * Covers an import end to end, its state in a `Machine` with the real
 * handlers, over a fake registry and a server that holds nothing and
 * accepts every write: picks read, matched and reviewed; a write sent and
 * done; and a choice made while a read again is under way, kept when it
 * finishes.
 */

/**
 * A server that holds nothing and accepts every transaction, and the
 * requests it was sent: `search <Type>` per search, `read <urls>` per
 * batch of reads, `write <urls>` per transaction.
 */
const emptyServer = (): {
  readonly layer: Layer.Layer<FhirR4ResourcesHttpApiClient>
  readonly requests: string[]
} => {
  const requests: string[] = []
  const answer = (
    request: HttpClientRequest.HttpClientRequest,
    body: object
  ): HttpClientResponse.HttpClientResponse =>
    HttpClientResponse.fromWeb(
      request,
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/fhir+json' },
      })
    )
  const httpClient = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.mapRequest(
      HttpClient.make((request) => {
        const [, resourceType] = /\/(\w+)\/_search$/u.exec(request.url) ?? []
        if (resourceType !== undefined) {
          requests.push(`search ${resourceType}`)
          return Effect.succeed(
            answer(request, { resourceType: 'Bundle', type: 'searchset', entry: [] })
          )
        }
        const raw =
          request.body._tag === 'Uint8Array' ? new TextDecoder().decode(request.body.body) : ''
        // oxlint-disable-next-line typescript/no-unsafe-assignment -- the body of the client's own bundle
        const bundle: {
          readonly type: string
          readonly entry: readonly { readonly request: { readonly url: string } }[]
        } = JSON.parse(raw)
        const urls = bundle.entry.map(({ request: entry }) => entry.url).join(', ')
        const isWrite = bundle.type === 'transaction'
        requests.push(`${isWrite ? 'write' : 'read'} ${urls}`)
        return Effect.succeed(
          answer(request, {
            resourceType: 'Bundle',
            type: isWrite ? 'transaction-response' : 'batch-response',
            entry: bundle.entry.map(() => ({
              response: { status: isWrite ? '201 Created' : '404 Not Found' },
            })),
          })
        )
      }),
      HttpClientRequest.prependUrl('http://fhir.test')
    )
  )
  return { layer: FhirR4ResourcesHttpApiClient.layer.pipe(Layer.provide(httpClient)), requests }
}

/** The handlers of the machine: the registry's formats, matched against the server. */
const handle = (
  sideEffect: ImportSideEffect.Type
): Effect.Effect<ImportEvent.Type, never, FhirR4ResourcesHttpApiClient> =>
  handleSideEffect({ registry, matcher: matchAgainstServer }, sideEffect)

/** The plan under review at `state`'s phase, while it reviews. */
const reviewedPlanOf = ({ phase }: ImportState.Type): Option.Option<ImportPlan.Type> =>
  phase._tag === 'Reviewing' ? Option.some(phase.review.plannedBatch.plan) : Option.none()

/** A new import's machine under the default settings, each side effect run by `handleWith`. */
const machineOf = (
  handleWith: (
    sideEffect: ImportSideEffect.Type
  ) => Effect.Effect<ImportEvent.Type, never, FhirR4ResourcesHttpApiClient>
): Effect.Effect<Machine.Type<ImportState.Type, ImportEvent.Type, FhirR4ResourcesHttpApiClient>> =>
  Machine.make({
    initial: ImportState.initial(defaultFormatSettings),
    apply: ImportState.apply,
    handle: handleWith,
  })

/** The key of the Practitioner's record in `plan`, the record no setting changes. */
const practitionerKeyIn = (plan: ImportPlan.Type): RecordKey.Type =>
  Option.getOrThrow(
    Arr.findFirst(
      plan.entries,
      ({ record }) => IncomingRecord.resourceOf(record).resourceType === 'Practitioner'
    )
  ).record.key

/** The choice for the record under `key` in `plan`. */
const choiceIn = (plan: ImportPlan.Type, key: RecordKey.Type): Option.Option<RecordChoice.Type> =>
  Option.flatMap(ImportPlan.get(plan, key), ({ chosen }) => chosen)

describe('ImportState in a Machine, with the real handlers', () => {
  it('should read, match and review the picks delivered, then write the plan and be done when Import is asked', async () => {
    // Arrange
    const server = emptyServer()

    // Act
    const { reviewed, done } = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* machineOf(handle)
        yield* machine.deliver(ImportEvent.FilesPicked({ picks: REPORT_PICKS }))
        const atReview = yield* machine.state.get
        yield* machine.deliver(ImportEvent.Review({ event: ReviewMachine.Event.ImportAsked() }))
        return { reviewed: atReview, done: yield* machine.state.get }
      }).pipe(Effect.provide(server.layer))
    )

    // Assert
    expect({
      reviewed: reviewed.phase._tag,
      patients: Option.map(reviewedPlanOf(reviewed), patientsPlannedIn),
      done: done.phase._tag,
      writes: server.requests.filter((request) => request.startsWith('write')).length,
    }).toEqual({
      reviewed: 'Reviewing',
      patients: Option.some(['America/Toronto']),
      done: 'Done',
      writes: 1,
    })
  })

  it('should keep a choice delivered while a read again is under way on the plan it finishes as', async () => {
    // Arrange
    const server = emptyServer()

    // Act
    const { during, landed, key } = await Effect.runPromise(
      Effect.gen(function* () {
        const readingAgain = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const heldReadAgain = (
          sideEffect: ImportSideEffect.Type
        ): Effect.Effect<ImportEvent.Type, never, FhirR4ResourcesHttpApiClient> =>
          sideEffect._tag === 'Planning' && sideEffect.sideEffect._tag === 'ReadAgain'
            ? Deferred.succeed(readingAgain, undefined).pipe(
                Effect.zipRight(Deferred.await(release)),
                Effect.zipRight(handle(sideEffect))
              )
            : handle(sideEffect)
        const machine = yield* machineOf(heldReadAgain)
        yield* machine.deliver(ImportEvent.FilesPicked({ picks: REPORT_PICKS }))
        const practitioner = practitionerKeyIn(
          Option.getOrThrow(reviewedPlanOf(yield* machine.state.get))
        )
        const changed = yield* Effect.fork(machine.deliver(lifeLabsZoneChanged()))
        yield* Deferred.await(readingAgain)
        yield* machine.deliver(
          ImportEvent.Review({
            event: ReviewMachine.Event.ChoiceMade({
              keys: [practitioner],
              choice: RecordChoice.DontAdd(),
            }),
          })
        )
        const whileReadingAgain = yield* machine.state.get
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(changed)
        return { during: whileReadingAgain, landed: yield* machine.state.get, key: practitioner }
      }).pipe(Effect.provide(server.layer))
    )

    // Assert
    expect({
      readingAgain: during.phase._tag === 'Reviewing' && Option.isSome(during.phase.readingAgain),
      landed: landed.phase._tag === 'Reviewing' && Option.isNone(landed.phase.readingAgain),
      patients: Option.map(reviewedPlanOf(landed), patientsPlannedIn),
      chosen: Option.flatMap(reviewedPlanOf(landed), (plan) => choiceIn(plan, key)),
    }).toEqual({
      readingAgain: true,
      landed: true,
      patients: Option.some(['America/Vancouver']),
      chosen: Option.some(RecordChoice.DontAdd()),
    })
  })
})
