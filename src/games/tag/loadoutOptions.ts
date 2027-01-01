import type { MenuOption } from '@tastic/hud'

import { sharedArenaOptions } from '@/shared/match/arenaOptions'

import { TAG_POWERUP_ICONS, TAG_ROUND_SECONDS } from './constants'
import type { TagArena, TagPowerup, TagRule } from './types'

// Tag's own rows in the loadout's shared controls. Labels follow the fleet's copy rules: Title Case,
// short, no em dashes.

export const TAG_RULE_OPTIONS: MenuOption<TagRule>[] = [
  { value: 'hotPotato', label: 'Hot Potato', description: 'Last It loses', icon: 'fire' },
  { value: 'leastIt', label: 'Least Time It', description: 'Least wins', icon: 'timer-sand' }
]

// With three or four riders, when Hot Potato is played in heats.
export const TAG_PARTY_RULE_OPTIONS: MenuOption<TagRule>[] = [
  { value: 'hotPotato', label: 'Hot Potato', description: 'Last It is out', icon: 'fire' },
  { value: 'leastIt', label: 'Least Time It', description: 'Least wins', icon: 'timer-sand' }
]

export const TAG_ARENA_OPTIONS: MenuOption<TagArena>[] = sharedArenaOptions<TagArena>('tag')

// Min and Sec, not Minutes and Seconds: "1½ Minutes" left no room for the row's own title on a phone
// 360 wide.
export const TAG_ROUND_OPTIONS: MenuOption<number>[] = TAG_ROUND_SECONDS.map((seconds) => ({ value: seconds, label: seconds === 60 ? '1 Min' : seconds === 90 ? '1½ Min' : `${seconds} Sec`, icon: 'timer-outline' }))

// `other` is who the ones aimed at someone else hit.
function powerupOptions(other: string): MenuOption<TagPowerup>[] {
  return [
    { value: 'dash', label: 'Dash', description: 'Boosts your speed', icon: TAG_POWERUP_ICONS.dash },
    { value: 'freeze', label: 'Freeze', description: `Freezes ${other}`, icon: TAG_POWERUP_ICONS.freeze },
    { value: 'mud', label: 'Mud', description: `Slows ${other}`, icon: TAG_POWERUP_ICONS.mud },
    { value: 'safe', label: 'Safe', description: 'Nobody can tag you', icon: TAG_POWERUP_ICONS.safe },
    { value: 'tangle', label: 'Tangle', description: `Reverses ${other}'s controls`, icon: TAG_POWERUP_ICONS.tangle }
  ]
}

export const TAG_POWERUP_OPTIONS = powerupOptions('your opponent')
// In a party a runner's lands on It, and It's on the nearest runner.
export const TAG_PARTY_POWERUP_OPTIONS = powerupOptions('an opponent')
