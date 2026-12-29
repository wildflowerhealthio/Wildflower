import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as FhirServerUrlMatches from './fhir-server-url-matches.ts'
import { fhirR4ResponseKinds } from './response-kinds.ts'

const ROOT = 'https://fhir.example/R4'

/** A URL each response kind claims, under {@link ROOT}, by the kind's name. */
const CLAIMED_URLS: ReadonlyMap<string, string> = new Map([
  ['PatientResponseKind', `${ROOT}/Patient/1`],
  ['ObservationResponseKind', `${ROOT}/Observation/1`],
  ['ObservationListResponseKind', `${ROOT}/Observation?patient=1`],
  ['DocumentReferenceResponseKind', `${ROOT}/DocumentReference/1`],
  ['BinaryResponseKind', `${ROOT}/Binary/1`],
])

const GET = Option.some('GET' as const)

describe('serverRootIfMatches', () => {
  // Goes through the registered kinds, so a new kind fails here until its
  // URL is listed above and its matcher is in `FhirServerUrlMatches.all`.
  it.each(fhirR4ResponseKinds)('yields the root of a URL $name claims', (kind) => {
    const url = CLAIMED_URLS.get(kind.name) ?? `no URL listed for ${kind.name}`
    expect({
      url,
      isClaimed: Option.isSome(kind.tryRecognize(url, GET)),
      root: FhirServerUrlMatches.serverRootIfMatches({ url, method: GET }),
    }).toEqual({ url, isClaimed: true, root: Option.some(ROOT) })
  })

  it('yields no root for a URL no kind claims', () => {
    expect(
      FhirServerUrlMatches.serverRootIfMatches({ url: `${ROOT}/Encounter/1`, method: GET })
    ).toEqual(Option.none())
  })
})
