import {
  Array as Arr,
  Effect,
  Either,
  HashMap,
  HashSet,
  Option,
  Order,
  pipe,
  Predicate,
  Record as Rec,
} from 'effect'

import * as Interaction from '../entities/interaction.ts'
import * as Refusal from '../entities/refusal.ts'
import * as StoredResource from '../entities/stored-resource.ts'
import { interactionOfBundleEntry } from './interaction-of-request.ts'

/**
 * What a transaction's entries do, settled before any is applied (R4 §
 * http.html#trules): each read as its interaction, each reference to another
 * entry made that entry's literal, no resource written twice, and the whole
 * in the order the server applies it.
 *
 * @packageDocumentation
 */

/** An entry's interaction, and where the entry stands in the Bundle. */
interface PlannedEntry {
  readonly entryIndex: number
  readonly interaction: Interaction.Type
}

/** What an entry's `fullUrl` starts with when it names a resource only within its Bundle. */
const BUNDLE_LOCAL_URL_START = 'urn:uuid:'

/** The order a transaction applies its entries in: creates, then updates, then what reads. */
const applicationRankOf: (interaction: Interaction.Type) => number = Interaction.match({
  Create: () => 0,
  Update: () => 1,
  Read: () => 2,
  Search: () => 2,
  Batch: () => 2,
  Transaction: () => 2,
})

const inApplicationOrder = Order.mapInput(Order.number, ({ interaction }: PlannedEntry) =>
  applicationRankOf(interaction)
)

/**
 * What `entry` asks, or the transaction's refusal when it asks nothing the
 * server has. HFS reads an `If-Match` only as it applies the entry, so one that
 * names no version is refused as an applied entry is.
 */
const interactionOfEntry = (
  { request }: Interaction.TransactionEntry,
  entryIndex: number
): Either.Either<Interaction.Type, Refusal.Type> =>
  Either.mapLeft(interactionOfBundleEntry(request), (refusal) =>
    Refusal.is('MalformedIfMatch')(refusal)
      ? Refusal.TransactionEntryRefused({ entryIndex, refusal })
      : Refusal.TransactionEntryUnreadable({ entryIndex, refusal })
  )

/**
 * `interaction` with a create turned into the write of its resource under a
 * new id from `newIdFor`, so that other entries can name it before it is
 * written.
 */
const withNewIdAssigned = (
  interaction: Interaction.Type,
  newIdFor: (resourceType: string) => Effect.Effect<StoredResource.Id>
): Effect.Effect<Interaction.Type> =>
  Interaction.match(interaction, {
    Create: ({ resource }) =>
      Effect.map(newIdFor(resource.resourceType), (id) =>
        Interaction.Update({ resource: { ...resource, id }, expectedVersion: Option.none() })
      ),
    Update: Effect.succeed,
    Read: Effect.succeed,
    Search: Effect.succeed,
    Batch: Effect.succeed,
    Transaction: Effect.succeed,
  })

/** The literal reference of the resource `interaction` writes, if it writes one. */
const writtenReferenceOf = (
  interaction: Interaction.Type
): Option.Option<StoredResource.LiteralReference> =>
  Interaction.is('Update')(interaction)
    ? Option.some(StoredResource.literalReferenceOf(interaction.resource))
    : Option.none()

/** `json` with each `reference` in it that is a key of `literalByFullUrl` made the literal it names. */
const withReferencesLinked = (
  json: unknown,
  literalByFullUrl: HashMap.HashMap<string, StoredResource.LiteralReference>
): unknown => {
  if (Array.isArray(json)) return json.map((item) => withReferencesLinked(item, literalByFullUrl))
  if (!Predicate.isRecord(json)) return json
  return Rec.map(json, (value, name) =>
    name === 'reference' && typeof value === 'string'
      ? Option.getOrElse(HashMap.get(literalByFullUrl, value), () => value)
      : withReferencesLinked(value, literalByFullUrl)
  )
}

/** `interaction` with the references its resource makes to other entries linked, when it writes one. */
const withEntryReferencesLinked = (
  interaction: Interaction.Type,
  literalByFullUrl: HashMap.HashMap<string, StoredResource.LiteralReference>
): Interaction.Type =>
  Interaction.is('Update')(interaction)
    ? Interaction.Update({
        ...interaction,
        resource: {
          ...Rec.map(interaction.resource, (value) =>
            withReferencesLinked(value, literalByFullUrl)
          ),
          resourceType: interaction.resource.resourceType,
          id: interaction.resource.id,
          meta: interaction.resource.meta,
        },
      })
    : interaction

/** `writtenBefore` with what `plannedEntry` writes, and the transaction's refusal when that was in it already. */
const withWrittenReference = (
  writtenBefore: HashSet.HashSet<StoredResource.LiteralReference>,
  { entryIndex, interaction }: PlannedEntry
): readonly [
  written: HashSet.HashSet<StoredResource.LiteralReference>,
  refusal: Option.Option<Refusal.Type>,
] =>
  Option.match(writtenReferenceOf(interaction), {
    onNone: () => [writtenBefore, Option.none()],
    onSome: (literalReference) => [
      HashSet.add(writtenBefore, literalReference),
      Option.map(
        Option.liftPredicate(literalReference, (reference) =>
          HashSet.has(writtenBefore, reference)
        ),
        (writtenTwice) =>
          Refusal.TransactionEntryRefused({
            entryIndex,
            refusal: Refusal.WrittenTwice({ literalReference: writtenTwice }),
          })
      ),
    ],
  })

/** `plannedEntries`, or the refusal of the first that writes what one before it writes. */
const requireEachWrittenOnce = (
  plannedEntries: readonly PlannedEntry[]
): Either.Either<readonly PlannedEntry[], Refusal.Type> => {
  const [, refusals] = Arr.mapAccum(
    plannedEntries,
    HashSet.empty<StoredResource.LiteralReference>(),
    withWrittenReference
  )
  return Option.match(Option.firstSomeOf(refusals), {
    onNone: () => Either.right(plannedEntries),
    onSome: Either.left,
  })
}

/**
 * `entries` as the server applies them, or the refusal of the first that asks
 * nothing the server has or writes what one before it writes. `newIdFor` names
 * a resource of a type that an entry creates.
 */
const plannedTransaction = (
  entries: readonly Interaction.TransactionEntry[],
  newIdFor: (resourceType: string) => Effect.Effect<StoredResource.Id>
): Effect.Effect<readonly PlannedEntry[], Refusal.Type> =>
  Effect.gen(function* () {
    const interactions = yield* Either.all(entries.map(interactionOfEntry))
    const inOrder = Arr.sort(
      interactions.map((interaction, entryIndex) => ({ entryIndex, interaction })),
      inApplicationOrder
    )
    const withIds = yield* Effect.forEach(inOrder, ({ entryIndex, interaction }) =>
      Effect.map(withNewIdAssigned(interaction, newIdFor), (assigned) => ({
        entryIndex,
        interaction: assigned,
      }))
    )
    const literalByFullUrl = pipe(
      Arr.filterMap(withIds, ({ entryIndex, interaction }) =>
        Option.all([
          Option.flatMap(Arr.get(entries, entryIndex), ({ fullUrl }) => fullUrl).pipe(
            Option.filter((fullUrl) => fullUrl.startsWith(BUNDLE_LOCAL_URL_START))
          ),
          writtenReferenceOf(interaction),
        ])
      ),
      HashMap.fromIterable
    )
    return yield* requireEachWrittenOnce(
      withIds.map(({ entryIndex, interaction }) => ({
        entryIndex,
        interaction: withEntryReferencesLinked(interaction, literalByFullUrl),
      }))
    )
  })

export { type PlannedEntry, plannedTransaction }
