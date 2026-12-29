import type { WithoutId } from '@wildflowerhealthio/fhir-r4/data-types'
import { DocumentReference } from '@wildflowerhealthio/fhir-r4/resources'
import type { HttpResponseKind } from '@wildflowerhealthio/http-extraction-fundamentals'
import { Effect, Schema } from 'effect'

import { fieldsNotReadInEach } from '../fhir-server-decode-diagnostics.ts'
import * as FhirServerResponseKind from '../fhir-server-response-kind.ts'
import * as FhirServerUrlMatches from '../fhir-server-url-matches.ts'

const decode = Schema.decode(Schema.parseJson(DocumentReference.Schema))

/**
 * A FHIR R4 `DocumentReference` read, `…/DocumentReference/<id>`: the one
 * DocumentReference, its attachments' `Binary/<id>` URLs detached to the
 * server's absolute URLs for them.
 */
const DocumentReferenceResponseKind: HttpResponseKind.HttpResponseKind<
  WithoutId<typeof DocumentReference.Schema.Type>
> = FhirServerResponseKind.make({
  name: 'DocumentReferenceResponseKind',
  url: FhirServerUrlMatches.documentReference,
  readRecords: (body) => Effect.map(decode(body), (document) => [document]),
  bodyQuestions: [fieldsNotReadInEach('DocumentReference', DocumentReference.Schema)],
})

export { DocumentReferenceResponseKind }
