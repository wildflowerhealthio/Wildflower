import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ApproveOAuthConsentBody,
  LaunchPatientMismatchSchema,
  OAuthConsentRegistrationSchema,
  OAuthConsentResultSchema,
  OAuthConsentSchema,
  PatientAccessWideningNotAcknowledgedSchema,
  PatientNotNamedSchema,
  PatientOutsideApprovedLimitSchema,
  RegistrationNotAcknowledgedSchema,
} from './oauth-consent.ts'

/**
 * `OAuthConsentSchema.registration` is the trust-on-first-use wire contract's
 * consumer-facing half: it round-trips the server's `registered` / `new` /
 * `changed` union, and `ApproveOAuthConsentBody.acknowledgedRegistrationChange`
 * carries the Owner's checkbox back. These are pure schema round-trip tests —
 * decode/encode symmetry, not business logic (that lives server-side).
 */

describe('OAuthConsentRegistrationSchema', () => {
  it('decodes the registered variant with no extra fields', () => {
    // Arrange
    const wire = { status: 'registered' }

    // Act
    const decoded = Schema.decodeUnknownSync(OAuthConsentRegistrationSchema)(wire)

    // Assert
    expect(decoded).toEqual({ status: 'registered' })
  })

  it('decodes the new variant with no extra fields', () => {
    // Arrange
    const wire = { status: 'new' }

    // Act
    const decoded = Schema.decodeUnknownSync(OAuthConsentRegistrationSchema)(wire)

    // Assert
    expect(decoded).toEqual({ status: 'new' })
  })

  it('decodes the changed variant carrying redirectUriIsNew and newScopes', () => {
    // Arrange
    const wire = { status: 'changed', redirectUriIsNew: true, newScopes: ['patient/Observation.r'] }

    // Act
    const decoded = Schema.decodeUnknownSync(OAuthConsentRegistrationSchema)(wire)

    // Assert
    expect(decoded).toEqual({
      status: 'changed',
      redirectUriIsNew: true,
      newScopes: ['patient/Observation.r'],
    })
  })

  it('rejects an unrecognized status literal', () => {
    // Arrange
    const wire = { status: 'unknown-status' }

    // Act / Assert
    expect(() => Schema.decodeUnknownSync(OAuthConsentRegistrationSchema)(wire)).toThrow()
  })

  it('round-trips any changed newScopes list through encode/decode', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.array(fc.string()), (redirectUriIsNew, newScopes) => {
        // Arrange
        const value = { status: 'changed' as const, redirectUriIsNew, newScopes }

        // Act
        const wire = Schema.encodeSync(OAuthConsentRegistrationSchema)(value)
        const decoded = Schema.decodeUnknownSync(OAuthConsentRegistrationSchema)(wire)

        // Assert
        expect(decoded).toEqual(value)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('OAuthConsentSchema', () => {
  it('requires a registration field', () => {
    // Arrange — a wire body identical to the pre-registration contract.
    const wire = {
      id: 'consent-1',
      clientId: 'app.example',
      clientName: 'App Example',
      scopes: ['patient/Observation.r'],
      redirectUri: 'https://app.example/cb',
      preApprovedScopes: [],
      patient: null,
      launchBoundPatient: null,
    }

    // Act / Assert — decoding without `registration` fails now that it's required.
    expect(() => Schema.decodeUnknownSync(OAuthConsentSchema)(wire)).toThrow()
  })

  it('decodes a full consent body carrying a changed registration', () => {
    // Arrange
    const wire = {
      id: 'consent-1',
      clientId: 'app.example',
      clientName: 'App Example',
      scopes: ['patient/Observation.r'],
      redirectUri: 'https://app.example/cb',
      preApprovedScopes: [],
      patient: null,
      launchBoundPatient: null,
      registration: { status: 'changed', redirectUriIsNew: false, newScopes: [] },
      missingApprovalScopes: ['wildflower/Client.u'],
      standingPatientAccess: {
        patientLimit: { kind: 'patients', ids: ['ada'] },
        scopes: ['patient/*.cruds'],
      },
    }

    // Act
    const decoded = Schema.decodeUnknownSync(OAuthConsentSchema)(wire)

    // Assert
    expect(decoded.registration).toEqual({
      status: 'changed',
      redirectUriIsNew: false,
      newScopes: [],
    })
    expect(decoded.missingApprovalScopes).toEqual(['wildflower/Client.u'])
    expect(decoded.standingPatientAccess).toEqual({
      patientLimit: { kind: 'patients', ids: ['ada'] },
      scopes: ['patient/*.cruds'],
    })
  })

  it('requires missingApprovalScopes', () => {
    // Arrange
    const wire = {
      id: 'consent-1',
      clientId: 'app.example',
      clientName: 'App Example',
      scopes: ['patient/Observation.r'],
      redirectUri: 'https://app.example/cb',
      preApprovedScopes: [],
      patient: null,
      launchBoundPatient: null,
      registration: { status: 'registered' },
      standingPatientAccess: null,
    }

    // Act / Assert
    expect(() => Schema.decodeUnknownSync(OAuthConsentSchema)(wire)).toThrow()
  })

  it('requires standingPatientAccess, which is null for an app with no standing grant', () => {
    // Arrange
    const withoutIt = {
      id: 'consent-1',
      clientId: 'app.example',
      clientName: 'App Example',
      scopes: ['patient/Observation.r'],
      redirectUri: 'https://app.example/cb',
      preApprovedScopes: [],
      patient: null,
      launchBoundPatient: null,
      registration: { status: 'registered' },
      missingApprovalScopes: [],
    }

    // Act / Assert
    expect(() => Schema.decodeUnknownSync(OAuthConsentSchema)(withoutIt)).toThrow()
    expect(
      Schema.decodeUnknownSync(OAuthConsentSchema)({ ...withoutIt, standingPatientAccess: null })
        .standingPatientAccess
    ).toBeNull()
  })
})

describe('OAuthConsentSchema launchBoundPatient', () => {
  const consent = {
    id: 'consent-1',
    clientId: 'app.example',
    clientName: 'App Example',
    scopes: ['patient/Observation.r'],
    redirectUri: 'https://app.example/cb',
    preApprovedScopes: [],
    patient: null,
    registration: { status: 'registered' },
    missingApprovalScopes: [],
    standingPatientAccess: null,
  }

  it('decodes the patient a launch names', () => {
    const decoded = Schema.decodeUnknownSync(OAuthConsentSchema)({
      ...consent,
      launchBoundPatient: 'grace',
    })

    expect(decoded.launchBoundPatient).toBe('grace')
  })

  it('is required, and null when no launch names a patient', () => {
    expect(() => Schema.decodeUnknownSync(OAuthConsentSchema)(consent)).toThrow()
    expect(
      Schema.decodeUnknownSync(OAuthConsentSchema)({ ...consent, launchBoundPatient: null })
        .launchBoundPatient
    ).toBeNull()
  })
})

describe('ApproveOAuthConsentBody', () => {
  const body = {
    approvedScopes: ['patient/Observation.r'],
    patient: 'grace',
    patientLimit: { kind: 'patients', ids: ['grace'] },
    acknowledgedRegistrationChange: true,
    acknowledgedPatientAccessWidening: false,
  }

  it('decodes a whole body', () => {
    expect(Schema.decodeUnknownSync(ApproveOAuthConsentBody)(body)).toEqual(body)
  })

  it.each(['patientLimit', 'acknowledgedRegistrationChange', 'acknowledgedPatientAccessWidening'])(
    'requires %s',
    (field) => {
      const { [field]: _omitted, ...withoutField }: Record<string, unknown> = body

      expect(() => Schema.decodeUnknownSync(ApproveOAuthConsentBody)(withoutField)).toThrow()
    }
  )
})

describe('RegistrationNotAcknowledgedSchema', () => {
  it('decodes the tagged error shape', () => {
    // Arrange
    const wire = { error: 'RegistrationNotAcknowledged', id: 'consent-1' }

    // Act
    const decoded = Schema.decodeUnknownSync(RegistrationNotAcknowledgedSchema)(wire)

    // Assert
    expect(decoded).toEqual({ error: 'RegistrationNotAcknowledged', id: 'consent-1' })
  })
})

describe('PatientAccessWideningNotAcknowledgedSchema', () => {
  it('decodes the tagged error shape', () => {
    // Arrange
    const wire = { error: 'PatientAccessWideningNotAcknowledged', id: 'consent-1' }

    // Act
    const decoded = Schema.decodeUnknownSync(PatientAccessWideningNotAcknowledgedSchema)(wire)

    // Assert
    expect(decoded).toEqual({ error: 'PatientAccessWideningNotAcknowledged', id: 'consent-1' })
  })
})

describe('the refusals of an approval whose patients do not hold together', () => {
  it('decodes the patient outside the approved limit', () => {
    const wire = { error: 'PatientOutsideApprovedLimit', patient: 'grace' }

    expect(Schema.decodeUnknownSync(PatientOutsideApprovedLimitSchema)(wire)).toEqual(wire)
  })

  it('decodes the scopes that take a patient', () => {
    const wire = { error: 'PatientNotNamed', patientScopes: ['patient/Observation.r'] }

    expect(Schema.decodeUnknownSync(PatientNotNamedSchema)(wire)).toEqual(wire)
  })
})

describe('LaunchPatientMismatchSchema', () => {
  it('decodes the tagged error shape', () => {
    // Arrange
    const wire = { error: 'LaunchPatientMismatch', id: 'consent-1' }

    // Act
    const decoded = Schema.decodeUnknownSync(LaunchPatientMismatchSchema)(wire)

    // Assert
    expect(decoded).toEqual({ error: 'LaunchPatientMismatch', id: 'consent-1' })
  })
})

describe('OAuthConsentResultSchema', () => {
  it('decodes a code-flow decision with the client callback, approved or denied', () => {
    for (const wire of [
      { status: 'approved', redirect: 'https://app.example/cb?code=c&state=s' },
      { status: 'denied', redirect: 'https://app.example/cb?error=access_denied&state=s' },
    ]) {
      expect(Schema.decodeUnknownSync(OAuthConsentResultSchema)(wire)).toEqual(wire)
    }
  })

  it('decodes a device-flow decision, which carries no callback', () => {
    for (const wire of [{ status: 'approved' }, { status: 'denied' }]) {
      expect(Schema.decodeUnknownSync(OAuthConsentResultSchema)(wire)).toEqual(wire)
    }
  })
})
