// @vitest-environment node
import { Server, StoredResource } from '@wildflowerhealthio/fhir-r4-in-process-server'
import {
  IN_PROCESS_BASE_URL,
  inProcessSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/in-process'
import { persistTransactionBundle } from '@wildflowerhealthio/fhir-r4/clients'
import { formatRegistry } from '@wildflowerhealthio/importer-core/formats'
import {
  asTickedAtFirst,
  importWithSuggestions,
} from '@wildflowerhealthio/importer-core/import-with-suggestions'
import {
  FindCandidates,
  FindExternalReferenceTargets,
} from '@wildflowerhealthio/importer-core/planning'
import type { PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import {
  extractorReadingPrintedText,
  GOLDEN_CASES,
  type GoldenCase,
} from '@wildflowerhealthio/synthetic-data-core-js/test-helpers'
import { Array as Arr, Effect, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

/**
 * Covers that importing the same files again writes nothing: each import
 * golden's picks imported with every suggestion taken onto an empty server
 * inside the process, the records presumed one person combined, then imported the same way onto what that wrote.
 */

/** The golden whose `Binary`, a keyless record, is written again (#1888). */
const GOLDEN_WRITING_ITS_BINARY_AGAIN = 'fhir-document-har'

/** `picks` imported onto `server` with every suggestion taken, matched against what it holds, and written. */
const importOnto = async (
  server: Server.Type,
  picks: readonly PickedFile.NamedBytes[]
): Promise<void> => {
  const { runSmart } = inProcessSmartRuntime({ server, launchPatientId: Option.none() })
  const { resources } = await runSmart(
    importWithSuggestions(
      formatRegistry,
      picks,
      FindCandidates.findCandidatesOnServer,
      FindExternalReferenceTargets.findExternalReferenceTargetsOnServer,
      asTickedAtFirst
    ).pipe(Effect.provide(extractorReadingPrintedText))
  )
  const outcomes = await runSmart(persistTransactionBundle(resources))
  expect(outcomes.every(({ ok }) => ok)).toBe(true)
}

/** Every resource `server` holds, as stored, versions included. */
const storedOn = (server: Server.Type): readonly unknown[] =>
  Effect.runSync(server.storedResources).map(StoredResource.jsonOf)

/** What the server holds after a golden's picks are imported once, and after they are imported again. */
const storedAfterEachImport = async ({
  picks,
}: GoldenCase): Promise<{
  readonly afterFirst: readonly unknown[]
  readonly afterSecond: readonly unknown[]
}> => {
  const server = Effect.runSync(Server.make({ baseUrl: IN_PROCESS_BASE_URL, seedResources: [] }))
  const picked = await Effect.runPromise(picks)
  await importOnto(server, picked)
  const afterFirst = storedOn(server)
  await importOnto(server, picked)
  return { afterFirst, afterSecond: storedOn(server) }
}

const [writingNothingAgain, knownToWriteAgain] = Arr.partition(
  GOLDEN_CASES,
  ({ name }) => name === GOLDEN_WRITING_ITS_BINARY_AGAIN
)

describe('the same files imported again onto what their first import wrote', () => {
  it.each(writingNothingAgain)('writes nothing for the $name golden’s picks', async (golden) => {
    const { afterFirst, afterSecond } = await storedAfterEachImport(golden)

    expect(afterFirst).not.toHaveLength(0)
    expect(afterSecond).toStrictEqual(afterFirst)
  })

  it.fails.each(knownToWriteAgain)(
    'writes nothing for the $name golden’s picks (#1888)',
    async (golden) => {
      const { afterFirst, afterSecond } = await storedAfterEachImport(golden)

      expect(afterSecond).toStrictEqual(afterFirst)
    }
  )
})
