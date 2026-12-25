import { Either, Schema } from 'effect'

/**
 * The lifters last chosen on this device, by patient id, so the next visit
 * starts from the same choice: the same two people lift together workout
 * after workout.
 */
interface ChosenLiftersStore {
  /** Keep `patientIds` as the choice. */
  readonly remember: (patientIds: readonly string[]) => void
  /** The kept choice; none when nothing was kept, or what is kept is not a choice. */
  readonly recall: () => readonly string[]
}

/** The Web Storage–shaped slice a {@link ChosenLiftersStore} keeps the choice in. */
interface WebStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const PatientIdsJson = Schema.parseJson(Schema.Array(Schema.String))
const decodePatientIds = Schema.decodeUnknownEither(PatientIdsJson)
const encodePatientIds = Schema.encodeSync(PatientIdsJson)

/**
 * A {@link ChosenLiftersStore} over Web Storage. The app hands it
 * `localStorage`: the choice is for the next workout, days later. It holds
 * patient ids and nothing else of a record.
 *
 * @param key - The key the choice is kept under, one of the app's own
 */
const chosenLiftersStoreOver = (storage: WebStorage, key: string): ChosenLiftersStore => ({
  remember: (patientIds) => {
    storage.setItem(key, encodePatientIds(patientIds))
  },
  recall: () => Either.getOrElse(decodePatientIds(storage.getItem(key)), () => []),
})

export { type ChosenLiftersStore, chosenLiftersStoreOver }
