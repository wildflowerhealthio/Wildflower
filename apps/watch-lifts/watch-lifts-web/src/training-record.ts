import type { TrainingRecord } from '@wildflowerhealthio/strength-record'
import { Option } from 'effect'

/** The query key every lifter's training record sits under, the lifter's patient id after it. */
const TRAINING_RECORD_KEY = ['watch-lifts', 'training-record'] as const

/** How many resources of a lifter's record a read found but could not use. */
const unreadableCountOf = ({ unreadable }: TrainingRecord): number =>
  unreadable.trainingPlanDefinitions +
  unreadable.exerciseRequests +
  unreadable.workoutProcedures +
  unreadable.exerciseSetObservations

/**
 * Whether the read left out something the lifter's next loads are decided
 * from: a request, a workout or a set of theirs, or the program they follow.
 * Another program that did not decode decides nothing: the read finds every
 * lifter's.
 */
const isDecidedOnPartlyRead = ({
  unreadable,
  missingTrainingPlanDefinitionUrl,
}: TrainingRecord): boolean =>
  Option.isSome(missingTrainingPlanDefinitionUrl) ||
  unreadable.exerciseRequests + unreadable.workoutProcedures + unreadable.exerciseSetObservations >
    0

export { isDecidedOnPartlyRead, TRAINING_RECORD_KEY, unreadableCountOf }
