import { RELAY_DOMAIN, type ConnectTarget } from './server-presets.ts'

/** The words that differ between a SMART app's connect menu and the launcher's. */
const MENU_COPY = {
  'fhir-r4': {
    heading: 'Launch with a FHIR server',
    freeEntryName: 'Another FHIR R4 server',
    freeEntryLabel: 'FHIR base URL',
    freeEntryPlaceholder: 'https://example.org/fhir',
    invalidFreeEntry: 'Enter a valid http(s) FHIR base URL, e.g. https://example.org/fhir.',
  },
  wildflower: {
    heading: 'Connect to a server',
    freeEntryName: 'Another Wildflower server',
    freeEntryLabel: 'Server URL',
    freeEntryPlaceholder: 'https://my-server.example.com',
    invalidFreeEntry: 'Enter a valid http(s) server URL, e.g. https://my-server.example.com.',
  },
} as const satisfies Record<ConnectTarget, Record<string, string>>

/** The heading (and form name) of the group that connects by relay name. */
const RELAY_GROUP_NAME = 'Official Wildflower Relay'

/** The relay name field's label. */
const RELAY_NAME_LABEL = 'Official Wildflower Relay Name'

/** The line under the relay name field, saying where the named server is found. */
const RELAY_NAME_DESCRIPTION = `This server is found at https://[Name]${RELAY_DOMAIN}`

/** The relay name field's placeholder, an example name. */
const RELAY_NAME_PLACEHOLDER = 'my-server'

/** Why a relay name entry names no relayed server (see `relayServerUrlFor`). */
const RELAY_NAME_PROBLEM =
  "Enter your server's relay name: letters, digits and hyphens, e.g. my-server."

/** What the connect menu, and the page once it is open, say of a server inside the page. */
interface InProcessServerCopy {
  /** Its name: its group's heading on the menu. */
  readonly groupName: string
  /** What it is, under the group's heading and address. */
  readonly groupNotice: string
  /** The label of the group's one pick. */
  readonly presetLabel: string
  /** What `InProcessServerLine` says above the app for as long as the server is open. */
  readonly lineText: string
  /** The label of the line's way back to the menu. */
  readonly leaveLabel: string
  /** The start of the sentence that says why it did not open. */
  readonly didNotOpen: string
}

/** The server an app's in-browser demo runs on. */
const DEMO_COPY: InProcessServerCopy = {
  groupName: 'Demo in this browser',
  groupNotice: 'Try this app with made-up records, with no server to sign in to.',
  presetLabel: 'Open the demo',
  lineText:
    'This is a demo with made-up records. Changes are kept until this tab closes or refreshes.',
  leaveLabel: 'Leave the demo',
  didNotOpen: 'The demo did not open',
}

/** The server that starts with no records. Once it is open it may hold some, so nothing said then calls it empty. */
const EMPTY_SERVER_COPY: InProcessServerCopy = {
  groupName: 'Empty server in this browser',
  groupNotice:
    'Starts with no records, with no server to sign in to. Changes are kept until this tab closes or refreshes.',
  presetLabel: 'Start on an empty server',
  lineText:
    'This server started with no records. Changes are kept until this tab closes or refreshes.',
  leaveLabel: 'Leave this server',
  didNotOpen: 'The empty server did not open',
}

export {
  DEMO_COPY,
  EMPTY_SERVER_COPY,
  type InProcessServerCopy,
  MENU_COPY,
  RELAY_GROUP_NAME,
  RELAY_NAME_DESCRIPTION,
  RELAY_NAME_LABEL,
  RELAY_NAME_PLACEHOLDER,
  RELAY_NAME_PROBLEM,
}
