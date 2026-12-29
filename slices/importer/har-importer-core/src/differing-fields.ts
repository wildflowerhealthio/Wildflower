import { CopiedName } from '@wildflowerhealthio/decode-diagnostics'
import {
  type FhirResourceWithoutId,
  FhirResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option, Predicate, Schema } from 'effect'

/**
 * Which fields two copies of one record differ in, named as a decode
 * diagnostic answer may show them: by path, never by value.
 */

/** The steps from a resource to one of its fields, as `CopiedName.fieldPathWordOf` takes them. */
type Steps = readonly string[]

/** A field whose schema passes its value through, so the keys under it are the file's own and are not named. */
const PASSED_THROUGH = 'contained'

const encodeResource = Schema.encodeUnknownOption(FhirResourceSchema)

/**
 * The steps to each innermost field `left` and `right` differ in. Arrays of
 * one length are compared element by element; of two lengths, the array
 * itself differs.
 */
const differingStepsOf = (left: unknown, right: unknown, steps: Steps): readonly Steps[] => {
  if (left === right) return []
  if (Array.isArray(left) && Array.isArray(right) && left.length === right.length) {
    return Arr.zip(left, right).flatMap(([leftElement, rightElement]) =>
      differingStepsOf(leftElement, rightElement, [...steps, CopiedName.ARRAY_STEP])
    )
  }
  if (Predicate.isRecord(left) && Predicate.isRecord(right)) {
    return Arr.dedupe([...Object.keys(left), ...Object.keys(right)]).flatMap((key) => {
      const inField = differingStepsOf(left[key], right[key], [...steps, key])
      return key === PASSED_THROUGH && inField.length > 0 ? [[...steps, key]] : inField
    })
  }
  return [steps]
}

/**
 * The fields two copies of one record differ in, each path once, under the
 * resource's type (`MedicationRequest.meta.lastUpdated`), array positions
 * left out. Compared as the JSON each is written as; the type alone when a
 * copy cannot be written.
 */
const differingFieldsOf = (
  left: FhirResourceWithoutId,
  right: FhirResourceWithoutId
): readonly string[] =>
  Option.zipWith(encodeResource(left), encodeResource(right), (leftJson, rightJson) =>
    differingStepsOf(leftJson, rightJson, [left.resourceType])
  ).pipe(
    Option.getOrElse((): readonly Steps[] => [[left.resourceType]]),
    Arr.map(CopiedName.fieldPathWordOf),
    Arr.dedupe
  )

export { differingFieldsOf }
