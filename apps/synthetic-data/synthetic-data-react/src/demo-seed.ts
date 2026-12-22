import { StoredResource } from '@wildflowerhealthio/fhir-r4-in-process-server'
import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Snapshot } from '@wildflowerhealthio/synthetic-data-core-js'
import { DateTime, Effect, Schema } from 'effect'

import { fetcherAt, PUBLISHED_SNAPSHOT_ADDRESS, READ_CONCURRENCY } from './snapshot-files.ts'

/**
 * What an in-browser demo's FHIR server starts with: some of a published
 * snapshot's people, fetched live and handed over as the resources
 * `fhir-r4-in-process-server`'s `Server.make` is seeded with.
 *
 * @remarks
 * An entry of its own, with no React in it, so an app can load it only when
 * a demo is opened.
 *
 * @packageDocumentation
 */

/** Some of a snapshot's people: where it is published, and their keys in its header. */
interface SnapshotPeople {
  /** The snapshot's root, ending in `/`. */
  readonly snapshotRoot: URL
  readonly memberKeys: ReadonlySet<string>
}

/**
 * The people a demo starts with, unless its app asks for others.
 *
 * @remarks
 * `tyra` is left out for her size. Every resource is a file of its own, and
 * her watch history makes 2,157 of them against 203 for these three together.
 * GitHub Pages rate-limits a visitor (429, seen after about 2,500 requests in
 * a minute), so a demo that fetched her could fail when opened twice.
 */
const PUBLISHED_DEMO_PEOPLE: SnapshotPeople = {
  snapshotRoot: new URL(PUBLISHED_SNAPSHOT_ADDRESS),
  memberKeys: new Set(['warren', 'beau', 'fern']),
}

const encodeResource = Schema.encodeSync(FhirResourceSchema)

const decodeSeedResource = Schema.decodeUnknownSync(StoredResource.IdentifiedResource)

/**
 * `resource` as the server is seeded with it: its FHIR JSON, last updated
 * when it says, or at `asOf` when it does not say. A demo's records then read
 * as old as their story, not as written when the demo was opened.
 */
const seedResourceAsOf =
  (asOf: DateTime.Utc) =>
  (resource: Snapshot.Entry.StoredResource): StoredResource.IdentifiedResource => {
    const { meta, ...json } = encodeResource(resource)
    return decodeSeedResource({
      ...json,
      meta: { ...meta, lastUpdated: meta?.lastUpdated ?? DateTime.formatIso(asOf) },
    })
  }

/** `header`, once checked to list everyone `memberKeys` names. */
const headerListing =
  (memberKeys: ReadonlySet<string>) =>
  (
    header: Snapshot.Header.Header
  ): Effect.Effect<Snapshot.Header.Header, Snapshot.Reader.UnreadableFile> => {
    const listedKeys = new Set(header.people.map(({ key }) => key))
    const unlistedKeys = [...memberKeys].filter((key) => !listedKeys.has(key))
    return unlistedKeys.length === 0
      ? Effect.succeed(header)
      : Effect.fail(
          new Snapshot.Reader.UnreadableFile({
            path: Snapshot.Header.PATH,
            reason: `It does not list ${unlistedKeys.join(', ')}.`,
          })
        )
  }

/**
 * Every resource of `people`, fetched from their snapshot, each once, in no
 * order that matters: a server is seeded with all of them at once.
 *
 * @returns The resources; the first `UnreadableFile` for a snapshot that
 *   does not list everyone asked for, or a file that cannot be fetched or read
 */
const fetchDemoSeed = ({
  snapshotRoot,
  memberKeys,
}: SnapshotPeople): Effect.Effect<
  readonly StoredResource.IdentifiedResource[],
  Snapshot.Reader.UnreadableFile
> =>
  Effect.gen(function* () {
    const fetcher = fetcherAt(snapshotRoot)
    const header = yield* Snapshot.Reader.readHeader(fetcher).pipe(
      Effect.flatMap(headerListing(memberKeys))
    )
    const resources = yield* Effect.forEach(
      Snapshot.Header.pathsOf(header, memberKeys).resources,
      (path) => Snapshot.Reader.readResource(fetcher, path),
      { concurrency: READ_CONCURRENCY }
    )
    return resources.map(seedResourceAsOf(header.asOf))
  })

export { fetchDemoSeed, PUBLISHED_DEMO_PEOPLE, type SnapshotPeople }
