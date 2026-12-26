import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { SmartRuntimeContext } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  answerJson,
  bundleOf,
  type StubAnswers,
  answerStatus,
  neverAnswer,
  stubSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import type { PatientChoice } from './patient-choice.ts'
import { PatientPicker } from './patient-picker.tsx'

const adaWire = {
  resourceType: 'Patient',
  id: 'p1',
  name: [{ given: ['Ada'], family: 'Lovelace' }],
  birthDate: '1815-12-10',
}
const graceWire = {
  resourceType: 'Patient',
  id: 'p2',
  name: [{ given: ['Grace'], family: 'Hopper' }],
}

const NEXT_PATIENTS = 'https://fhir.example/next/patients'

/** Render the picker over `responses`, under StrictMode, on a retry-free client. */
const renderPicker = (
  responses: StubAnswers
): { readonly onPatientChoice: ReturnType<typeof vi.fn<(choice: PatientChoice) => void>> } => {
  const onPatientChoice = vi.fn<(choice: PatientChoice) => void>()
  const { runtime } = stubSmartRuntime(responses)
  render(
    <StrictMode>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <SmartRuntimeContext value={runtime}>
          <PatientPicker onPatientChoice={onPatientChoice} />
        </SmartRuntimeContext>
      </QueryClientProvider>
    </StrictMode>
  )
  return { onPatientChoice }
}

afterEach(() => {
  cleanup()
})

describe('PatientPicker', () => {
  it('should say Loading… until the first page lands', () => {
    // Act
    renderPicker({ 'Patient?': neverAnswer })

    // Assert
    expect(screen.getByText('Loading…')).toBeDefined()
  })

  it('should list each patient by name and birth date, and hand back the one chosen', async () => {
    // Arrange
    const { onPatientChoice } = renderPicker({
      'Patient?': answerJson(bundleOf([adaWire, graceWire])),
    })

    // Act
    fireEvent.click(await screen.findByRole('button', { name: /Ada Lovelace/ }))

    // Assert
    expect(screen.getByText('born 1815-12-10')).toBeDefined()
    expect(screen.getByRole('button', { name: /Grace Hopper/ })).toBeDefined()
    expect(onPatientChoice).toHaveBeenCalledWith({ kind: 'patient', patientId: 'p1' })
  })

  it('should offer every patient first, and hand back that choice', async () => {
    // Arrange
    const { onPatientChoice } = renderPicker({ 'Patient?': answerJson(bundleOf([adaWire])) })
    const [firstRow] = await screen.findAllByRole('button')

    // Act
    fireEvent.click(screen.getByRole('button', { name: /All patients/ }))

    // Assert
    expect(firstRow?.textContent).toMatch(/^All patients/)
    expect(onPatientChoice).toHaveBeenCalledWith({ kind: 'all-patients' })
  })

  it('should still offer every patient on a server with none, saying so', async () => {
    // Act
    renderPicker({ 'Patient?': answerJson(bundleOf([])) })

    // Assert
    expect(await screen.findByText('No patients on this server.')).toBeDefined()
    expect(screen.getByRole('button', { name: /All patients/ })).toBeDefined()
  })

  it('should count the patients that could not be read, across pages', async () => {
    // Arrange
    const unreadableWire = { ...graceWire, birthDate: 'not a date' }
    renderPicker({
      'Patient?': answerJson(bundleOf([adaWire, unreadableWire], NEXT_PATIENTS)),
      [NEXT_PATIENTS]: answerJson(bundleOf([unreadableWire])),
    })
    expect(
      await screen.findByText('1 patient could not be read and is left out of this list.')
    ).toBeDefined()

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'More patients' }))

    // Assert
    expect(
      await screen.findByText('2 patients could not be read and are left out of this list.')
    ).toBeDefined()
    expect(screen.getByRole('button', { name: /Ada Lovelace/ })).toBeDefined()
  })

  it('should not say the server has no patients when none of them could be read', async () => {
    // Act
    renderPicker({
      'Patient?': answerJson(bundleOf([{ ...graceWire, birthDate: 'not a date' }])),
    })

    // Assert
    expect(
      await screen.findByText('1 patient could not be read and is left out of this list.')
    ).toBeDefined()
    expect(screen.queryByText('No patients on this server.')).toBeNull()
  })

  it('should give a patient without an id no row', async () => {
    // Act
    renderPicker({
      'Patient?': answerJson(bundleOf([{ ...graceWire, id: undefined }, adaWire])),
    })

    // Assert
    expect(await screen.findByRole('button', { name: /Ada Lovelace/ })).toBeDefined()
    expect(screen.queryByRole('button', { name: /Grace Hopper/ })).toBeNull()
  })

  it('should read the next page on More patients, and offer no more after the last', async () => {
    // Arrange
    renderPicker({
      'Patient?': answerJson(bundleOf([adaWire], NEXT_PATIENTS)),
      [NEXT_PATIENTS]: answerJson(bundleOf([graceWire])),
    })

    // Act
    fireEvent.click(await screen.findByRole('button', { name: 'More patients' }))

    // Assert
    expect(await screen.findByRole('button', { name: /Grace Hopper/ })).toBeDefined()
    expect(screen.getByRole('button', { name: /Ada Lovelace/ })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'More patients' })).toBeNull()
  })

  it('should keep the rows and More patients as the retry when a later page fails', async () => {
    // Arrange
    renderPicker({
      'Patient?': answerJson(bundleOf([adaWire], NEXT_PATIENTS)),
      [NEXT_PATIENTS]: answerStatus(500),
    })

    // Act
    fireEvent.click(await screen.findByRole('button', { name: 'More patients' }))

    // Assert
    expect(await screen.findByText(/^Could not load patients:/)).toBeDefined()
    expect(screen.getByRole('button', { name: /Ada Lovelace/ })).toBeDefined()
    expect(screen.getByRole('button', { name: 'More patients' })).toBeDefined()
  })

  it('should say the read failed when the first page does', async () => {
    // Act
    renderPicker({ 'Patient?': answerStatus(500) })

    // Assert
    expect(await screen.findByText(/^Could not load patients:/)).toBeDefined()
  })
})
