import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { MedicationDispense } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { CarebookIdentifierSystem } from '../carebook.ts'
import { promoteMedicationDispense } from './medication-dispense.ts'

/** An `authorizingPrescription` entry as carebook writes it: `PrescriptionOrder/<orderId>`, marked in `system` with the request's carebook id. */
const carebookEntry = (
  system: string,
  orderId: string,
  requestId: string
): IdentifierAndReference.ReferenceType => ({
  ...IdentifierAndReference.emptyReference,
  reference: `PrescriptionOrder/${orderId}`,
  identifier: IdentifierAndReference.makeIdentifier(new URL(system), requestId),
})

/** The two entries carebook writes for one link: the same order, marked as the order and as a refill. */
const carebookLink = (
  orderId: string,
  requestId: string
): readonly IdentifierAndReference.ReferenceType[] => [
  carebookEntry(CarebookIdentifierSystem.MedicationRequestTypeOrder, orderId, requestId),
  carebookEntry(CarebookIdentifierSystem.MedicationRequestTypeRefill, orderId, requestId),
]

/** A dispense whose `authorizingPrescription` is `entries`, and nothing else. */
const authorizedBy = (
  entries: readonly IdentifierAndReference.ReferenceType[]
): MedicationDispense.Type => ({ ...MedicationDispense.empty, authorizingPrescription: entries })

/** A carebook id: what the dialect writes, a UUID, or any id R4's grammar allows. */
const carebookId = fc.oneof(fc.uuid(), fc.stringMatching(/^[A-Za-z0-9\-.]{1,64}$/))

describe('promoteMedicationDispense, on the link to the prescription', () => {
  it('property: carebook’s order and refill entries become one reference to the request by its carebook id', () => {
    fc.assert(
      fc.property(carebookId, carebookId, (orderId, requestId) => {
        // Act
        const promoted = promoteMedicationDispense(authorizedBy(carebookLink(orderId, requestId)))

        // Assert
        expect(promoted.authorizingPrescription).toStrictEqual([
          IdentifierAndReference.referenceTo({ resourceType: 'MedicationRequest', id: requestId }),
        ])
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should keep one reference for each request a dispense names', () => {
    // Act
    const promoted = promoteMedicationDispense(
      authorizedBy([...carebookLink('po-1', 'mr-1'), ...carebookLink('po-2', 'mr-2')])
    )

    // Assert
    expect(promoted.authorizingPrescription.map(({ reference }) => reference)).toStrictEqual([
      'MedicationRequest/mr-1',
      'MedicationRequest/mr-2',
    ])
  })

  it('should leave an entry carebook does not mark as the order or a refill as it is', () => {
    // Arrange
    const unmarked = [
      { ...IdentifierAndReference.emptyReference, reference: 'MedicationRequest/mr-1' },
      carebookEntry('http://example.org/other', 'po-1', 'mr-1'),
    ]

    // Act
    const promoted = promoteMedicationDispense(authorizedBy(unmarked))

    // Assert
    expect(promoted.authorizingPrescription).toStrictEqual(unmarked)
  })
})
