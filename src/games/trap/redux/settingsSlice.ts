import { createPlayerSettings } from '@tastic/shell'

import type { KeyScheme, Settings } from '@/games/trap/types'
import { DEFAULT_GRID_SIZE_TIER } from '@/shared/match/constants'
import { KEY_SCHEMES } from '@/shared/match/loadout'

// What a player who hasn't changed a thing plays with. Each player's own changes are saved over it
// (see below), so a field added later starts at its default for everyone.
export const DEFAULT_SETTINGS: Settings = {
  speedTier: 'normal',
  speedRampEnabled: false,
  cpuDifficulty: 'normal',
  gridSizeTier: DEFAULT_GRID_SIZE_TIER,
  trailSpeedTier: 'off',
  // WASD for player 1 because a wide desktop window puts player 1 on the left.
  controlScheme: { 1: 'wasd', 2: 'arrows', 3: 'ijkl', 4: 'numpad' },
  enabledPowerups: [],
  arenaVariant: 'open',
  extendIntoSafeArea: false,
  partyFullScreen: true,
  wrapEdges: false
}

// Trap's loadout, per player (@tastic/shell's createPlayerSettings): the match settings seat
// 1's player last set up, under trapSettings, and the controls each player last picked, under
// trapControls. Two seats can't share a key cluster, so when players saved the same one, the later
// seat takes the next free one in the loadout's menu order for that match.
export const playerSettings = createPlayerSettings<Settings, KeyScheme>({ id: 'trap', defaults: DEFAULT_SETTINGS, distinctControls: KEY_SCHEMES })
