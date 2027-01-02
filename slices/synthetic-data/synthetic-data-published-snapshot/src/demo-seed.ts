import { StoredResource } from '@wildflowerhealthio/fhir-r4-in-process-server'
import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Snapshot } from '@wildflowerhealthio/synthetic-data-core-js'
import { Array as Arr, DateTime, Effect, Schema } from 'effect'

import { fetcherAt, PUBLISHED_SNAPSHOT_ADDRESS } from './snapshot-files.ts'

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

/** The people a demo starts with, unless its app asks for others: everyone the data repo publishes. */
const PUBLISHED_DEMO_PEOPLE: SnapshotPeople = {
  snapshotRoot: new URL(PUBLISHED_SNAPSHOT_ADDRESS),
  memberKeys: new Set(['warren', 'tyra', 'beau', 'fern']),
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

/** The members of `header` that `memberKeys` names, once checked to be everyone it names. */
const membersNamed =
  (memberKeys: ReadonlySet<string>) =>
  (
    header: Snapshot.Header.Header
  ): Effect.Effect<readonly Snapshot.Header.MemberListing[], Snapshot.Reader.UnreadableFile> => {
    const members = header.people.filter(({ key }) => memberKeys.has(key))
    const listedKeys = new Set(members.map(({ key }) => key))
    const unlistedKeys = [...memberKeys].filter((key) => !listedKeys.has(key))
    return unlistedKeys.length === 0
      ? Effect.succeed(members)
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
    const header = yield* Snapshot.Reader.readHeader(fetcher)
    const members = yield* membersNamed(memberKeys)(header)
    const resources = yield* Snapshot.Reader.readMemberResources(fetcher, members).pipe(
      Effect.mapError(Arr.headNonEmpty)
    )
    return resources.map(seedResourceAsOf(header.asOf))
  })

export { fetchDemoSeed, PUBLISHED_DEMO_PEOPLE, type SnapshotPeople }
