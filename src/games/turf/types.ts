import type { Direction, GridCell, GridSize } from '@tastic/grid'

import type { SharedArenaVariant } from '@/shared/match/arenaOptions'
import type { CpuDifficulty, GridSizeTier, KeyScheme, SpeedTier } from '@/shared/match/types'
import type { Effects, Pickup } from '@/shared/powerups'

// Turf: two riders on one board, each starting on a small square of their own ground. Leaving it lays
// a trail; getting back to it claims the trail and everything the trail encloses, the other rider's
// ground included. A round ends on a crash, when one rider's ground is all taken (suffocated), or when
// the clock runs out (most ground wins).

export type TurfSeat = 1 | 2

export type TurfPhase = 'onboarding' | 'playing' | 'roundOver'

// Which way the seats face each other: top and bottom (a phone flat on a table), or left and right (a
// wide window). Decides where each rider's ground starts.
export type TurfLayout = 'faceToFace' | 'sideBySide'

// What a crash costs (the loadout's Crashes option). 'out' is the classic rule: the round is over.
// 'home' is the gentler one: the rider loses their trail and flies back to the middle of their
// biggest patch of ground to start again, so a round only ends on the clock or a suffocation.
export type TurfCrashRule = 'out' | 'home'
// Every shared arena but 'underpass' (Snake's Tunnels, Trap's Overpass), which only means something
// where a trail can cross another there: Turf has its Cross Your Own Trail rule for that.
export type TurfArena = Exclude<SharedArenaVariant, 'underpass'>

// Turf's powerups, Turf's names for the effects every game shares (src/games/shared/powerups.ts:
// same colors and icons everywhere; TURF_POWERUP_EFFECTS in constants.ts says which is which):
// - Dash (yours): double speed. Trap's Overdrive.
// - Frost (theirs): frozen in place. Trap's Stasis.
// - Mud (theirs): half speed for a while, a longer, softer Frost.
// - Fence (yours): for a while nothing but the board's edge crashes you: nobody can cut your trail,
//   you can cross your own, and a head-on never takes you out. Trap's Shield.
// - Sod (yours): the ground around your head becomes yours at once, which brings you home if you're
//   out, claiming your trail.
// - Tangle (theirs): their steering is reversed. Trap's Hack.
// - Gust (theirs): forced double speed. Trap's Overclock.
export type TurfPowerup = 'dash' | 'frost' | 'mud' | 'fence' | 'sod' | 'tangle' | 'gust'

export interface TurfRules {
  arena: TurfArena
  crash: TurfCrashRule
  // Whether riding into your own trail is a crash. When it isn't, a trail may cross itself.
  ownTrailDeadly: boolean
  // The powerups that can turn up on the board. None: powerups are off.
  powerups: TurfPowerup[]
}

export const DEFAULT_TURF_RULES: TurfRules = { arena: 'open', crash: 'out', ownTrailDeadly: true, powerups: [] }

// A round's options as the loadout picks them: the rules plus the clock.
export interface TurfOptions extends TurfRules {
  roundSeconds: number
}

export type TurfEndReason = 'crash' | 'suffocation' | 'time'

export type TurfOutcome = { type: 'win'; winner: TurfSeat; reason: TurfEndReason } | { type: 'draw'; reason: TurfEndReason }

export interface TurfPlayer {
  head: GridCell
  direction: Direction
  // Its queued turns, two deep (the shared turnQueue): the one the next tick takes and one swiped
  // after it, taken the tick after.
  pendingDirection: Direction | null
  queuedDirection: Direction | null
  // The cells laid since leaving their own ground, oldest first, the head's cell last. Empty while the
  // rider is on their own ground.
  trail: GridCell[]
  // The last cell of their own ground before the trail began, where the trail is drawn from. Null
  // while they're on their own ground.
  leftFrom: GridCell | null
  alive: boolean
  // Where the rider crashed (null when they didn't): the cell they hit, which is off the board for a
  // wall.
  crashCell: GridCell | null
  // The powerup they're holding, used with a tap or their powerup key. One at a time: picking up
  // another swaps it.
  held: TurfPowerup | null
  effects: Effects
  // Under Crash Sends Home, the flight home after a crash. Null the rest of the time.
  flight: TurfFlight | null
}

// A rider flying home after a crash (the 'home' rule). It's already home (its head), and stands still
// there through tick `landsAtTick` while the board draws it flying in from `from`, the cell it crashed
// at on tick `startTick` (off the board for the edge). `trail` is the trail it lost, from the cell of its
// ground it left, for the board to wipe out.
export interface TurfFlight {
  from: GridCell
  trail: GridCell[]
  startTick: number
  landsAtTick: number
}

// What happened on the last tick, for sounds, haptics and flashes. Reset every tick.
export interface TurfEvents {
  // Cells each seat claimed by getting back to its ground.
  captured: Record<TurfSeat, number>
  crashed: TurfSeat[]
  // Seats a crash sent back to their ground (the 'home' rule).
  sentHome: TurfSeat[]
  // Seats that picked up a powerup.
  collected: TurfSeat[]
}

export interface TurfState {
  phase: TurfPhase
  grid: GridSize
  obstacles: GridCell[]
  portals: { a: GridCell; b: GridCell }[]
  // The static blocked cells from obstacle arenas.
  blocked: Uint8Array
  // The cells a notch, Dynamic Island, home indicator or speaker cutout hides when the round plays
  // under the safe areas (Full Screen; safeAreaMask), row by row: 1 where no powerup box may go. All
  // zero otherwise.
  unsafe: Uint8Array
  // Who owns each cell, row by row (index y * cols + x): 0 for nobody, else the seat.
  owner: Uint8Array
  // How many cells each seat owns, kept in step with `owner`.
  ground: Record<TurfSeat, number>
  players: Record<TurfSeat, TurfPlayer>
  // At most one, when powerups are on.
  pickups: Pickup<TurfPowerup>[]
  outcome: TurfOutcome | null
  tick: number
  events: TurfEvents
}

// Turf's loadout, saved per player (see settings.ts): its own rules, plus the speed, grid size, CPU
// level and controls every game in the pack has.
export interface TurfSettings extends TurfOptions {
  // Full Screen: the board plays under the device's safe areas (MatchScreen's fullBleed), with nothing a
  // player needs to see or reach put under a cutout (safeAreaMask, and the HUD pushed in by the insets).
  extendIntoSafeArea: boolean
  speedTier: SpeedTier
  gridSizeTier: GridSizeTier
  cpuDifficulty: CpuDifficulty
  controlScheme: Record<TurfSeat, KeyScheme>
}
