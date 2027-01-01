import { describe, expect, test } from 'vite-plus/test'

import { Grant, type GrantDraft, Scope, ScopeRequest } from '../index.ts'

const patient = Scope.Contexts.Fhir.patient

const fhirV2 = (name: string, l: Scope.Permission.Cruds.Interaction[]): Scope.FhirV2 =>
  new Scope.FhirV2(patient, Scope.ResourceType.Fhir.parse(name)!, new Scope.Permission.Cruds(l))

const request = (
  requested: Scope.Any[],
  required: Scope.Any[] = []
): ScopeRequest.ScopeRequest => ({
  requested: Grant.make(requested),
  required: Grant.make(required),
})

const grant = (scopes: Scope.Any[]): GrantDraft.GrantDraft => ({
  patient: 'jordan',
  ...Grant.make(scopes),
})

describe('ScopeRequest flags — §2 / §7', () => {
  test('flagDisabled: open mode never disables; request mode disables the un-requested', () => {
    expect(ScopeRequest.flagDisabled(null, 'openid')).toBe(false)
    const req = request([Scope.Known.openid])
    expect(ScopeRequest.flagDisabled(req, 'openid')).toBe(false)
    expect(ScopeRequest.flagDisabled(req, 'offline_access')).toBe(true)
  })

  test('flagRequired: true only for a flag in the required subset', () => {
    const req = request([Scope.Known.openid, Scope.Known.profile], [Scope.Known.openid])
    expect(ScopeRequest.flagRequired(req, 'openid')).toBe(true)
    expect(ScopeRequest.flagRequired(req, 'profile')).toBe(false)
    expect(ScopeRequest.flagRequired(null, 'openid')).toBe(false)
  })
})

describe('ScopeRequest.isWithin — granted ⊆ requested (§2)', () => {
  test('open mode is always within', () => {
    expect(ScopeRequest.isWithin(grant([fhirV2('Observation', ['r'])]), null)).toBe(true)
  })

  test('a grant within the envelope passes; one exceeding it fails', () => {
    const req = request([fhirV2('Observation', ['r', 'c'])])
    expect(ScopeRequest.isWithin(grant([fhirV2('Observation', ['r'])]), req)).toBe(true)
    expect(ScopeRequest.isWithin(grant([fhirV2('Observation', ['r', 'u'])]), req)).toBe(false)
  })

  test('a wildcard request covers concrete grants beneath it', () => {
    // `patient/*.rs` requested ⇒ `patient/Observation.r` is within (was a false negative
    // under exact `(context, resource)` matching).
    const req = request([fhirV2('*', ['r', 's'])])
    expect(ScopeRequest.isWithin(grant([fhirV2('Observation', ['r'])]), req)).toBe(true)
    // ...but an interaction the wildcard request lacks still exceeds it.
    expect(ScopeRequest.isWithin(grant([fhirV2('Observation', ['c'])]), req)).toBe(false)
  })

  test('a granted flag outside the requested flags fails', () => {
    const req = request([Scope.Known.openid])
    expect(ScopeRequest.isWithin(grant([Scope.Known.openid]), req)).toBe(true)
    expect(ScopeRequest.isWithin(grant([Scope.Known.offlineAccess]), req)).toBe(false)
  })

  test('context hierarchy: a lower-context grant is within a higher-context request', () => {
    const fhirAt = (
      level: Scope.Contexts.Fhir.Level,
      name: string,
      l: Scope.Permission.Cruds.Interaction[]
    ): Scope.FhirV2 =>
      new Scope.FhirV2(
        new Scope.Contexts.Fhir(level),
        Scope.ResourceType.Fhir.parse(name)!,
        new Scope.Permission.Cruds(l)
      )
    // system/*.r covers patient/Observation.r (system ⊇ patient)...
    expect(
      ScopeRequest.isWithin(
        grant([fhirV2('Observation', ['r'])]),
        request([fhirAt('system', '*', ['r'])])
      )
    ).toBe(true)
    // ...but a patient/*.r request does not cover a system/Observation.r grant (patient ⊉ system).
    expect(
      ScopeRequest.isWithin(
        grant([fhirAt('system', 'Observation', ['r'])]),
        request([fhirV2('*', ['r'])])
      )
    ).toBe(false)
  })
})

describe('ScopeRequest.fromRequestedScopes', () => {
  test('requested = parsed scopes, required = empty (all-optional), available absent', () => {
    const req = ScopeRequest.fromRequestedScopes({ optional: ['patient/Observation.rs', 'openid'] })
    expect(Grant.render(req.requested)).toEqual(['patient/Observation.rs', 'openid'])
    expect(Grant.render(req.required)).toEqual([])
    // Clamped mode: `available` is omitted, so the clamp defaults to `requested`.
    expect(req.available).toBeUndefined()
    expect(Grant.render(ScopeRequest.availableOf(req))).toEqual([
      'patient/Observation.rs',
      'openid',
    ])
  })
})

describe('ScopeRequest.expandable — device-authorization consent (§2)', () => {
  test('requested seeds sections; the (wider) available, with requested, is the grantable envelope', () => {
    const req = ScopeRequest.expandable({
      requested: ['patient/Observation.r'],
      available: ['system/*.cruds', 'wildflower/*.cruds'],
    })
    expect(Grant.render(req.requested)).toEqual(['patient/Observation.r'])
    expect(Grant.render(req.required)).toEqual([])
    expect(Grant.render(ScopeRequest.availableOf(req)).toSorted()).toEqual([
      'patient/Observation.r',
      'system/*.cruds',
      'wildflower/*.cruds',
    ])
  })

  test('isWithin clamps to available, not requested — an un-requested-but-allowed scope is within', () => {
    const req = ScopeRequest.expandable({
      requested: ['patient/Observation.r'],
      available: ['system/*.cruds'],
    })
    // `patient/Condition.r` was never requested, but `system/*.cruds` covers it ⇒ grantable.
    expect(ScopeRequest.isWithin(grant([fhirV2('Condition', ['r'])]), req)).toBe(true)
    // Adding a whole extra resource is fine; a wildcard grant within system/* is too.
    const systemAll = new Scope.FhirV2(
      Scope.Contexts.Fhir.system,
      Scope.ResourceType.Fhir.parse('*')!,
      new Scope.Permission.Cruds(['c', 'r', 'u', 'd', 's'])
    )
    expect(ScopeRequest.isWithin(grant([systemAll]), req)).toBe(true)
  })

  test('a granted flag beyond the available flags still fails', () => {
    const req = ScopeRequest.expandable({
      requested: [],
      available: ['system/*.cruds', 'openid'],
    })
    expect(ScopeRequest.isWithin(grant([Scope.Known.openid]), req)).toBe(true)
    expect(ScopeRequest.isWithin(grant([Scope.Known.offlineAccess]), req)).toBe(false)
  })

  test('flagDisabled reads the available envelope — a flag only in available is enable-able', () => {
    const req = ScopeRequest.expandable({ requested: [], available: ['openid'] })
    expect(ScopeRequest.flagDisabled(req, 'openid')).toBe(false)
    expect(ScopeRequest.flagDisabled(req, 'offline_access')).toBe(true)
  })
})
