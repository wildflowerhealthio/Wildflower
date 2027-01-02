import {
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from '@effect/platform'
import { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import { Machine } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Deferred, Effect, Fiber, Layer, Option, Ref } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ImportPlan,
  IncomingRecord,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  IncomingResource,
  PlanEntry,
} from '../domain/index.ts'
import { FindCandidates, FindExternalReferenceTargets } from '../planning/index.ts'
import { ReviewMachine } from '../review/index.ts'
import { IN_READER_TIME_ZONE } from '../testing/planned-batch.test-helpers.ts'
import {
  patientsPlannedIn,
  registry,
  registryReadingABinary,
  REPORT_PICKS,
} from '../testing/read-picked-files.test-helpers.ts'
import { apply } from './apply.ts'
import { handleSideEffect } from './handle-side-effect.ts'
import { Event, type SideEffect } from './import-machine.ts'
import { lifeLabsZoneChanged } from './import-state.test-helpers.ts'
import { initial, type State } from './import-state.ts'

/**
 * Covers an import end to end, its state in a `Machine` with the real
 * handlers, over a fake registry and a server that starts holding nothing
 * and keeps every write: picks read, given candidates and reviewed; a write
 * sent and done; a choice made while a read again is under way, carried over when it
 * finishes; a Save as new not carried over once a write that got no answer has
 * landed its record; a record with no identifier written again under its
 * minted id once the server is read again after such a write; and a read
 * again's plan aborted when the import starts over.
 */

/**
 * A server that starts holding nothing, keeps what each transaction writes
 * and answers a read with it, and the requests it was sent: `search <Type>`
 * per search, `read <urls>` per batch of reads, `write <urls>` per
 * transaction. It finds nothing by search. With `writesAnswered` false, it
 * keeps each transaction's resources but its answer never comes back, the
 * round trip failing in transport, so the write is `Unanswered` though it
 * landed.
 */
const fakeServer = ({
  writesAnswered,
}: {
  readonly writesAnswered: boolean
}): {
  readonly layer: Layer.Layer<FhirR4ResourcesHttpApiClient>
  readonly requests: string[]
} => {
  const requests: string[] = []
  const held = new Map<string, unknown>()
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
          readonly entry: readonly {
            readonly request: { readonly url: string }
            readonly resource?: unknown
          }[]
        } = JSON.parse(raw)
        const urls = bundle.entry.map(({ request: entry }) => entry.url).join(', ')
        const isWrite = bundle.type === 'transaction'
        requests.push(`${isWrite ? 'write' : 'read'} ${urls}`)
        if (isWrite) {
          for (const { request: entry, resource } of bundle.entry) held.set(entry.url, resource)
          if (!writesAnswered) {
            return Effect.fail(
              new HttpClientError.RequestError({ request, reason: 'Transport', cause: 'no answer' })
            )
          }
        }
        return Effect.succeed(
          answer(request, {
            resourceType: 'Bundle',
            type: isWrite ? 'transaction-response' : 'batch-response',
            entry: bundle.entry.map(({ request: entry }) => {
              if (isWrite) return { response: { status: '201 Created' } }
              const resource = held.get(entry.url)
              return resource === undefined
                ? { response: { status: '404 Not Found' } }
                : { response: { status: '200 OK' }, resource }
            }),
          })
        )
      }),
      HttpClientRequest.prependUrl('http://fhir.test')
    )
  )
  return { layer: FhirR4ResourcesHttpApiClient.layer.pipe(Layer.provide(httpClient)), requests }
}

/** The handlers of a machine reading with `readRegistry`'s formats: candidates found on the server, reading in the tests' reader's time zone. */
const handleReadingWith =
  (readRegistry: typeof registry) =>
  (sideEffect: SideEffect): Effect.Effect<Event, never, FhirR4ResourcesHttpApiClient> =>
    handleSideEffect(
      {
        registry: readRegistry,
        findCandidates: FindCandidates.findCandidatesOnServer,
        findExternalReferenceTargets:
          FindExternalReferenceTargets.findExternalReferenceTargetsOnServer,
      },
      sideEffect
    ).pipe(Effect.provide(IN_READER_TIME_ZONE))

/** The handlers of the machine: the planning tests' registry's formats. */
const handle = handleReadingWith(registry)

/** The plan under review at `state`'s phase, while it reviews. */
const reviewedPlanOf = (state: State): Option.Option<ImportPlan.Type> =>
  state._tag === 'Reviewing' ? Option.some(state.reviewing.review.plan) : Option.none()

/** A new import's machine, each side effect run by `handleWith`. */
const machineOf = (
  handleWith: (sideEffect: SideEffect) => Effect.Effect<Event, never, FhirR4ResourcesHttpApiClient>
): Effect.Effect<Machine.Type<State, Event, FhirR4ResourcesHttpApiClient>> =>
  Machine.make({
    initial,
    apply,
    handle: handleWith,
  })

/** The key of the Practitioner's record in `plan`, the record no setting changes. */
const practitionerKeyIn = (plan: ImportPlan.Type): RecordKey.Type =>
  RecordKeyed.keyOf(
    Option.getOrThrow(
      Arr.findFirst(
        plan.entries,
        (entry) => IncomingResource.resourceTypeOf(entry) === 'Practitioner'
      )
    )
  )

/** The choice for the record under `key` in `plan`. */
const choiceIn = (plan: ImportPlan.Type, key: RecordKey.Type): Option.Option<RecordChoice.Type> =>
  Option.flatMap(ImportPlan.get(plan, key), ({ chosen }) => chosen)

describe('ImportMachine in a Machine, with the real handlers', () => {
  it('should read, match and review the picks delivered, then write the plan and be done when a write is asked', async () => {
    // Arrange
    const server = fakeServer({ writesAnswered: true })

    // Act
    const { reviewed, done } = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* machineOf(handle)
        yield* machine.deliver(Event.FilesPicked({ picks: REPORT_PICKS }))
        const atReview = yield* machine.state.get
        yield* machine.deliver(Event.ReviewMachine({ event: ReviewMachine.Event.WriteAsked() }))
        return { reviewed: atReview, done: yield* machine.state.get }
      }).pipe(Effect.provide(server.layer))
    )

    // Assert
    expect({
      reviewed: reviewed._tag,
      patients: Option.map(reviewedPlanOf(reviewed), patientsPlannedIn),
      done: done._tag,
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
    const server = fakeServer({ writesAnswered: true })

    // Act
    const { during, landed, key } = await Effect.runPromise(
      Effect.gen(function* () {
        const readingAgain = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const heldReadAgain = (
          sideEffect: SideEffect
        ): Effect.Effect<Event, never, FhirR4ResourcesHttpApiClient> =>
          sideEffect._tag === 'PlanningMachine' && sideEffect.sideEffect._tag === 'ReadFilesAgain'
            ? Deferred.succeed(readingAgain, undefined).pipe(
                Effect.zipRight(Deferred.await(release)),
                Effect.zipRight(handle(sideEffect))
              )
            : handle(sideEffect)
        const machine = yield* machineOf(heldReadAgain)
        yield* machine.deliver(Event.FilesPicked({ picks: REPORT_PICKS }))
        const practitioner = practitionerKeyIn(
          Option.getOrThrow(reviewedPlanOf(yield* machine.state.get))
        )
        const changed = yield* Effect.fork(machine.deliver(lifeLabsZoneChanged()))
        yield* Deferred.await(readingAgain)
        yield* machine.deliver(
          Event.ReviewMachine({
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
      readingAgain: during._tag === 'Reviewing' && Option.isSome(during.readAgain),
      landed: landed._tag === 'Reviewing' && Option.isNone(landed.readAgain),
      patients: Option.map(reviewedPlanOf(landed), patientsPlannedIn),
      chosen: Option.flatMap(reviewedPlanOf(landed), (plan) => choiceIn(plan, key)),
    }).toEqual({
      readingAgain: true,
      landed: true,
      patients: Option.some(['America/Vancouver']),
      chosen: Option.some(RecordChoice.DontAdd()),
    })
  })

  it('should not carry over a Save as new whose record a write that got no answer landed, and name its key among the choices not carried over', async () => {
    // Arrange — the server keeps the transaction but its answer never comes back
    const server = fakeServer({ writesAnswered: false })

    // Act
    const { unanswered, landed, key } = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* machineOf(handle)
        yield* machine.deliver(Event.FilesPicked({ picks: REPORT_PICKS }))
        const practitioner = practitionerKeyIn(
          Option.getOrThrow(reviewedPlanOf(yield* machine.state.get))
        )
        yield* machine.deliver(
          Event.ReviewMachine({
            event: ReviewMachine.Event.ChoiceMade({
              keys: [practitioner],
              choice: RecordChoice.SaveAsNewRecord(),
            }),
          })
        )
        yield* machine.deliver(Event.ReviewMachine({ event: ReviewMachine.Event.WriteAsked() }))
        const afterWrite = yield* machine.state.get
        yield* machine.deliver(lifeLabsZoneChanged())
        return { unanswered: afterWrite, landed: yield* machine.state.get, key: practitioner }
      }).pipe(Effect.provide(server.layer))
    )

    // Assert
    const practitionerEntry = Option.flatMap(reviewedPlanOf(landed), (plan) =>
      ImportPlan.get(plan, key)
    )
    expect({
      unanswered:
        unanswered._tag === 'Reviewing'
          ? Option.map(unanswered.lastWriteFailure, ({ _tag }) => _tag)
          : Option.none(),
      chosen: Option.flatMap(practitionerEntry, ({ chosen }) => chosen),
      idsOfMatches: Option.map(practitionerEntry, (entry) =>
        PlanEntry.matchesOf(entry).map(({ resource }) => resource.id)
      ),
      choicesNotCarriedOver:
        landed._tag === 'Reviewing' ? landed.reviewing.choicesNotCarriedOver : [],
    }).toEqual({
      unanswered: Option.some('Unanswered'),
      chosen: Option.none(),
      idsOfMatches: Option.map(practitionerEntry, ({ record }) => [
        IncomingRecord.provisionalIdOf(record).id,
      ]),
      choicesNotCarriedOver: [key],
    })
  })

  it('should send no second write, and say it would replace stored records, when a write is asked again after one that got no answer landed', async () => {
    // Arrange — the server keeps the transaction but its answer never comes back
    const server = fakeServer({ writesAnswered: false })

    // Act
    const { askedAgain, writes } = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* machineOf(handle)
        yield* machine.deliver(Event.FilesPicked({ picks: REPORT_PICKS }))
        yield* machine.deliver(Event.ReviewMachine({ event: ReviewMachine.Event.WriteAsked() }))
        yield* machine.deliver(Event.ReviewMachine({ event: ReviewMachine.Event.WriteAsked() }))
        return {
          askedAgain: yield* machine.state.get,
          writes: server.requests.filter((request) => request.startsWith('write ')),
        }
      }).pipe(Effect.provide(server.layer))
    )

    // Assert — every record was saved as new on the empty server, so each one the write landed is named
    const lastWriteFailure =
      askedAgain._tag === 'Reviewing' ? askedAgain.lastWriteFailure : Option.none()
    expect({
      writes,
      wouldReplace: Option.map(lastWriteFailure, (failure) =>
        failure._tag === 'WouldReplaceStoredRecords'
          ? `write ${failure.literalReferences.join(', ')}`
          : failure._tag
      ),
    }).toEqual({ writes: [writes[0]], wouldReplace: Option.fromNullable(writes[0]) })
  })

  it('should write a record with no identifier again under its minted id, and nothing else, once the server is read again after a write that got no answer landed', async () => {
    // Arrange — the server keeps the transaction but its answer never comes back
    const server = fakeServer({ writesAnswered: false })
    const askWrite = Event.ReviewMachine({ event: ReviewMachine.Event.WriteAsked() })

    // Act — the write lands unanswered, is asked again and refused, the server is read again, and it is asked once more
    const { refused, writes } = await Effect.runPromise(
      Effect.gen(function* () {
        const machine = yield* machineOf(handleReadingWith(registryReadingABinary))
        yield* machine.deliver(Event.FilesPicked({ picks: REPORT_PICKS }))
        yield* machine.deliver(askWrite)
        yield* machine.deliver(askWrite)
        const afterSecondAsk = yield* machine.state.get
        yield* machine.deliver(Event.ReadAgainAsked())
        yield* machine.deliver(askWrite)
        return {
          refused: afterSecondAsk,
          writes: server.requests.filter((request) => request.startsWith('write ')),
        }
      }).pipe(Effect.provide(server.layer))
    )

    // Assert — the refusal names no Binary, and the last write is the Binary alone, under the id the first wrote it under
    const [firstWrite = ''] = writes
    const binaryWritten = /Binary\/[\w-]+/u.exec(firstWrite)?.[0]
    expect({
      refusedForABinary:
        refused._tag === 'Reviewing'
          ? Option.map(refused.lastWriteFailure, (failure) =>
              failure._tag === 'WouldReplaceStoredRecords'
                ? failure.literalReferences.some((literal) => literal.startsWith('Binary/'))
                : failure._tag
            )
          : Option.none(),
      writes,
    }).toEqual({
      refusedForABinary: Option.some(false),
      writes: [firstWrite, `write ${binaryWritten}`],
    })
  })

  it("should abort a read again's plan under way when the import starts over, sending the server nothing more", async () => {
    // Arrange
    const server = fakeServer({ writesAnswered: true })

    // Act — the read again's plan is held when the import starts over, and released after
    const { interrupted, requestsSinceReview, landed } = await Effect.runPromise(
      Effect.gen(function* () {
        const planningAgain = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        const planningAgainInterrupted = yield* Deferred.make<void>()
        const plansStarted = yield* Ref.make(0)
        const heldPlanAgain = (
          sideEffect: SideEffect
        ): Effect.Effect<Event, never, FhirR4ResourcesHttpApiClient> =>
          sideEffect._tag === 'PlanningMachine' && sideEffect.sideEffect._tag === 'PlanBatch'
            ? Effect.flatMap(
                Ref.updateAndGet(plansStarted, (count) => count + 1),
                (count) =>
                  count === 1
                    ? handle(sideEffect)
                    : Deferred.succeed(planningAgain, undefined).pipe(
                        Effect.zipRight(Deferred.await(release)),
                        Effect.onInterrupt(() =>
                          Deferred.succeed(planningAgainInterrupted, undefined)
                        ),
                        Effect.zipRight(handle(sideEffect))
                      )
              )
            : handle(sideEffect)
        const machine = yield* machineOf(heldPlanAgain)
        yield* machine.deliver(Event.FilesPicked({ picks: REPORT_PICKS }))
        const requestsAtReview = server.requests.length
        const changed = yield* Effect.fork(machine.deliver(lifeLabsZoneChanged()))
        yield* Deferred.await(planningAgain)
        yield* machine.deliver(Event.StartedOver())
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(changed)
        return {
          interrupted: yield* Deferred.isDone(planningAgainInterrupted),
          requestsSinceReview: server.requests.slice(requestsAtReview),
          landed: yield* machine.state.get,
        }
      }).pipe(Effect.provide(server.layer))
    )

    // Assert
    expect({ interrupted, requestsSinceReview, landed: landed._tag }).toEqual({
      interrupted: true,
      requestsSinceReview: [],
      landed: 'Picking',
    })
  })
})
