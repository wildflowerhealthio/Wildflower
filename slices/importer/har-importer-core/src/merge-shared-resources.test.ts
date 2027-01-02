import { ServerRecord } from '@wildflowerhealthio/fhir-r4-source'
import type { WithoutId } from '@wildflowerhealthio/fhir-r4/data-types'
import { Patient, type FhirResourceWithoutId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  HttpResponseKind,
  SourceDescriptor,
} from '@wildflowerhealthio/http-extraction-fundamentals'
import { makeExtractionInput } from '@wildflowerhealthio/http-extraction-fundamentals/test-helpers'
import {
  mergedResourcesOf,
  shoppersDrugMartSource,
} from '@wildflowerhealthio/shoppers-drugmart-source'
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { decodeHar } from './decode-har.ts'
import { fhirSources } from './fhir-pool.ts'
import shoppersHar from './fixtures/shoppers-drugmart.generated.har.json' with { type: 'json' }
import { mergeSharedResources } from './merge-shared-resources.ts'
import { preview as previewResponses, type PreviewedResponse } from './review.ts'

const decodePatient = Schema.decodeUnknownSync(Patient.Schema)

const detachSample = ServerRecord.withServerIdsAsKeys('https://example.org/fhir')

/**
 * A Patient its source calls `id`, or gave no id when `null`, detached, whose
 * one given name says which record it is.
 */
const patientNamed = (id: string | null, given: string): FhirResourceWithoutId =>
  detachSample(
    decodePatient({
      resourceType: 'Patient',
      ...(id === null ? {} : { id }),
      name: [{ given: [given] }],
    })
  )

/** A kind that only its name matters for: the fold matches a pick to its source by it. */
const kindNamed = (name: string): HttpResponseKind.HttpResponseKind<FhirResourceWithoutId> =>
  HttpResponseKind.make({
    name,
    tryRecognize: () => Option.none(),
    parse: () => Effect.succeed([]),
    bodyQuestions: [],
  })

/** Whether `resource` is a Patient, keeping whatever else its type says of it. */
const isPatient = (resource: FhirResourceWithoutId): resource is WithoutId<Patient.Type> =>
  resource.resourceType === 'Patient'

/** Joins the two records' names, earlier first, so the result shows what merged. */
const joinNames: SourceDescriptor.ResourceMerge<FhirResourceWithoutId> = (earlier, later) =>
  isPatient(earlier) && isPatient(later)
    ? { ...later, name: [...earlier.name, ...later.name] }
    : later

const display = { title: 'Sample', description: 'A sample source.' }

const mergingSource = SourceDescriptor.make<FhirResourceWithoutId>({
  name: 'merging',
  display,
  responseKinds: [kindNamed('MergingKind')],
  mergeResources: joinNames,
  questions: [],
})

const plainSource = SourceDescriptor.make<FhirResourceWithoutId>({
  name: 'plain',
  display,
  responseKinds: [kindNamed('PlainKind')],
  questions: [],
})

/** One response's preview: `resources` parsed by the kind named `kindName`. */
const previewOf = (
  responseId: string,
  kindName: string,
  resources: readonly FhirResourceWithoutId[]
): PreviewedResponse<FhirResourceWithoutId> => {
  return {
    response: makeExtractionInput({ id: responseId, url: `https://example.org/${responseId}` }),
    pickKindName: Option.some(kindName),
    outcome: {
      _tag: 'resources',
      resources: resources.map((resource, index) => ({ key: `${responseId}:${index}`, resource })),
    },
    bodyDecodeDiagnosticAnswers: [],
  }
}

/** Each response's resources as `key given…` lines, to read a result at a glance. */
const heldBy = (
  previews: readonly PreviewedResponse<FhirResourceWithoutId>[]
): readonly (readonly string[])[] =>
  previews.map((preview) =>
    preview.outcome._tag === 'resources'
      ? preview.outcome.resources.map(({ key, resource }) =>
          resource.resourceType === 'Patient'
            ? `${key} ${resource.name.flatMap((name) => name.given).join(' ')}`
            : key
        )
      : []
  )

describe('mergeSharedResources', () => {
  it("should hold a merging source's shared resource once, merged, where it first arrived", () => {
    const previews = [
      previewOf('req-0', 'MergingKind', [patientNamed('p1', 'first'), patientNamed('p2', 'only')]),
      previewOf('req-1', 'MergingKind', [patientNamed('p1', 'second')]),
    ]

    expect(heldBy(mergeSharedResources([mergingSource, plainSource], previews))).toEqual([
      ['req-0:0 first second', 'req-0:1 only'],
      [],
    ])
  })

  it('should leave the previews unchanged for a source without a merge', () => {
    const previews = [
      previewOf('req-0', 'PlainKind', [patientNamed('p1', 'first')]),
      previewOf('req-1', 'PlainKind', [patientNamed('p1', 'second')]),
    ]

    expect(mergeSharedResources([mergingSource, plainSource], previews)).toEqual(previews)
  })

  it('should never merge two records with no qualified first identifier, which are each their own', () => {
    const previews = [
      previewOf('req-0', 'MergingKind', [patientNamed(null, 'first')]),
      previewOf('req-1', 'MergingKind', [patientNamed(null, 'second')]),
    ]

    expect(heldBy(mergeSharedResources([mergingSource, plainSource], previews))).toEqual([
      ['req-0:0 first'],
      ['req-1:0 second'],
    ])
  })

  it('should keep the merged record detached', () => {
    const previews = [
      previewOf('req-0', 'MergingKind', [patientNamed('p1', 'first')]),
      previewOf('req-1', 'MergingKind', [patientNamed('p1', 'second')]),
    ]
    const [first] = mergeSharedResources([mergingSource], previews)

    expect(
      first?.outcome._tag === 'resources'
        ? first.outcome.resources.map(({ resource }) => resource.id)
        : []
    ).toEqual([null])
  })

  it("should never merge one source's resource with another's under the same key", () => {
    const previews = [
      previewOf('req-0', 'MergingKind', [patientNamed('p1', 'merging')]),
      previewOf('req-1', 'PlainKind', [patientNamed('p1', 'plain')]),
    ]

    expect(heldBy(mergeSharedResources([mergingSource, plainSource], previews))).toEqual([
      ['req-0:0 merging'],
      ['req-1:0 plain'],
    ])
  })
})

describe('mergeSharedResources over a Shoppers Drug Mart capture', () => {
  /** Whether a Shoppers kind claimed `previewed`. */
  const isShoppers = ({ pickKindName }: PreviewedResponse<FhirResourceWithoutId>): boolean =>
    Option.exists(pickKindName, (kindName) =>
      shoppersDrugMartSource.responseKinds.some(({ name }) => name === kindName)
    )

  /** The records the Shoppers responses of `previews` hold, in archive order. */
  const shoppersRecordsOf = (
    previews: readonly PreviewedResponse<FhirResourceWithoutId>[]
  ): readonly FhirResourceWithoutId[] =>
    previews
      .filter(isShoppers)
      .flatMap(({ outcome }) =>
        outcome._tag === 'resources' ? outcome.resources.map(({ resource }) => resource) : []
      )

  // `shoppers-drugmart-source`'s decode diagnostic questions apply `mergedResourcesOf`, which must
  // hold what this fold holds; the source cannot import this package, so the parity is here.
  it("holds exactly the records the source's mergedResourcesOf gives for the same records", async () => {
    const previews = await Effect.runPromise(
      decodeHar(new TextEncoder().encode(JSON.stringify(shoppersHar))).pipe(
        Effect.flatMap((responses) =>
          previewResponses(SourceDescriptor.poolOf(fhirSources), responses)
        )
      )
    )
    const unmerged = shoppersRecordsOf(previews)
    const merged = shoppersRecordsOf(mergeSharedResources(fhirSources, previews))

    // Anchored to a presence: the capture holds fills both feeds list.
    expect(merged.length).toBeLessThan(unmerged.length)
    expect(merged).toEqual(mergedResourcesOf(unmerged))
  })
})
