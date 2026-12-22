import { useRunAuthed } from '@wildflowerhealthio/fhir-r4-react'
import { type EntryOutcome, persistBatchBundle } from '@wildflowerhealthio/fhir-r4/clients'
import { Snapshot } from '@wildflowerhealthio/synthetic-data-core-js'
import { fetcherAt } from '@wildflowerhealthio/synthetic-data-published-snapshot'
import { Effect, Either } from 'effect'
import { useCallback, useRef, useState } from 'react'

/**
 * The load: read the chosen members' files back into the resources the import
 * wrote, and only when every one reads, write them to the connected FHIR
 * server.
 *
 * @remarks
 * Reading comes first and finishes whole. A file that cannot be fetched, a
 * member's file that does not hold exactly the resources the header lists as
 * theirs, or a source file that is not the bytes its attachment describes
 * stops the load before anything is written, so a load never leaves half a
 * record set on the server over a bad file.
 *
 * The write is `Snapshot.WriteOrder.bundlesOf`'s bundles, one `persistBatchBundle`
 * after another, so every resource is stored after the resources it
 * references. A bundle's error channel is `never`: a rejected entry is an
 * outcome like any other, and the next bundle still goes.
 *
 * @packageDocumentation
 */

/** Where a load is. */
type LoadState =
  | { readonly _tag: 'idle' }
  | { readonly _tag: 'reading'; readonly read: number; readonly total: number }
  | { readonly _tag: 'writing'; readonly written: number; readonly total: number }
  /** Some files did not read; nothing was written. */
  | { readonly _tag: 'unreadable'; readonly failures: readonly Snapshot.Reader.UnreadableFile[] }
  /** Every bundle was submitted; one outcome per resource, in write order. */
  | { readonly _tag: 'done'; readonly outcomes: readonly EntryOutcome.Type[] }
  /** The load stopped on something other than a file or an entry: a defect. */
  | { readonly _tag: 'failed'; readonly error: unknown }

/** What the screen drives a load through. */
interface SnapshotLoad {
  readonly state: LoadState
  /** Load every resource of `members`, whom the snapshot at `root` lists. */
  readonly load: (root: URL, members: readonly Snapshot.Header.MemberListing[]) => void
  /** Back to `idle`, dropping a load still running. */
  readonly reset: () => void
}

/** Whether a load is running, so the form that starts one is locked. */
const isLoadRunning = (state: LoadState): boolean =>
  state._tag === 'reading' || state._tag === 'writing'

/** How many files reading `members` fetches: one each, and each file their records came from. */
const fileCountOf = (members: readonly Snapshot.Header.MemberListing[]): number =>
  new Set(members.flatMap(({ bundle, staticFiles }) => [bundle, ...staticFiles])).size

/** `fetcher`, running `onFetched` as each fetch ends, whether or not the file arrived. */
const reportingEachFetch = (
  fetcher: Snapshot.Reader.FileFetcher,
  onFetched: () => void
): Snapshot.Reader.FileFetcher => ({
  text: (path) => fetcher.text(path).pipe(Effect.ensuring(Effect.sync(onFetched))),
  bytes: (path) => fetcher.bytes(path).pipe(Effect.ensuring(Effect.sync(onFetched))),
})

/**
 * Drive loads of a snapshot into the FHIR server the route context's authed
 * runner writes to (`fhir-r4-react`'s `useRunAuthed`). Mount under the host
 * app's router.
 */
const useSnapshotLoad = (): SnapshotLoad => {
  const runAuthed = useRunAuthed()
  const [state, setState] = useState<LoadState>({ _tag: 'idle' })
  // The load a state update belongs to: a reset or a newer load makes an
  // older one's updates stale.
  const latest = useRef(0)

  const load = useCallback(
    (root: URL, members: readonly Snapshot.Header.MemberListing[]): void => {
      latest.current += 1
      const ticket = latest.current
      const update = (next: LoadState): void => {
        if (latest.current === ticket) setState(next)
      }
      const fileCount = fileCountOf(members)
      let read = 0
      update({ _tag: 'reading', read, total: fileCount })
      const fetcher = reportingEachFetch(fetcherAt(root), () => {
        read += 1
        update({ _tag: 'reading', read, total: fileCount })
      })

      const writeEvery = (resources: readonly Snapshot.Entry.StoredResource[]): Promise<void> => {
        const outcomes: EntryOutcome.Type[] = []
        const total = resources.length
        update({ _tag: 'writing', written: 0, total })
        const writeBundles = Effect.forEach(
          Snapshot.WriteOrder.bundlesOf(resources),
          (bundle) =>
            persistBatchBundle(bundle).pipe(
              Effect.tap((entries) =>
                Effect.sync(() => {
                  outcomes.push(...entries)
                  update({ _tag: 'writing', written: outcomes.length, total })
                })
              )
            ),
          { discard: true }
        )
        return runAuthed(writeBundles).then(() => {
          update({ _tag: 'done', outcomes })
        })
      }

      void Effect.runPromise(Effect.either(Snapshot.Reader.readMemberResources(fetcher, members)))
        .then((readResult) => {
          if (Either.isLeft(readResult)) {
            update({ _tag: 'unreadable', failures: readResult.left })
            return undefined
          }
          return latest.current === ticket ? writeEvery(readResult.right) : undefined
        })
        .catch((error: unknown) => {
          update({ _tag: 'failed', error })
        })
    },
    [runAuthed]
  )

  const reset = useCallback((): void => {
    latest.current += 1
    setState({ _tag: 'idle' })
  }, [])

  return { state, load, reset }
}

export { isLoadRunning, type LoadState, type SnapshotLoad, useSnapshotLoad }
