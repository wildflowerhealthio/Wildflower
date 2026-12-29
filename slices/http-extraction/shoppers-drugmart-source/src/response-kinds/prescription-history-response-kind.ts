import { DecodeDiagnosticQuestion, unreadFieldsOf } from '@wildflowerhealthio/decode-diagnostics'
import { withForbiddenId } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  MedicationDispense,
  type FhirResourceWithoutId,
  LogicalReference,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  HttpResponseKind,
  JsonFromResponse,
  recognizePortal,
} from '@wildflowerhealthio/http-extraction-fundamentals'
import {
  Array as Arr,
  Effect,
  Match,
  Option,
  pipe,
  RegExp as EffectRegExp,
  Schema,
  String as Str,
} from 'effect'

import {
  answerableFromPayload,
  type BodyQuestion,
  fieldsNotRead,
  fillEntriesAnswerOf,
  fillEntriesDecode,
  howDatesAreWritten,
} from '../body-questions.ts'
import { dateSpellingOf, decodesAsDateTime, statedDatesOf } from '../dates.ts'
import { DecodableEntries, noEntries } from '../lenient-schemas.ts'
import { portalGetMatcher, SHOPPERS_API_BASE_URL } from '../portal-url.ts'
import {
  ShoppersIdentifierSystem,
  shoppersStoreDisplay,
  shoppersStoreLocatorUrl,
} from '../shoppers.ts'
import { medicationWire } from './medication-wire.ts'

/** The dispensing store as a history entry carries it (all parts optional; `null` reads as absent). */
const SourceStore = Schema.Struct({
  // Lenient on string vs number — the portal's typing of the store id is unconfirmed.
  id: Schema.optionalWith(Schema.Union(Schema.String, Schema.Number), { nullable: true }),
  storeName: Schema.optionalWith(Schema.String, { nullable: true }),
})

/**
 * One dispense record in the history payload's flat `dispenses` array.
 * `dispenseId` keys the emitted resource, `prescriptionId` links it to its request;
 * both optional: an entry with no `dispenseId` drops-and-counts, and one with no
 * `prescriptionId` links to no request. Every field reads `null` as absent.
 * `din` is **per-dispense** (differs across fills).
 * */
const SourceHistoryDispense = Schema.Struct({
  prescriptionId: Schema.optionalWith(Schema.String, { nullable: true }),
  dispenseId: Schema.optionalWith(Schema.String, { nullable: true }),
  // Decoded but not mapped: a number does not name one prescription.
  prescriptionNumber: Schema.optionalWith(Schema.Number, { nullable: true }),
  dispenseDate: Schema.optionalWith(Schema.String, { nullable: true }),
  chemicalName: Schema.optionalWith(Schema.String, { nullable: true }),
  brandName: Schema.optionalWith(Schema.String, { nullable: true }),
  quantityDispensed: Schema.optionalWith(Schema.Number, { nullable: true }),
  din: Schema.optionalWith(Schema.String, { nullable: true }),
  store: Schema.optionalWith(SourceStore, { nullable: true }),
})

type SourceHistoryDispense = typeof SourceHistoryDispense.Type

/**
 * `{ "dispenses": [ … ] }` — the whole history payload. `dispenses` decodes
 * entry by entry ({@link DecodableEntries}): an entry that is not a
 * {@link SourceHistoryDispense} is counted, not decoded, and never fails the
 * payload. A `null` list reads as absent.
 */
const HistoryPayload = Schema.Struct({
  dispenses: Schema.optionalWith(DecodableEntries(SourceHistoryDispense), { nullable: true }),
})

const decodeHistory = Schema.decode(Schema.parseJson(HistoryPayload))
const decodeDispense = Schema.decodeUnknown(withForbiddenId(MedicationDispense.Schema))

/**
 * The `authorizingPrescription` wire linking a dispense to its request: the
 * logical reference to the `MedicationRequest` keyed by `prescriptionId`.
 * `undefined` for a fill with none, whatever its `prescriptionNumber`: another
 * person's prescription can carry the same number.
 */
const authorizingPrescriptionWire = (
  dispense: SourceHistoryDispense
): ReadonlyArray<Record<string, unknown>> | undefined =>
  dispense.prescriptionId == null
    ? undefined
    : [
        {
          ...LogicalReference.makeEncodedReference('MedicationRequest', {
            system: ShoppersIdentifierSystem.PrescriptionId,
            value: dispense.prescriptionId,
          }),
        },
      ]

/**
 * The `location` wire: a `Reference` to the public store-locator URL for the
 * store id (absolute, so import leaves it as it is), with the store name as
 * `display`, else one made from the store number. `undefined` when no store id
 * is present.
 */
const locationWire = (
  store: typeof SourceStore.Type | undefined
): Record<string, unknown> | undefined => {
  if (store?.id == null) return undefined
  const storeId = String(store.id)
  if (storeId.length === 0) return undefined
  return {
    reference: shoppersStoreLocatorUrl(storeId),
    display: pipe(
      Option.fromNullable(store.storeName),
      Option.filter(Str.isNonEmpty),
      Option.getOrElse(() => shoppersStoreDisplay(storeId))
    ),
  }
}

/**
 * Build the detached R4 `MedicationDispense` **wire** for one history entry,
 * keyed by its `dispenseId` in `ShoppersIdentifierSystem.DispenseId`;
 * `undefined` when it has no `dispenseId` (so it drops-and-counts). `status` is a flat
 * `'completed'`, and there is no `subject`: the payload carries no `patientId`.
 */
const dispenseWire = (dispense: SourceHistoryDispense): Record<string, unknown> | undefined => {
  if (dispense.dispenseId == null) return undefined
  const wire: Record<string, unknown> = {
    resourceType: 'MedicationDispense',
    identifier: [
      {
        system: ShoppersIdentifierSystem.DispenseId,
        value: dispense.dispenseId,
      },
    ],
    status: 'completed',
  }
  const medication = medicationWire(dispense)
  if (medication != null) wire['medicationCodeableConcept'] = medication
  const authorizing = authorizingPrescriptionWire(dispense)
  if (authorizing != null) wire['authorizingPrescription'] = authorizing
  if (dispense.quantityDispensed != null && Number.isFinite(dispense.quantityDispensed)) {
    wire['quantity'] = { value: dispense.quantityDispensed }
  }
  if (decodesAsDateTime(dispense.dispenseDate)) wire['whenHandedOver'] = dispense.dispenseDate
  const location = locationWire(dispense.store)
  if (location != null) wire['location'] = location
  return wire
}

/** What the history-shape question reads of a body: its `dispenses`, as written. */
const LooseStatedFills = Schema.Struct({
  dispenses: Schema.optionalWith(Schema.NullOr(Schema.Array(Schema.Unknown)), { exact: true }),
})

const decodeLooseStatedFills = Schema.decodeUnknownOption(LooseStatedFills)

/** The word for how a history body states its fills: `a list`, `null`, or `absent`. */
const fillsStatementWordOf = ({ dispenses }: typeof LooseStatedFills.Type): string =>
  Match.value(dispenses).pipe(
    Match.when(undefined, () => 'absent'),
    Match.when(null, () => 'null'),
    Match.orElse(() => 'a list')
  )

// The decode reads an object with no `dispenses`, or a `null` one, as no fills. Any other
// body fails to parse, which `har/claimed-responses-by-outcome` counts.
const historyStatesItsFills: BodyQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'shoppers/history-states-its-fills',
    asks: 'How does each prescription history response state its fills: a list, null, or absent?',
    tells:
      'An object with no list, such as an error body, reads as a history with no fills; whether the portal writes an empty history that way is not known.',
    expecting: { only: ['a list'] },
  }),
  (json) =>
    DecodeDiagnosticQuestion.countByWord(
      Option.toArray(decodeLooseStatedFills(json)),
      fillsStatementWordOf
    )
)

/** The history payload's fill entries that decoded. */
const decodedEntriesOf = ({
  dispenses,
}: typeof HistoryPayload.Type): readonly SourceHistoryDispense[] => (dispenses ?? noEntries).decoded

/** The prescription-history kind's questions about each body it claims. */
const historyBodyQuestions: readonly BodyQuestion[] = [
  historyStatesItsFills,
  answerableFromPayload(howDatesAreWritten, HistoryPayload, (history) =>
    DecodeDiagnosticQuestion.countByWord(
      statedDatesOf(
        decodedEntriesOf(history)
          .filter(({ dispenseId }) => dispenseId !== undefined)
          .map(({ dispenseDate }) => dispenseDate)
      ),
      dateSpellingOf
    )
  ),
  answerableFromPayload(fillEntriesDecode, HistoryPayload, ({ dispenses }) =>
    fillEntriesAnswerOf(dispenses ?? noEntries)
  ),
  answerableFromPayload(fieldsNotRead, HistoryPayload, (_payload, json) =>
    unreadFieldsOf(HistoryPayload, json, ['prescription-history'])
  ),
]

/**
 * The exact prescription-history XHR URL (`prescriptionHistoryUrlOf`), anchored
 * and pinned to {@link SHOPPERS_API_BASE_URL} + full path; the required
 * `?…customerId=` query matches the API XHR but not the user-facing page.
 * Disjoint from the sibling kinds.
 */
const historyUrl = new RegExp(
  `^${EffectRegExp.escape(SHOPPERS_API_BASE_URL)}/prescription-history\\?(?:[^#]*&)?customerId=`
)

/**
 * Entity for the Shoppers prescription-history XHR: one payload carrying **every**
 * dispense across all prescriptions of an account. Each entry synthesizes one
 * **`MedicationDispense`** (no Patient, no MedicationRequest), linked to its
 * request via `authorizingPrescription` when it has a `prescriptionId`. It
 * has no `subject`: the payload names only the account, not the managed person
 * the fill was for, and no Patient stands for the account. The import files
 * the fill on the person another copy of it names, else on the one its
 * prescription is for (`importer-core`'s `settleMedicationDispenseSubjects`).
 * A prescription's latest fill also appears in the status feed under the same
 * `dispenseId`, which names the person; the source's `mergeResources`
 * combines the two dispenses wherever one extraction holds both
 * (`merge-resources.ts`). A dispense entry that does not decode as a
 * {@link SourceHistoryDispense} (a `quantityDispensed` sent as a string, say,
 * or an entry that is not an object), and one with no `dispenseId` (absent or
 * `null`), drops-and-counts via `Effect.logInfo`; its siblings are still
 * emitted.
 */
const PrescriptionHistoryResponseKind: HttpResponseKind.HttpResponseKind<FhirResourceWithoutId> =
  HttpResponseKind.make({
    name: 'PrescriptionHistoryResponseKind',
    tryRecognize: recognizePortal(portalGetMatcher(historyUrl)),
    bodyQuestions: historyBodyQuestions,
    parse: (response) =>
      Effect.gen(function* () {
        const { dispenses: entries } = yield* decodeHistory(JsonFromResponse.asText(response))
        const { decoded, undecodable } = entries ?? noEntries

        const dispenseWires = Arr.filterMap(decoded, (dispense) =>
          Option.fromNullable(dispenseWire(dispense))
        )
        const withoutId = decoded.length - dispenseWires.length
        const dispenses = yield* Effect.forEach(dispenseWires, (wire) => decodeDispense(wire))
        if (undecodable + withoutId > 0) {
          yield* Effect.logInfo(
            `PrescriptionHistoryResponseKind: dropped ${undecodable + withoutId} of ${undecodable + decoded.length} dispense entries (${undecodable} undecodable, ${withoutId} with no dispenseId)`
          )
        }

        return dispenses
      }),
  })

export { PrescriptionHistoryResponseKind, HistoryPayload, SourceHistoryDispense }
