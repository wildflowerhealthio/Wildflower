import type { FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import { SourceDescriptor } from '@wildflowerhealthio/http-extraction-fundamentals'

import { ofFhirRecords } from './fhir-server-decode-diagnostics.ts'
import { fhirR4ResponseKinds } from './response-kinds.ts'

/**
 * The FHIR R4 source as one value — the package's whole public surface.
 *
 * @remarks
 * Consumers reach through this descriptor to the `responseKinds` tuple by
 * reference — the archive importer's pool (`har-importer-core`) flattens it.
 * See `response-kinds.ts` for the tuple's ordering.
 */
const fhirR4Source: SourceDescriptor.SourceDescriptor<FhirResourceWithoutId> =
  SourceDescriptor.make({
    name: 'fhir-r4',
    display: {
      title: 'FHIR R4 server',
      description:
        'Patient, Observation, DocumentReference and Binary reads from any server speaking FHIR R4 JSON.',
    },
    responseKinds: fhirR4ResponseKinds,
    questions: ofFhirRecords,
  })

export { fhirR4Source }
