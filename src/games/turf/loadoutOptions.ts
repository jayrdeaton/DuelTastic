import type { MenuOption } from '@tastic/hud'

import { sharedArenaOptions } from '@/shared/match/arenaOptions'

import { TURF_POWERUP_ICONS, TURF_ROUND_SECONDS } from './constants'
import type { TurfArena, TurfCrashRule, TurfPowerup } from './types'

// Turf's own rows in the loadout's shared controls. Labels follow the fleet's copy rules: Title Case,
// short, no em dashes.

// No descriptions: the names say it, and there's no room beside them for a caption in the setup list on a phone ("The first ...").
export const TURF_CRASH_OPTIONS: MenuOption<TurfCrashRule>[] = [
  { value: 'out', label: 'Crash Ends Round', icon: 'flag-checkered' },
  { value: 'home', label: 'Crash Sends Home', icon: 'home-outline' }
]

export const TURF_ARENA_OPTIONS: MenuOption<TurfArena>[] = sharedArenaOptions<TurfArena>('turf')

// A one-row toggle, in the same menu as the crash rule (the multi-select row Trap's arena menu
// uses for its board toggles).
export const TURF_OWN_TRAIL_SAFE_OPTION: MenuOption<'ownTrailSafe'> = { value: 'ownTrailSafe', label: 'Cross Your Own Trail', description: 'Your trail never crashes you', icon: 'vector-polyline' }

// Min, not Minutes: "2 Minutes" left no room for the row's own title on a phone 360 wide.
export const TURF_ROUND_OPTIONS: MenuOption<number>[] = TURF_ROUND_SECONDS.map((seconds) => ({ value: seconds, label: `${seconds / 60} Min`, icon: 'timer-outline' }))

// `other` is who the ones aimed at someone else hit.
function powerupOptions(other: string): MenuOption<TurfPowerup>[] {
  return [
    { value: 'dash', label: 'Dash', description: 'Boosts your speed', icon: TURF_POWERUP_ICONS.dash },
    { value: 'frost', label: 'Frost', description: `Freezes ${other}`, icon: TURF_POWERUP_ICONS.frost },
    { value: 'mud', label: 'Mud', description: `Slows ${other}`, icon: TURF_POWERUP_ICONS.mud },
    { value: 'fence', label: 'Fence', description: 'Only the edge can crash you', icon: TURF_POWERUP_ICONS.fence },
    { value: 'sod', label: 'Sod', description: 'Claims turf instantly', icon: TURF_POWERUP_ICONS.sod },
    { value: 'tangle', label: 'Tangle', description: `Reverses ${other}'s controls`, icon: TURF_POWERUP_ICONS.tangle },
    { value: 'gust', label: 'Gust', description: `Forces ${other} to boost`, icon: TURF_POWERUP_ICONS.gust }
  ]
}

export const TURF_POWERUP_OPTIONS = powerupOptions('your opponent')
// In a party one aimed at someone else hits the nearest rider.
export const TURF_PARTY_POWERUP_OPTIONS = powerupOptions('the nearest opponent')
