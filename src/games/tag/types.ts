import type { Direction, GridCell, GridSize } from '@tastic/grid'

import type { SharedArenaVariant } from '@/shared/match/arenaOptions'
import type { CpuDifficulty, GridSizeTier, KeyScheme, Places, Player, PlayerMap, RoundOutcome, SpeedTier } from '@/shared/match/types'
import type { Effects, Pickup } from '@/shared/powerups'

// Tag: two riders on one board (three or four in a party round), one of them It. It touches another
// rider (coming within reach of them, TAG_REACH_PX: the edge of It's glow) to make them It instead, and
// the new It stands frozen for a moment while the old one gets away (no tag-backs). Nothing crashes:
// riding into the board's edge or a pillar stops a rider, dazed for a second, until they turn, riders
// never block each other, and with no trail to run into, a rider can turn straight back. The clock
// decides the round.

export type TagPhase = 'onboarding' | 'playing' | 'roundOver'

// Which way the seats face each other: top and bottom (a phone flat on a table), or left and right (a
// wide window). Decides where each rider starts.
export type TagLayout = 'faceToFace' | 'sideBySide'

// How the clock decides the round (the loadout's Rules). 'hotPotato': whoever's It when time runs out
// loses; with three or four riders the round is heats (TAG_HEAT_MS), each putting whoever's It as it
// ends out, until one is left. 'leastIt': whoever spent least of the round as It wins.
export type TagRule = 'hotPotato' | 'leastIt'

// What's on the board besides the riders: every shared arena but 'underpass' (Snake's Tunnels, Trap's
// Overpass), which only means something where a trail can cross another there, and Tag has no trails.
export type TagArena = Exclude<SharedArenaVariant, 'underpass'>

// Tag's powerups, Tag's names for the effects every game shares (src/games/shared/powerups.ts: same
// colors and icons everywhere; TAG_POWERUP_EFFECTS in constants.ts says which is which):
// - Dash (yours): double speed.
// - Freeze (theirs): they stand still, and a frozen It can't tag.
// - Mud (theirs): half speed for a while, a longer, softer Freeze (a slowed It can still tag).
// - Safe (yours): nobody can tag you for a while. Only while you're running: tapped as It, it stays
//   held for when you're not.
// - Tangle (theirs): their steering is reversed.
// "Theirs" is always It for a runner's, and the nearest runner for It's (applyTagActivation).
// No forced speed-up (Turf's Gust): with nothing to crash into, it would only ever help its target.
export type TagPowerup = 'dash' | 'freeze' | 'mud' | 'safe' | 'tangle'

export interface TagOptions {
  rule: TagRule
  arena: TagArena
  // Not a party's Hot Potato's, whose heats last TAG_HEAT_MS.
  roundSeconds: number
  // The powerups that can turn up on the board. None: powerups are off.
  powerups: TagPowerup[]
}

// A block of cells nobody can ride through.
export interface TagPillar {
  x: number
  y: number
  width: number
  height: number
}

export interface TagPortal {
  a: GridCell
  b: GridCell
}

export interface TagPlayer {
  head: GridCell
  direction: Direction
  // Its queued turns, two deep (applyTagTurn): the one its next step takes when that way is open,
  // and one swiped after it, taken on the step after.
  pendingDirection: Direction | null
  queuedDirection: Direction | null
  // The last few cells it rode through, oldest first, the head's cell last: the short tail drawn
  // behind it. Nothing collides with it.
  recent: GridCell[]
  // How far through its next step it is, in hundredths of a cell. It rides a little faster than the
  // others, so its steps come more often (see TAG_IT_SPEED and tickTag).
  stride: number
  // The powerup it's holding, used with a tap or its powerup key. One at a time: picking up another
  // swaps it.
  held: TagPowerup | null
  effects: Effects
  // Dazed by riding into the edge or a pillar, it stands still, and as It can't tag, through this
  // tick (TagMeasures.dazeTicks after the bump). Safe doesn't stop it. 0 when it hasn't been.
  dazedThrough: number
  // Up against the edge or a pillar since its last step, so riding on into it (or turning into
  // another) doesn't daze it again: only the bump does.
  stuck: boolean
}

// What happened on the last tick, for sounds, haptics and flashes. Reset every tick.
export interface TagEvents {
  // The seat that was made It this tick, if anyone was tagged.
  tagged: Player | null
  // Seats that rode into the edge or a pillar this tick, and are dazed.
  dazed: Player[]
  // Seats that picked up a powerup.
  collected: Player[]
}

export interface TagState {
  phase: TagPhase
  // Every seat in the round, in seat order, those that are out included.
  seats: readonly Player[]
  grid: GridSize
  pillars: TagPillar[]
  portals: TagPortal[]
  // The blocked cells, row by row (index y * cols + x): 1 where nobody can ride.
  blocked: Uint8Array
  // The cells a notch, Dynamic Island, home indicator or speaker cutout hides when the round plays
  // under the safe areas (Full Screen; safeAreaMask), row by row: 1 where no powerup box may go. All
  // zero otherwise.
  unsafe: Uint8Array
  // An out rider's stays as it was when it went out: where its head was and the cells behind it.
  players: PlayerMap<TagPlayer>
  // The seats that are out (a party's Hot Potato), and the place each took: the same object until
  // another goes out.
  out: Places
  // At most one, when powerups are on.
  pickups: Pickup<TagPowerup>[]
  it: Player
  // Who tagged It in this heat (or round): the next It, if It is out as the heat ends. Null while
  // whoever started it as It still is.
  taggedBy: Player | null
  // It stands frozen, and can't tag, through this tick: the others' head start after a tag, or as a heat
  // starts.
  frozenThrough: number
  // The tick this heat ends on, in a round played in heats (a party's Hot Potato). Null in every other,
  // which has one clock (finishTagOnTime).
  heatEndsAt: number | null
  // Ticks each seat has spent as It this round.
  itTicks: PlayerMap<number>
  tags: number
  outcome: RoundOutcome | null
  tick: number
  // How far into the next tick the round is, 0 up to 1: the round screen plays a tick in parts, a
  // part a frame, so each rider steps on its own clock (see tickTag).
  sinceTick: number
  events: TagEvents
  measures: TagMeasures
}

// Tag's distances and times in this round's cells and ticks, from the px and ms they're set in
// (constants.ts) and the round's cell size and speed, so Tag plays the same on screen at every grid
// size and speed.
export interface TagMeasures {
  // Cells per TAG_UNIT_PX, for what's tuned in units of Tag's old cells (the CPU's distances).
  unit: number
  // How near It has to come to tag, head center to head center, in cells (TAG_REACH_PX).
  reach: number
  freezeTicks: number
  dazeTicks: number
  heatTicks: number
  effectTicks: Record<TagPowerup, number>
}

// Tag's loadout, saved per player (see settings.ts): its own rules, plus the speed, grid size, CPU
// level and controls every game in the pack has.
export interface TagSettings extends TagOptions {
  // Full Screen: the board plays under the device's safe areas (MatchScreen's fullBleed), with nothing a
  // player needs to see or reach put under a cutout (safeAreaMask, and the HUD pushed in by the insets).
  extendIntoSafeArea: boolean
  // Full Screen in a party on a big screen, which goes by this and not the one above (useBigScreenParty).
  partyFullScreen: boolean
  speedTier: SpeedTier
  gridSizeTier: GridSizeTier
  cpuDifficulty: CpuDifficulty
  controlScheme: PlayerMap<KeyScheme>
}
