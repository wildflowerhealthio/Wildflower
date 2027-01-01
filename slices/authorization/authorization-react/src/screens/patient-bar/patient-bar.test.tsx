import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vite-plus/test'

import { PatientBar } from './index.ts'

afterEach(() => {
  cleanup()
})

test('a search nobody matches says so, rather than that the server has no patients', () => {
  render(
    <PatientBar
      patients={{ options: [], loading: false, error: null }}
      patientSearch={{ name: 'Nobody', onNameChange: vi.fn() }}
      value={null}
      optional={false}
      showsPatientMissing={false}
      onChange={vi.fn()}
    />
  )

  expect(screen.getByText('No patient matches “Nobody”.')).toBeDefined()
  expect(screen.queryByText(/no patients to choose from/)).toBeNull()
})
