import {
  type FhirResourceWithoutId,
  MedicationRequest,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { differingFieldsOf } from './differing-fields.ts'

/** Covers which fields two copies of one record are said to differ in, and that no value is shown. */

const decodeRequest = Schema.decodeUnknownSync(MedicationRequest.Schema)

const requestOf = (fields: object): FhirResourceWithoutId => ({
  ...decodeRequest({
    resourceType: 'MedicationRequest',
    status: 'active',
    intent: 'order',
    subject: { display: 'Someone' },
    meta: { versionId: '1', lastUpdated: '2024-01-01T00:00:00Z' },
    extension: [
      { url: 'https://portal.example/pick-up', valueDateTime: '2024-01-02T00:00:00Z' },
      { url: 'https://portal.example/order', valueInteger: 1 },
    ],
    contained: [{ resourceType: 'Medication', id: 'm', Quinnell: 'a' }],
    ...fields,
  }),
  id: null,
})

describe('differingFieldsOf', () => {
  it.each([
    ['nothing, for two reads of one body', {}, []],
    [
      'a restamped meta',
      { meta: { versionId: '2', lastUpdated: '2024-02-01T00:00:00Z' } },
      ['MedicationRequest.meta.lastUpdated', 'MedicationRequest.meta.versionId'],
    ],
    [
      'the values of two extensions, each path once',
      {
        extension: [
          { url: 'https://portal.example/pick-up', valueDateTime: '2024-03-02T00:00:00Z' },
          { url: 'https://portal.example/order', valueInteger: 2 },
        ],
      },
      ['MedicationRequest.extension[].valueDateTime', 'MedicationRequest.extension[].valueInteger'],
    ],
    ['a list of another length, as a whole', { extension: [] }, ['MedicationRequest.extension']],
    [
      'a contained resource, with none of its keys',
      { contained: [{ resourceType: 'Medication', id: 'm', Quinnell: 'b' }] },
      ['MedicationRequest.contained'],
    ],
  ])('names %s', (_name, fields, expected) => {
    expect([...differingFieldsOf(requestOf({}), requestOf(fields))].toSorted()).toEqual(expected)
  })
})
