import type { FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import { SourceDescriptor } from '@wildflowerhealthio/http-extraction-fundamentals'

import { mergeShoppersResources } from './merge-resources.ts'
import { shoppersDrugMartResponseKinds } from './response-kinds.ts'
import { shoppersSourceQuestions } from './source-questions.ts'

/**
 * The Shoppers Drug Mart source as one value — what a consumer extracts
 * with. The archive importer reaches the `responseKinds` tuple through it by
 * reference. See `response-kinds.ts`, `merge-resources.ts`
 * for how a dispense seen in both prescription feeds becomes one, and
 * `source-questions.ts` for what the source asks of its resources.
 */
const shoppersDrugMartSource: SourceDescriptor.SourceDescriptor<FhirResourceWithoutId> =
  SourceDescriptor.make({
    name: 'shoppers-drugmart',
    display: {
      title: 'Shoppers Drug Mart',
      description:
        'Prescriptions from the Shoppers Drug Mart mypharmacy portal (bespoke JSON, synthesized to FHIR R4).',
    },
    responseKinds: shoppersDrugMartResponseKinds,
    questions: shoppersSourceQuestions,
    mergeResources: mergeShoppersResources,
  })

export { shoppersDrugMartSource }
