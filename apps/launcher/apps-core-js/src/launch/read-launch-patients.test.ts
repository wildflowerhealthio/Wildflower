import { Either } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { LAUNCH_PATIENTS_PAGE_SIZE, readLaunchPatients } from '../index.ts'
import { runAgainstServer, SERVER_ORIGIN } from '../test-server.test-helpers.ts'

describe('readLaunchPatients', () => {
  it('asks for the first page of patients by family name, keeps each that reads as one, and counts the others', async () => {
    const { outcome, requests } = await runAgainstServer(readLaunchPatients, () => ({
      status: 200,
      body: {
        resourceType: 'Bundle',
        type: 'searchset',
        entry: [
          {
            resource: {
              resourceType: 'Patient',
              id: 'lovelace',
              name: [{ given: ['Ada'], family: 'Lovelace' }],
              birthDate: '1815-12-10',
            },
          },
          {
            resource: { resourceType: 'OperationOutcome', issue: [] },
            search: { mode: 'outcome' },
          },
          { resource: { resourceType: 'Patient' } },
          { resource: { resourceType: 'Patient', id: 'snow', gender: 'M' } },
          { resource: { resourceType: 'Patient', id: 'osler', telecom: [{ system: 'pigeon' }] } },
        ],
      },
    }))
    expect({ outcome, sent: requests.map(({ method, url }) => `${method} ${url}`) }).toEqual({
      outcome: Either.right({
        patients: [
          {
            resourceType: 'Patient',
            id: 'lovelace',
            name: [{ given: ['Ada'], family: 'Lovelace' }],
            birthDate: '1815-12-10',
            gender: null,
          },
          { resourceType: 'Patient', id: 'osler', name: [], birthDate: null, gender: null },
        ],
        droppedEntryCount: 2,
      }),
      sent: [`GET ${SERVER_ORIGIN}/Patient?_sort=family&_count=${LAUNCH_PATIENTS_PAGE_SIZE}`],
    })
  })

  it('reads a searchset with no entry as no patients', async () => {
    const { outcome } = await runAgainstServer(readLaunchPatients, () => ({
      status: 200,
      body: { resourceType: 'Bundle', type: 'searchset' },
    }))
    expect(outcome).toEqual(Either.right({ patients: [], droppedEntryCount: 0 }))
  })

  it('fails when the search is refused', async () => {
    const { outcome } = await runAgainstServer(readLaunchPatients, () => ({ status: 403 }))
    expect(Either.isLeft(outcome)).toBe(true)
  })
})
