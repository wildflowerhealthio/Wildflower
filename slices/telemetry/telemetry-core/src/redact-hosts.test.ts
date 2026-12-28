import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, test } from 'vite-plus/test'
import { makeHostRedactor } from './redact-hosts.ts'

describe('makeHostRedactor', () => {
  test.each([
    {
      case: 'a relay tunnel in a script URL, keeping its path and file name',
      text: 'https://android-emu.relay.wildflowerhealth.io/assets/index-BfXk2c1a.js',
      redacted: 'https://{host}/assets/index-BfXk2c1a.js',
    },
    {
      case: 'a relay tunnel nested deeper, in any case, with a port',
      text: 'GET https://A.B.Relay.WildflowerHealth.IO:8443/fhir failed',
      redacted: 'GET https://{host}/fhir failed',
    },
    {
      case: 'a relay tunnel at the end of a sentence',
      text: 'Could not reach babbage.relay.wildflowerhealth.io.',
      redacted: 'Could not reach {host}.',
    },
    {
      case: 'a relay tunnel in front of more labels',
      text: 'babbage.relay.wildflowerhealth.io.example.org',
      redacted: '{host}.example.org',
    },
  ])('replaces $case with no hosts to redact', ({ text, redacted }) => {
    expect(makeHostRedactor([])(text)).toBe(redacted)
  })

  test.each([
    'relay.wildflowerhealth.io',
    'https://launcher.wildflowerhealth.io/',
    'http://tauri.localhost/assets/index.js',
    'http://localhost:5173/src/main.tsx',
  ])('leaves %s as written', (text) => {
    expect(makeHostRedactor([])(text)).toBe(text)
  })

  test.each([
    {
      case: 'the host as written',
      text: 'Failed to fetch babbage.example',
      redacted: 'Failed to fetch {host}',
    },
    {
      case: 'the host with another port',
      text: 'https://babbage.example:9999/fhir/Patient',
      redacted: 'https://{host}/fhir/Patient',
    },
    {
      case: 'the host in another case',
      text: 'https://BABBAGE.Example/assets/index.js',
      redacted: 'https://{host}/assets/index.js',
    },
    {
      case: 'a subdomain of the host',
      text: 'https://api.babbage.example/r4',
      redacted: 'https://{host}/r4',
    },
    {
      case: 'the host registered by its origin',
      text: 'at https://fhir.example:8443/r4',
      redacted: 'at https://{host}/r4',
    },
    {
      case: 'the host registered with a trailing dot',
      text: 'https://dotted.example/r4',
      redacted: 'https://{host}/r4',
    },
    {
      case: 'the host after a dot',
      text: 'cookie for .babbage.example and ...babbage.example',
      redacted: 'cookie for .{host} and ...{host}',
    },
    {
      case: 'the host in a percent-encoded URL',
      text: 'iss=https%3A%2F%2Fbabbage.example%2Fr4',
      redacted: 'iss=https%3A%2F%2F{host}%2Fr4',
    },
    {
      case: 'the host in a twice percent-encoded URL',
      text: 'next=https%253A%252F%252FBabbage.Example%253A8443%252Fr4',
      redacted: 'next=https%253A%252F%252F{host}%253A8443%252Fr4',
    },
    {
      case: 'the host after a backslash escape',
      text: String.raw`"reach\nbabbage.example\u002Fbabbage.example"`,
      redacted: String.raw`"reach\n{host}\u002F{host}"`,
    },
    {
      case: 'the host run on into more labels',
      text: 'babbage.example.status babbage.example.Retrying babbage.example.org',
      redacted: '{host}.status {host}.Retrying {host}.org',
    },
    {
      case: 'the host in quotes, backticks and brackets',
      text: '"babbage.example" `babbage.example` (babbage.example:8443)',
      redacted: '"{host}" `{host}` ({host})',
    },
  ])('replaces $case', ({ text, redacted }) => {
    expect(
      makeHostRedactor(['babbage.example:8443', 'https://fhir.example:8443', 'dotted.example.'])(
        text
      )
    ).toBe(redacted)
  })

  test('replaces a relay tunnel in a percent-encoded URL', () => {
    expect(makeHostRedactor([])('to=https%3A%2F%2Fbabbage.relay.wildflowerhealth.io%2Fx')).toBe(
      'to=https%3A%2F%2F{host}%2Fx'
    )
  })

  test.each(['xbabbage.example', 'babbage.examples', 'xbabbage.example.org', 'babbage-example'])(
    'leaves %s, which only contains the host to redact, as written',
    (text) => {
      expect(makeHostRedactor(['babbage.example'])(text)).toBe(text)
    }
  )

  test('tries the longer host first', () => {
    const redactHosts = makeHostRedactor(['babbage.example', 'babbage.example.org'])

    expect(redactHosts('babbage.example.org:8443 and babbage.example')).toBe('{host} and {host}')
  })

  test('ignores kept hosts and input it cannot read as a host', () => {
    const redactHosts = makeHostRedactor(['localhost:8080', 'wildflowerhealth.io', '', 'a b'])

    expect(redactHosts('localhost:8080 wildflowerhealth.io a b')).toBe(
      'localhost:8080 wildflowerhealth.io a b'
    )
  })

  test('ignores a path, which names no host', () => {
    const text = '/api/fhir/r4 and fhir'

    expect(makeHostRedactor(['/fhir', 'fhir/r4', 'api/fhir/r4'])(text)).toBe(text)
  })

  test.each([
    {
      case: 'at the start of a URL’s authority',
      text: 'GET http://FHIR:8080/fhir/Patient',
      redacted: 'GET http://{host}/fhir/Patient',
    },
    {
      case: 'without a port at the start of a URL’s authority',
      text: 'http://fhir/metadata',
      redacted: 'http://{host}/metadata',
    },
    { case: 'after credentials', text: 'admin@fhir', redacted: 'admin@{host}' },
    {
      case: 'with a port',
      text: 'Could not reach fhir:8080.',
      redacted: 'Could not reach {host}.',
    },
    {
      case: 'in a percent-encoded URL',
      text: 'iss=http%3A%2F%2Ffhir%3A8080%2Ffhir',
      redacted: 'iss=http%3A%2F%2F{host}%3A8080%2Ffhir',
    },
    {
      case: 'in a JSON-escaped URL',
      text: '{"iss":"http:\\/\\/fhir\\/r4"}',
      redacted: '{"iss":"http:\\/\\/{host}\\/r4"}',
    },
  ])('replaces a single-label host $case', ({ text, redacted }) => {
    expect(makeHostRedactor(['fhir:8080'])(text)).toBe(redacted)
  })

  test.each(['FHIR R4', 'fhir_server_host', 'the fhir server', '/api/fhir/r4', 'fhir-r4'])(
    'leaves the single-label host as a word in %s',
    (text) => {
      expect(makeHostRedactor(['fhir:8080'])(text)).toBe(text)
    }
  )

  test('escapes the host it is given', () => {
    expect(makeHostRedactor(['babbage.example'])('babbagexexample')).toBe('babbagexexample')
  })

  test('property: redacting twice is the same as redacting once', () => {
    fc.assert(
      fc.property(fc.domain(), fc.string(), fc.string(), (host, before, after) => {
        const redactHosts = makeHostRedactor([host])
        const redacted = redactHosts(`${before} https://${host}/x ${after}`)

        expect(redacted).toContain('https://{host}/x')
        expect(redactHosts(redacted)).toBe(redacted)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
