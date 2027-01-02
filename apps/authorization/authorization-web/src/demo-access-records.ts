import { type Client, PatientLimit } from '@wildflowerhealthio/authorization-core/domain'
import { DateTime, Duration, Option } from 'effect'

import type { AccessRecords } from './in-process-authorization-server.ts'

/**
 * The demo's made-up records, as if its server had been in use up to `now`:
 * at least one row for each thing the access pages can do. Every id is fixed,
 * so a grant's page opens again after a reload.
 */
const demoAccessRecordsAt = (now: DateTime.Utc): AccessRecords => {
  const ago = (parts: { readonly days?: number; readonly hours?: number }): DateTime.Utc =>
    DateTime.subtract(now, parts)

  const demoClientDefaults = {
    kind: 'public',
    disabledAt: null,
    softwareId: null,
    initiateLoginUri: null,
    logoUri: null,
    essential: false,
    kept: null,
    refreshPolicy: {
      idleTtl: Option.some(Duration.days(7)),
      maxTtl: Option.some(Duration.days(30)),
      endsWithBrowserSession: false,
    },
  } as const

  const medicationReminders: Client.Type = {
    ...demoClientDefaults,
    clientId: 'demo-medication-reminders',
    name: 'Medication Reminders',
    redirectUris: ['https://medication-reminders.example/'],
    allowedScopes: ['openid', 'system/MedicationRequest.rs', 'system/Medication.rs'],
    allowedGrantTypes: ['authorization_code', 'refresh_token'],
    registeredAt: ago({ days: 60 }),
  }
  // May not refresh its sign-ins: its refresh policy goes unused, and its
  // grant has no Session lifetime.
  const labResultCharts: Client.Type = {
    ...demoClientDefaults,
    clientId: 'demo-lab-result-charts',
    name: 'Lab Result Charts',
    redirectUris: ['https://lab-result-charts.example/'],
    allowedScopes: ['openid', 'system/Observation.rs'],
    allowedGrantTypes: ['authorization_code'],
    registeredAt: ago({ days: 12 }),
  }
  const watchSync: Client.Type = {
    ...demoClientDefaults,
    clientId: 'demo-watch-sync',
    name: 'Watch Sync',
    redirectUris: [],
    allowedScopes: ['system/Observation.cu'],
    allowedGrantTypes: ['urn:ietf:params:oauth:grant-type:device_code', 'refresh_token'],
    registeredAt: ago({ days: 30 }),
  }
  const symptomDiary: Client.Type = {
    ...demoClientDefaults,
    clientId: 'demo-symptom-diary',
    name: 'Symptom Diary',
    redirectUris: ['https://symptom-diary.example/'],
    allowedScopes: ['openid', 'system/Condition.rs'],
    allowedGrantTypes: ['authorization_code', 'refresh_token'],
    registeredAt: ago({ days: 45 }),
    disabledAt: ago({ days: 5 }),
  }
  const wildflowerHost: Client.Type = {
    ...demoClientDefaults,
    clientId: 'demo-wildflower-host',
    name: 'Wildflower Host',
    redirectUris: [],
    allowedScopes: ['openid', 'system/*.cruds'],
    allowedGrantTypes: ['authorization_code', 'refresh_token'],
    registeredAt: ago({ days: 90 }),
    essential: true,
  }

  return {
    grants: [
      {
        id: 'demo-grant-medication-reminders',
        clientId: medicationReminders.clientId,
        scopes: medicationReminders.allowedScopes,
        grantType: 'authorization_code',
        redirectUri: 'https://medication-reminders.example/',
        grantedAt: ago({ days: 60 }),
        lastUsedAt: ago({ hours: 3 }),
        patientLimit: PatientLimit.nobody,
      },
      {
        id: 'demo-grant-lab-result-charts',
        clientId: labResultCharts.clientId,
        scopes: labResultCharts.allowedScopes,
        grantType: 'authorization_code',
        redirectUri: 'https://lab-result-charts.example/',
        grantedAt: ago({ days: 12 }),
        lastUsedAt: null,
        patientLimit: PatientLimit.nobody,
      },
      {
        id: 'demo-grant-watch',
        clientId: watchSync.clientId,
        scopes: watchSync.allowedScopes,
        grantType: 'device_code',
        deviceName: 'My watch',
        grantedAt: ago({ days: 30 }),
        lastUsedAt: ago({ hours: 1 }),
        patientLimit: PatientLimit.nobody,
      },
    ],
    clients: [wildflowerHost, medicationReminders, symptomDiary, watchSync, labResultCharts],
    // Neither is held by the caller: revoking this browser would sign the page
    // out, and straight back in to a new demo.
    browserSessions: [
      {
        sid: 'demo-session-on-device',
        kind: 'same_device',
        name: null,
        createdAt: ago({ hours: 2 }),
        expiresAt: DateTime.add(now, { hours: 6 }),
        lastSeenAt: ago({ hours: 1 }),
        heldByCaller: false,
      },
      {
        sid: 'demo-session-paired',
        kind: 'paired',
        name: 'Kitchen tablet',
        createdAt: ago({ hours: 20 }),
        expiresAt: DateTime.add(now, { hours: 4 }),
        lastSeenAt: ago({ hours: 4 }),
        heldByCaller: false,
      },
    ],
  }
}

export { demoAccessRecordsAt }
