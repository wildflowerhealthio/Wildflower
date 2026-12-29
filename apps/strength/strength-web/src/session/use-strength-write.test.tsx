import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'

import { HttpStatus } from '@wildflowerhealthio/fhir-r4/http'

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
  it('should say nothing was saved when the server itself refused the transaction', () => {
    const refused = new TransactionNotAccepted({
      status: '403 Forbidden',
      issues: [{ severity: 'error', code: 'forbidden', text: 'Insufficient scope' }],
    })

    expect(refused.mayHaveBeenWritten).toBe(false)
    expect(refused.message).toBe(
      'The server refused this (403 Forbidden: Insufficient scope), so this attempt saved nothing. It is written as one FHIR transaction, which this server may not accept.'
    )
  })

  it('should say nothing was saved, and not that the server refused it, when the transaction was never sent', () => {
    const unsent = new TransactionNotAccepted({
      status: HttpStatus.NOT_SENT_STATUS,
      issues: [{ severity: 'error', code: 'exception', text: 'Expected string, actual 7' }],
    })

    expect(unsent.mayHaveBeenWritten).toBe(false)
    expect(unsent.message).toBe(
      'This could not be sent to the server, so this attempt saved nothing.'
    )
  })

  it('should say the workout may or may not have been saved when nothing, or only a gateway, answered', () => {
    const messageOf = (status: string): string =>
      new TransactionNotAccepted({ status, issues: [] }).message

    expect(
      [HttpStatus.NO_RESPONSE_STATUS, '502 Bad Gateway', '504 Gateway Timeout'].map(
        (status) => new TransactionNotAccepted({ status, issues: [] }).mayHaveBeenWritten
      )
    ).toEqual([true, true, true])
    expect(messageOf(HttpStatus.NO_RESPONSE_STATUS)).toBe(
      'The server gave no answer, so this may or may not have been saved.'
    )
    expect(messageOf('504 Gateway Timeout')).toBe(
      'A gateway answered in the server’s place (504 Gateway Timeout), so this may or may not have been saved.'
    )
  })
})
