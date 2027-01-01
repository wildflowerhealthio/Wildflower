import { describe, expect, it } from 'vite-plus/test'

import { APP_DESCRIPTIONS, isTitledApp, titledColumnOf } from './index.ts'

describe('titledColumnOf', () => {
  it("should title an app's column with the name its landing page has", () => {
    // Act
    const column = titledColumnOf('medications')

    // Assert
    expect(column).toEqual({ title: APP_DESCRIPTIONS.medications.name, maxWidth: '48rem' })
  })
})

describe('isTitledApp', () => {
  it('should tell an app with a titled column from one that lays out its own page', () => {
    // Act
    const titled = (['medications', 'importer', 'launcher'] as const).map(isTitledApp)

    // Assert
    expect(titled).toEqual([true, false, false])
  })
})
