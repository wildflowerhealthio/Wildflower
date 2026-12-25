import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'

import { NO_RESPONSE_STATUS } from '@wildflowerhealthio/fhir-r4/clients'

import { ACCESS_TOKEN, type FakeFhirServer, SERVER_URL } from '../fake-fhir-server.test-helpers.ts'
import {
  END_TO_END_TIMEOUT_MILLIS,
  endStrengthTest,
  mountStrengthApp,
  startStrengthTest,
} from '../strength-app.test-helpers.ts'
import { TransactionNotAccepted } from './use-strength-write.ts'

/**
 * The writes: where they go, and every control waiting on them, driven through
 * the app's router over the in-memory FHIR server (see
 * `strength-app.test-helpers.ts`).
 */

let server: FakeFhirServer

beforeEach(() => {
  server = startStrengthTest()
})

afterEach(endStrengthTest)

describe('useStrengthWrite', { timeout: END_TO_END_TIMEOUT_MILLIS }, () => {
  it('should address every write to the FHIR server the handshake named, with the granted token', async () => {
    // Arrange
    const user = userEvent.setup()
    mountStrengthApp(server)

    // Act
    await user.click(await screen.findByRole('button', { name: 'Start program' }))
    await screen.findByRole('heading', { name: 'Workout A' })

    // Assert
    expect(server.requests).toEqual([
      { url: `${SERVER_URL}/`, authorization: `Bearer ${ACCESS_TOKEN}` },
    ])
  })
})

describe('useStrengthWriting', { timeout: END_TO_END_TIMEOUT_MILLIS }, () => {
  it('should disable every control while a write is in flight', async () => {
    // Arrange
    const user = userEvent.setup()
    const release = server.holdWrites()
    mountStrengthApp(server)

    // Act
    await user.click(await screen.findByRole('button', { name: 'Start program' }))

    // Assert
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Starting…' }).closest('fieldset')?.disabled).toBe(
        true
      )
    })
    release()
    expect(await screen.findByRole('heading', { name: 'Workout A' })).toBeDefined()
  })
})

describe('TransactionNotAccepted', () => {
  it('should say nothing was changed when the server itself refused the transaction', () => {
    const refused = new TransactionNotAccepted({
      status: '403 Forbidden',
      issues: [{ severity: 'error', code: 'forbidden', text: 'Insufficient scope' }],
    })

    expect(refused.mayHaveBeenWritten).toBe(false)
    expect(refused.message).toBe(
      'The server refused the change (403 Forbidden: Insufficient scope), so nothing was changed. Correcting or removing a workout is written as one FHIR transaction, which this server may not accept.'
    )
  })

  it('should say the workout may or may not have been changed when nothing, or only a gateway, answered', () => {
    const messageOf = (status: string): string =>
      new TransactionNotAccepted({ status, issues: [] }).message

    expect(
      [NO_RESPONSE_STATUS, '502 Bad Gateway', '504 Gateway Timeout'].map(
        (status) => new TransactionNotAccepted({ status, issues: [] }).mayHaveBeenWritten
      )
    ).toEqual([true, true, true])
    expect(messageOf(NO_RESPONSE_STATUS)).toBe(
      'The server gave no answer, so this workout may or may not have been changed. Your record has been read again.'
    )
    expect(messageOf('504 Gateway Timeout')).toBe(
      'A gateway answered in the server’s place (504 Gateway Timeout), so this workout may or may not have been changed. Your record has been read again.'
    )
  })
})
