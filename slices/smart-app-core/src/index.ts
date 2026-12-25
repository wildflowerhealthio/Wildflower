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
} from './connect-copy.ts'
export { serverUrlForFreeEntry, serverUrlForRelayEntry } from './server-entry.ts'
export type { ServerEntryOutcome } from './server-entry.ts'
export {
  DEFAULT_SERVER_PRESET_GROUPS,
  DEFAULT_SERVER_PRESETS,
  RELAY_DOMAIN,
  relayServerUrlFor,
  serverPresetGroupsFor,
} from './server-presets.ts'
export type { ConnectTarget, ServerPreset, ServerPresetGroup } from './server-presets.ts'
