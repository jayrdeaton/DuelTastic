import { type GridCell, type GridSize, isInBounds } from '@tastic/grid'

import type { Player, PlayerMap } from '@/shared/match/types'

// What every DuelTastic game's powerups share, whatever each game calls them: what an effect does
// and how it times out, where a mystery box turns up and how it's picked up, the CPU's sums about
// them, and the colors and icons that say which effect is which. Trap's own older powerup code
// reads its colors, icons, pickup radius and box sizing from here too (constants/game.ts), so a
// Frost in Turf and a Stasis in Trap look the same. Moves to the pack's shared/ with the games.

// ─── Effects ────────────────────────────────────────────────────────────────

// What a powerup does. Each game names its own (Turf's Dash and Tag's Dash are boosts, Trap's
// Hack is a reverse):
// - boost: the rider who used it rides at double speed.
// - freeze: the other rider stands still.
// - slow: the other rider rides at half speed: a longer, softer freeze.
// - rush: the other rider is forced to double speed.
// - reverse: the other rider's steering is reversed.
// - shield: protects the rider who used it; from what is each game's (crashes in Turf, being tagged
//   in Tag).
export type EffectKind = 'boost' | 'freeze' | 'slow' | 'rush' | 'reverse' | 'shield'

export type SpeedKind = 'boost' | 'freeze' | 'slow' | 'rush'

// Who an effect lands on: the rider who used it, or the other one.
export const EFFECT_TARGETS: Record<EffectKind, 'self' | 'other'> = { boost: 'self', freeze: 'other', slow: 'other', rush: 'other', reverse: 'other', shield: 'self' }

// The ring around an affected head, keyed by what's driving the effect, so being sped up by your own
// boost reads differently from a rush forced on you.
export const EFFECT_COLORS: Record<EffectKind, string> = {
  boost: '#FFC107', // gold: your own speed-up
  freeze: '#29B6F6', // ice blue: frozen
  slow: '#A1662F', // mud brown: stuck in the mud
  rush: '#E53935', // red: danger, forced on you
  reverse: '#AB47BC', // violet: your steering's been tampered with
  shield: '#26C6DA' // bright cyan: protected
}

// The held powerup's icon in its holder's badge (MDI names). The box on the board never shows it.
export const EFFECT_ICONS: Record<EffectKind, string> = { boost: 'speedometer', freeze: 'pause-circle-outline', slow: 'snail', rush: 'chip', reverse: 'swap-horizontal-bold', shield: 'shield-outline' }

// An effect lasts through the tick `expiresAtTick` and is gone after it.
export interface TimedEffect {
  expiresAtTick: number
}

// What's on a rider: one speed effect at a time (a new one replaces it, so a boost thaws a freeze),
// a reverse and a shield.
export interface Effects {
  speed: (TimedEffect & { kind: SpeedKind }) | null
  reverse: TimedEffect | null
  shield: TimedEffect | null
}

export const NO_EFFECTS = (): Effects => ({ speed: null, reverse: null, shield: null })

export const isActive = (effect: TimedEffect | null, tick: number) => effect !== null && tick <= effect.expiresAtTick

const MULTIPLIERS: Record<SpeedKind, 0 | 0.5 | 2> = { freeze: 0, slow: 0.5, boost: 2, rush: 2 }

// How many times its usual pace a rider rides on tick `tick`: 0 frozen, a half slowed, 2 boosted or
// rushed, else 1.
export function speedMultiplier(effects: Effects, tick: number): 0 | 0.5 | 1 | 2 {
  if (!effects.speed || !isActive(effects.speed, tick)) return 1
  return MULTIPLIERS[effects.speed.kind]
}

// Whole cells a rider covers on tick `tick`, for a game that moves a cell at a time: 0 frozen, 2
// boosted or rushed, and slowed, one every other tick (on the even ticks), else 1.
export function cellsOnTick(effects: Effects, tick: number): number {
  const m = speedMultiplier(effects, tick)
  return Math.floor(tick * m) - Math.floor((tick - 1) * m)
}

export const isFrozen = (effects: Effects, tick: number) => speedMultiplier(effects, tick) === 0

// Frozen or slowed: riding below its usual pace.
export const isSlowed = (effects: Effects, tick: number) => speedMultiplier(effects, tick) < 1

export const isShielded = (effects: Effects, tick: number) => isActive(effects.shield, tick)

// Ticks an effect has left after tick `tick`; 0 when there isn't one.
export const ticksLeft = (effect: TimedEffect | null, tick: number) => (effect ? Math.max(0, effect.expiresAtTick - tick) : 0)

// An effect added until `expiresAtTick`, replacing one of the same sort.
export function addEffect(effects: Effects, kind: EffectKind, expiresAtTick: number): Effects {
  if (kind === 'reverse') return { ...effects, reverse: { expiresAtTick } }
  if (kind === 'shield') return { ...effects, shield: { expiresAtTick } }
  return { ...effects, speed: { kind, expiresAtTick } }
}

// The effects still going after tick `tick`, for the end of it.
export function expireEffects(effects: Effects, tick: number): Effects {
  const keep = <T extends TimedEffect>(effect: T | null) => (effect && tick >= effect.expiresAtTick ? null : effect)
  return { speed: keep(effects.speed), reverse: keep(effects.reverse), shield: keep(effects.shield) }
}

export interface PowerupHolder {
  held: string | null
  effects: Effects
}

// Uses a held powerup's effect: on its holder, or on `other`, the rider one aimed at "the other rider" hits
// (EFFECT_TARGETS; nearestRider), until `expiresAtTick`, emptying the holder's slot.
export function activateEffect<P extends PowerupHolder>(players: PlayerMap<P>, seat: Player, other: Player, kind: EffectKind, expiresAtTick: number): PlayerMap<P> {
  const target = EFFECT_TARGETS[kind] === 'self' ? seat : other
  const emptied: PlayerMap<P> = { ...players, [seat]: { ...players[seat]!, held: null } }
  const hit = emptied[target]!
  return { ...emptied, [target]: { ...hit, effects: addEffect(hit.effects, kind, expiresAtTick) } }
}

// ─── Pickups ────────────────────────────────────────────────────────────────

// A powerup waiting on the board. What it is stays hidden until someone picks it up.
export interface Pickup<T extends string> {
  id: string
  type: T
  cell: GridCell
}

// A rider picks a box up by passing within this many cells of it, straight or diagonally: the box is
// drawn wider than a cell.
export const PICKUP_RADIUS_CELLS = 1

// The box on the board: about as wide as the cells it's picked up from, but never smaller than 9px
// however small the cells (Trap's and Turf's are 5 to 14px), nor bigger than 26px however big
// (Tag's are 16 to 30px, where 1.8 cells would cover the pillars round it). Animated in when it turns
// up, then pulsing until it's picked up.
export function pickupRadiusPx(cellPx: number): number {
  return Math.min(Math.max(cellPx * 1.8, 9), 26)
}
export const PICKUP_SPAWN_FADE_MS = 260
export const PICKUP_PULSE_DURATION_MS = 900
export const PICKUP_PULSE_SCALE = 0.16

// The cells a box is picked up from (its own and the ring round it, on the board), row by row.
export function pickupFootprint(cell: GridCell, grid: GridSize): number[] {
  const cells: number[] = []
  for (let dy = -PICKUP_RADIUS_CELLS; dy <= PICKUP_RADIUS_CELLS; dy++) {
    for (let dx = -PICKUP_RADIUS_CELLS; dx <= PICKUP_RADIUS_CELLS; dx++) {
      const c = { x: cell.x + dx, y: cell.y + dy }
      if (isInBounds(c, grid)) cells.push(c.y * grid.cols + c.x)
    }
  }
  return cells
}

// The box a head is within reach of, if any, and the boxes left once it's taken.
export function takePickup<T extends string>(pickups: Pickup<T>[], head: GridCell): { taken: Pickup<T>; rest: Pickup<T>[] } | null {
  const taken = pickups.find((p) => Math.abs(p.cell.x - head.x) <= PICKUP_RADIUS_CELLS && Math.abs(p.cell.y - head.y) <= PICKUP_RADIUS_CELLS)
  return taken ? { taken, rest: pickups.filter((p) => p.id !== taken.id) } : null
}

// A box turns up at least this many cells (straight or diagonally) from either head, so it's never
// handed to whoever happens to be next to it.
export const PICKUP_MIN_DISTANCE = 4
// How much nearer one rider a box may turn up than the next nearest, in steps.
export const PICKUP_FAIR_SLACK = 2
// How much further from the riders than the nearest fair cell a box may turn up, in steps, so it's
// somewhere between them rather than anywhere along the line that's as far from each.
export const PICKUP_SPREAD = 12
// Cells kept clear of boxes along each edge, where the glyph would hang off the board.
export const PICKUP_EDGE_MARGIN = 2

export interface PickupPlacement {
  grid: GridSize
  // Every rider still in.
  heads: readonly GridCell[]
  // Cells a box's footprint has to keep clear of (a trail in Turf, a pillar in Tag).
  blocked: (index: number) => boolean
  // Cells it would rather be on when any fit (nobody's ground in Turf, so going for it means leaving
  // home).
  preferred?: (index: number) => boolean
}

// A cell for the next box: about as far from one head as from another, so no rider is handed it,
// and not much further from them than it has to be, never right next to either, never at the edge,
// with its footprint clear. Falls back to any cell that fits; null when none does.
//
// One pass marks what's in the way of a footprint and one rates the cells, in arrays of numbers: an
// object and a list of nine cells for every cell on the board held a slower phone's JS thread for a
// fifth of a second whenever a box was due (CLAUDE.md, "Android performance on the LG Stylo 6").
export function pickupCell({ grid, heads, blocked, preferred = () => true }: PickupPlacement, random: () => number): GridCell | null {
  const { cols, rows } = grid
  const m = PICKUP_EDGE_MARGIN
  const r = PICKUP_RADIUS_CELLS
  // Every cell whose footprint reaches a blocked cell.
  const taken = new Uint8Array(cols * rows)
  for (let i = 0; i < taken.length; i++) {
    if (!blocked(i)) continue
    const x = i % cols
    const y = (i - x) / cols
    for (let ty = Math.max(0, y - r); ty <= Math.min(rows - 1, y + r); ty++) taken.fill(1, ty * cols + Math.max(0, x - r), ty * cols + Math.min(cols - 1, x + r) + 1)
  }
  // Best first: fair and preferred, fair, preferred, anywhere. Each cell that fits has its pool (one
  // more than its index, 0 for a cell that doesn't) and its steps from the nearer head.
  const pools = new Uint8Array(cols * rows)
  const steps = new Int32Array(cols * rows)
  const nearest = [Infinity, Infinity, Infinity, Infinity]
  for (let y = m; y < rows - m; y++) {
    for (let x = m; x < cols - m; x++) {
      const i = y * cols + x
      if (taken[i] === 1) continue
      // The steps from the nearest two heads.
      let near = Infinity
      let next = Infinity
      let close = false
      for (let h = 0; h < heads.length; h++) {
        const dx = Math.abs(heads[h].x - x)
        const dy = Math.abs(heads[h].y - y)
        if (dx < PICKUP_MIN_DISTANCE && dy < PICKUP_MIN_DISTANCE) close = true
        const away = dx + dy
        if (away < near) {
          next = near
          near = away
        } else if (away < next) next = away
      }
      if (close) continue
      const pool = (next - near <= PICKUP_FAIR_SLACK ? 0 : 2) + (preferred(i) ? 0 : 1)
      pools[i] = pool + 1
      steps[i] = near
      if (near < nearest[pool]) nearest[pool] = near
    }
  }
  const best = nearest.findIndex((n) => n !== Infinity)
  if (best === -1) return null
  const near: number[] = []
  for (let i = 0; i < pools.length; i++) if (pools[i] === best + 1 && steps[i] <= nearest[best] + PICKUP_SPREAD) near.push(i)
  const i = near[Math.floor(random() * near.length)]
  const x = i % cols
  return { x, y: (i - x) / cols }
}

// A new box on `cell`, its powerup picked from the round's. The id is the tick and the cell, which is
// already unique (no clock or uuid, so engines stay pure).
export function newPickup<T extends string>(tick: number, cell: GridCell, powerups: readonly T[], random: () => number): Pickup<T> {
  return { id: `pu-${tick}-${cell.x}-${cell.y}`, type: powerups[Math.floor(random() * powerups.length)], cell }
}

// ─── The CPU ────────────────────────────────────────────────────────────────

// Ticks for a rider to cover `steps` cells after tick `tick`: a freeze still to run out comes first,
// a slow covers half a cell a tick while it lasts, and a boost or rush two. No way there (-1) stays -1.
export function ticksFor(steps: number, effects: Effects, tick: number): number {
  if (steps < 0) return -1
  const speed = effects.speed
  const left = ticksLeft(speed, tick)
  if (!speed || left <= 0) return steps
  if (speed.kind === 'freeze') return left + steps
  if (speed.kind === 'slow') return steps <= left / 2 ? steps * 2 : left + (steps - left / 2)
  const fast = Math.min(left, Math.ceil(steps / 2))
  return fast + Math.max(0, steps - 2 * fast)
}

// How often a CPU with its steering reversed notices and steers to make up for it, by level: hard
// always shrugs it off, normal mostly, easy never (a decision-quality knob, as Trap's Hack has
// always been).
export const REVERSE_COMPENSATION_CHANCE: Record<'easy' | 'normal' | 'hard', number> = { easy: 0, normal: 0.6, hard: 1 }

// Whether a CPU with its steering reversed makes up for it this tick. Chances of exactly 0 or 1 skip
// the roll, so they never use up a random number.
export function compensatesForReverse(difficulty: 'easy' | 'normal' | 'hard', random: () => number): boolean {
  const chance = REVERSE_COMPENSATION_CHANCE[difficulty]
  if (chance <= 0) return false
  if (chance >= 1) return true
  return random() < chance
}
