/**
 * Names no patient: whether the reviewer is to be asked about a record for
 * the patient it does not name.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithoutId, isMissingPatient } from '@wildflowerhealthio/fhir-r4/resources'

import { formatKinds, isSourceFileOf } from '../../formats/index.ts'

/** Whether `resource` is a source file of any format (`isSourceFileOf`), which is about a file, not a patient. */
const isSourceFile = (resource: FhirResourceWithoutId): boolean =>
  formatKinds.some((kind) => isSourceFileOf(kind, resource))

/** Whether `resource` is missing its patient (`isMissingPatient`) and is no source file ({@link isSourceFile}). */
const namesNoPatient = (resource: FhirResourceWithoutId): boolean =>
  isMissingPatient(resource) && !isSourceFile(resource)

export { namesNoPatient }
