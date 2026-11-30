import { type Direction, type GridCell, type GridSize, isInBounds, isOppositeDirection, stepCell } from '@tastic/grid'
import { applyControlInversion } from '@tastic/input'

import { distanceField } from '@/shared/distanceField'
import { NO_TURNS } from '@/shared/match/turnQueue'
import { compensatesForReverse, isShielded, isSlowed, pickupFootprint, speedMultiplier, ticksFor, ticksLeft } from '@/shared/powerups'

import { TURF_EFFECT_TICKS } from './constants'
import { applyTurfActivation, applyTurfTurn, cellIndex, flightTicksLeft, isFlying } from './engine'
import { DEFAULT_TURF_RULES, type TurfPlayer, type TurfRules, type TurfSeat, type TurfState } from './types'

export type TurfCpuDifficulty = 'easy' | 'normal' | 'hard'

// The loop the CPU is riding: out from its ground `depth` cells, `width` cells to one side, then home
// by the shortest way. Kept between ticks by the caller (it's the only thing the CPU remembers) and
// replaced each time the CPU gets home.
export interface TurfCpuPlan {
  out: Direction
  depth: number
  side: Direction
  width: number
  // Whether this loop goes after the other rider's trail when it can cut it first ('hard' always does).
  aggressive: boolean
  // Set once the CPU has left its ground on this plan, so getting back to it ends the plan.
  started: boolean
}

interface CpuParams {
  // How far out and across a loop goes, a random pick in [min, max], cut short by the board's edge.
  depth: [number, number]
  width: [number, number]
  // How much slack it wants before heading home: it turns for home once the other rider could reach
  // its trail within (steps home + margin). Negative is reckless, positive careful.
  margin: number
  // Chance a loop goes after the other rider's trail.
  attack: number
  // Chance per tick of a random (but safe) turn.
  wobble: number
  // The longest trail it lets itself lay before heading home regardless.
  maxTrail: number
  // How far out of its way it rides for a pickup (0: it only picks them up in passing).
  seekRange: number
  // Whether it waits for the moment each powerup is for. Every level uses one to get out of trouble.
  timesPowerups: boolean
  // Chance per tick it uses what it's holding anyway, so it doesn't sit on it all round.
  useAnyway: number
}

const PARAMS: Record<TurfCpuDifficulty, CpuParams> = {
  easy: { depth: [2, 5], width: [2, 5], margin: -1, attack: 0, wobble: 0.08, maxTrail: 16, seekRange: 0, timesPowerups: false, useAnyway: 0.01 },
  normal: { depth: [4, 9], width: [3, 8], margin: 1, attack: 0.5, wobble: 0.02, maxTrail: 32, seekRange: 24, timesPowerups: true, useAnyway: 0.02 },
  hard: { depth: [5, 14], width: [4, 12], margin: 3, attack: 1, wobble: 0, maxTrail: 48, seekRange: 36, timesPowerups: true, useAnyway: 0.01 }
}

// It uses a powerup to get out of trouble this many ticks before it would turn for home.
const POWERUP_DANGER_SLACK = 2

const LEFT_OF: Record<Direction, Direction> = { up: 'left', left: 'down', down: 'right', right: 'up' }
const RIGHT_OF: Record<Direction, Direction> = { up: 'right', right: 'down', down: 'left', left: 'up' }
const DIRECTIONS: readonly Direction[] = ['up', 'right', 'down', 'left']

const other = (seat: TurfSeat): TurfSeat => (seat === 1 ? 2 : 1)

// Steps for a rider at `head`, heading `direction`, to reach the field's sources. Read off its next
// cells rather than its own: a rider out on a loop stands on its own trail, which the field treats as
// blocked.
function stepsFrom(field: Int32Array, grid: GridSize, head: GridCell, direction: Direction): number {
  if (field[cellIndex(head, grid)] === 0) return 0
  let best = -1
  for (const d of [direction, LEFT_OF[direction], RIGHT_OF[direction]]) {
    const next = stepCell(head, d)
    if (!isInBounds(next, grid)) continue
    const steps = field[cellIndex(next, grid)]
    if (steps >= 0 && (best < 0 || steps + 1 < best)) best = steps + 1
  }
  return best
}

function trailMask(grid: GridSize, trail: readonly GridCell[], seed?: Uint8Array): Uint8Array {
  const mask = seed ? seed.slice() : new Uint8Array(grid.cols * grid.rows)
  for (const cell of trail) mask[cellIndex(cell, grid)] = 1
  return mask
}

function groundCells(owner: Uint8Array, seat: TurfSeat): number[] {
  const cells: number[] = []
  for (let i = 0; i < owner.length; i++) if (owner[i] === seat) cells.push(i)
  return cells
}

const randomIn = ([min, max]: [number, number], random: () => number) => min + Math.floor(random() * (max - min + 1))

// Ticks for a rider to cover `steps` cells after tick `tick`, at its real speed and after any flight
// home it has yet to land from. No way there (-1) stays -1.
function ticksForRider(steps: number, p: TurfPlayer, tick: number): number {
  const wait = flightTicksLeft(p, tick)
  const ticks = ticksFor(steps, p.effects, tick + wait)
  return ticks < 0 ? -1 : wait + ticks
}

// Free cells from `from` to the board's edge going `direction`, not counting `from`.
function roomAhead(grid: GridSize, from: GridCell, direction: Direction): number {
  let room = 0
  for (let cell = stepCell(from, direction); isInBounds(cell, grid); cell = stepCell(cell, direction)) room++
  return room
}

// What the CPU reads off the board before deciding anything, in ticks rather than cells, so a rider
// under Dash, Gust or Frost, or still flying home, counts at its real speed. Each fill is made once,
// when it's first asked for, and only as far as the cells it's asked about (distanceField's `until`);
// and one about the other rider isn't made at all while they're too far off, even in a straight line,
// for the answer to change anything. Nearly every turn, then, makes one short fill, where it made up to
// six of the whole board: two thirds of a tick on a slower phone's JS thread (CLAUDE.md, "Android
// performance on the LG Stylo 6").
interface Reading {
  me: TurfPlayer
  them: TurfPlayer
  outside: boolean
  myBlocked: Uint8Array
  // Steps to its own ground, exact from the cells around its head.
  home: Int32Array
  ticksHome: number
  // Ticks until the other rider could cut its trail (no sooner than its Fence comes down); -1 when it
  // can't, or the CPU is home, or it's longer than `within` ticks.
  threat: (within: number) => number
  // Ticks until the other rider could reach a cell (no sooner than its Fence comes down); -1 when
  // they can't, or it's longer than `within` ticks. `cells` are all it's going to be asked about.
  theirReach: (cells: GridCell[]) => (cell: GridCell, within: number) => number
  // Ticks to the other rider's trail, when it's no longer than `within`; -1 when it is, or they're home.
  ticksToCut: (within: number) => number
  // A distance field to the other rider's trail, exact around the CPU's head, when it can get there
  // before that rider gets home (and before its own trail could be cut), with the other rider's Fence
  // down by then.
  cut: () => Int32Array | null
}

// The cells within `reach` steps of a cell, in a straight line, on the board.
function around(grid: GridSize, cell: GridCell, reach: number): number[] {
  const cells: number[] = []
  for (let dy = -reach; dy <= reach; dy++) {
    const span = reach - Math.abs(dy)
    for (let dx = -span; dx <= span; dx++) {
      const c = { x: cell.x + dx, y: cell.y + dy }
      if (isInBounds(c, grid)) cells.push(cellIndex(c, grid))
    }
  }
  return cells
}

const straight = (a: GridCell, b: GridCell) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

// The fewest steps from a cell to any of a trail's, as if nothing were in the way.
function straightTo(from: GridCell, trail: readonly GridCell[]): number {
  let least = Infinity
  for (const cell of trail) {
    const steps = straight(from, cell)
    if (steps < least) least = steps
  }
  return least
}

// How far the CPU's questions about its way home reach from its head: two cells this tick (Dash,
// Gust) and the one after.
const HOME_REACH = 3

function read(state: TurfState, seat: TurfSeat, rules: TurfRules): Reading {
  const { grid, owner, tick } = state
  const at = (cell: GridCell) => cellIndex(cell, grid)
  const me = state.players[seat]
  const them = state.players[other(seat)]
  const outside = me.trail.length > 0
  // With Cross Your Own Trail on, a rider's own trail is no wall to it, but the arena's walls still are.
  const myBlocked = rules.ownTrailDeadly ? trailMask(grid, me.trail, state.blocked) : state.blocked
  let theirBlockedMask: Uint8Array | null = null
  const theirBlocked = () => (theirBlockedMask ??= rules.ownTrailDeadly ? trailMask(grid, them.trail, state.blocked) : state.blocked)
  const home = distanceField(grid, groundCells(owner, seat), myBlocked, around(grid, me.head, HOME_REACH))
  const ticksHome = ticksForRider(stepsFrom(home, grid, me.head, me.direction), me, tick)
  const shieldLeft = ticksLeft(me.effects.shield, tick)

  let reach: number | null = null
  const threat = (within: number) => {
    if (!outside || ticksForRider(straightTo(them.head, me.trail), them, tick) > within) return -1
    reach ??= ticksForRider(stepsFrom(distanceField(grid, me.trail.map(at), theirBlocked(), around(grid, them.head, 1)), grid, them.head, them.direction), them, tick)
    return reach < 0 ? -1 : Math.max(reach, shieldLeft)
  }

  const theirReach = (cells: GridCell[]) => {
    let field: Int32Array | null = null
    return (cell: GridCell, within: number) => {
      if (ticksForRider(straight(them.head, cell), them, tick) > within) return -1
      field ??= distanceField(grid, [at(them.head)], theirBlocked(), cells.map(at))
      const ticks = ticksForRider(field[at(cell)], them, tick)
      return ticks < 0 ? -1 : Math.max(ticks, shieldLeft)
    }
  }

  let toTheirTrail: Int32Array | null = null
  const ticksToCut = (within: number) => {
    if (them.trail.length === 0 || ticksForRider(straightTo(me.head, them.trail), me, tick) > within) return -1
    toTheirTrail ??= distanceField(grid, them.trail.map(at), myBlocked, around(grid, me.head, 1))
    return ticksForRider(stepsFrom(toTheirTrail, grid, me.head, me.direction), me, tick)
  }

  const cut = () => {
    if (them.trail.length === 0) return null
    const theirHome = ticksForRider(stepsFrom(distanceField(grid, groundCells(owner, other(seat)), theirBlocked(), around(grid, them.head, 1)), grid, them.head, them.direction), them, tick)
    const ticks = ticksToCut(theirHome < 0 ? Infinity : theirHome)
    if (ticks <= ticksLeft(them.effects.shield, tick) || (theirHome >= 0 && ticks >= theirHome)) return null
    const threatened = threat(ticks)
    return threatened < 0 || ticks < threatened ? toTheirTrail : null
  }
  return { me, them, outside, myBlocked, home, ticksHome, threat, theirReach, ticksToCut, cut }
}

// A new loop from where the CPU is: out the way with the most room past its ground (never straight
// back), then to whichever side has more room, both cut short to stay a cell off the edge.
function makePlan(state: TurfState, seat: TurfSeat, params: CpuParams, random: () => number): TurfCpuPlan {
  const { grid, owner } = state
  const me = state.players[seat]
  let best: { out: Direction; room: number; edge: GridCell } | null = null
  for (const out of DIRECTIONS) {
    if (isOppositeDirection(out, me.direction)) continue
    // Ride across its own ground first; the loop is measured from where the ground ends.
    let edge = me.head
    while (isInBounds(stepCell(edge, out), grid) && owner[cellIndex(stepCell(edge, out), grid)] === seat) edge = stepCell(edge, out)
    // A little randomness so it doesn't always pick the same way out.
    const room = roomAhead(grid, edge, out) + random() * 3
    if (!best || room > best.room) best = { out, room, edge }
  }
  const { out, edge } = best!
  const depth = Math.max(1, Math.min(randomIn(params.depth, random), roomAhead(grid, edge, out) - 1))
  let corner = edge
  for (let i = 0; i < depth && isInBounds(stepCell(corner, out), grid); i++) corner = stepCell(corner, out)
  const leftRoom = roomAhead(grid, corner, LEFT_OF[out])
  const rightRoom = roomAhead(grid, corner, RIGHT_OF[out])
  const side = leftRoom === rightRoom ? (random() < 0.5 ? LEFT_OF[out] : RIGHT_OF[out]) : leftRoom > rightRoom ? LEFT_OF[out] : RIGHT_OF[out]
  const width = Math.max(1, Math.min(randomIn(params.width, random), Math.max(leftRoom, rightRoom) - 1))
  return { out, depth, side, width, aggressive: random() < params.attack, started: false }
}

export interface TurfCpuMove {
  direction: Direction
  plan: TurfCpuPlan | null
}

// The CPU's heading for the next tick.
//
// Out on a loop, it heads home as soon as the other rider could reach its trail before (or about as
// soon as) it gets home, or once its trail is as long as it allows. It goes for the other rider's
// trail whenever it can get there before that rider gets home, on a loop marked aggressive or while
// that rider is frozen or stuck in Mud. Normal and hard ride out for a pickup in reach when they're holding nothing.
// Every pick is filtered for safety first, over every cell it covers this tick (two under Dash or
// Gust): never off the board or into its own trail, never into a cell the other rider's head could
// take next unless that cell is its own ground (where it wins a head-on) or it's fenced, and never
// into a cell with no way back home.
export function chooseTurfCpuMove(state: TurfState, seat: TurfSeat, difficulty: TurfCpuDifficulty, plan: TurfCpuPlan | null, rules: TurfRules = DEFAULT_TURF_RULES, random: () => number = Math.random): TurfCpuMove {
  const params = PARAMS[difficulty]
  const { grid, owner } = state
  const r = read(state, seat, rules)
  const { me, them, outside } = r
  const at = (cell: GridCell) => cellIndex(cell, grid)
  const nextTick = state.tick + 1
  const theirTrail = trailMask(grid, them.trail, state.blocked)

  if (plan?.started && !outside) plan = null
  if (!plan && !outside) plan = makePlan(state, seat, params, random)
  if (plan && outside && !plan.started) plan = { ...plan, started: true }

  // Frozen or flying home, it still picks the heading it'll take once it can move.
  const mySteps = Math.max(1, Math.ceil(speedMultiplier(me.effects, nextTick)))
  const fenced = isShielded(me.effects, nextTick)
  const theirSteps = isFlying(them, nextTick) ? 0 : Math.ceil(speedMultiplier(them.effects, nextTick))
  const threatened = new Set([at(them.head)])
  for (const d of [them.direction, LEFT_OF[them.direction], RIGHT_OF[them.direction]]) {
    let cell = them.head
    for (let i = 0; i < theirSteps; i++) {
      cell = stepCell(cell, d)
      if (isInBounds(cell, grid)) threatened.add(at(cell))
    }
  }
  const safe = (d: Direction) => {
    let cell = me.head
    let reachedHome = false
    for (let i = 0; i < mySteps; i++) {
      cell = stepCell(cell, d)
      if (!isInBounds(cell, grid)) return false
      const index = at(cell)
      if (owner[index] === seat) {
        // Home: its trail is claimed here, so nothing after this cell can run into it.
        reachedHome = true
        continue
      }
      if (!reachedHome && r.myBlocked[index]) return false
      if (!fenced && threatened.has(index) && !theirTrail[index]) return false
    }
    return owner[at(cell)] === seat || r.home[at(cell)] >= 0
  }
  // Where heading `d` lands after this tick, or null when it's back on its own ground by then.
  const landsAt = (d: Direction) => {
    let cell = me.head
    for (let i = 0; i < mySteps; i++) {
      cell = stepCell(cell, d)
      if (owner[at(cell)] === seat) return null
    }
    return cell
  }
  const candidates = [me.direction, LEFT_OF[me.direction], RIGHT_OF[me.direction]]
  const safeOptions = candidates.filter(safe)
  const theirReach = r.theirReach(safeOptions.flatMap((d) => landsAt(d) ?? []))
  // Whether heading `d` leaves trail the other rider could reach before the CPU gets it home, within
  // its margin: the cell it lands on, or the trail it already has. Without this it stepped off its
  // ground right in front of an oncoming rider, who rode through that cell the tick after.
  const cuttable = (d: Direction) => {
    const cell = landsAt(d)
    if (!cell) return false
    const homeSteps = stepsFrom(r.home, grid, cell, d)
    if (homeSteps < 0) return true
    const latest = 1 + ticksForRider(homeSteps, me, nextTick) + params.margin
    return [theirReach(cell, latest), r.threat(latest)].some((ticks) => ticks >= 0 && ticks <= latest)
  }

  const threat = r.threat(r.ticksHome + params.margin)
  const danger = threat >= 0 && threat <= r.ticksHome + params.margin

  let seek: Int32Array | null = null
  if (params.seekRange > 0 && !me.held && state.pickups.length > 0 && !danger) {
    const targets = state.pickups.flatMap(({ cell }) => pickupFootprint(cell, grid)).filter((i) => !r.myBlocked[i])
    // Not even straight there is in reach.
    const nearest = Math.min(...targets.map((i) => straight(me.head, { x: i % grid.cols, y: Math.floor(i / grid.cols) })))
    if (nearest <= params.seekRange && me.trail.length + nearest <= params.maxTrail) {
      const field = distanceField(grid, targets, r.myBlocked, around(grid, me.head, 1))
      const steps = stepsFrom(field, grid, me.head, me.direction)
      if (steps > 0 && steps <= params.seekRange && me.trail.length + steps <= params.maxTrail) seek = field
    }
  }

  // What it's riding toward this tick: a distance field to walk down, or a heading from the plan.
  let field: Int32Array | null = null
  let wanted: Direction | null = null
  const cut = plan?.aggressive || isSlowed(them.effects, nextTick) ? r.cut() : null
  if (cut) field = cut
  else if (outside && (danger || me.trail.length >= params.maxTrail)) field = r.home
  else if (seek) field = seek
  else if (outside) {
    if (!plan || me.trail.length >= plan.depth + plan.width) field = r.home
    else wanted = me.trail.length < plan.depth ? plan.out : plan.side
  } else if (plan) wanted = plan.out

  // Of the safe ones, the ones that keep its trail out of the other rider's reach, when there are any.
  const calm = safeOptions.filter((d) => !cuttable(d))
  const options = calm.length > 0 ? calm : safeOptions
  let direction: Direction
  if (options.length === 0) {
    // Nothing safe: anything that stays on the board and off its own trail, else straight on.
    direction = candidates.find((d) => isInBounds(stepCell(me.head, d), grid) && !r.myBlocked[at(stepCell(me.head, d))]) ?? me.direction
  } else if (params.wobble > 0 && random() < params.wobble) {
    direction = options[Math.floor(random() * options.length)]
  } else if (field) {
    const f = field
    // Straight on wins ties, so it doesn't zigzag.
    direction = options.reduce((best, d) => {
      const score = f[at(stepCell(me.head, d))]
      const bestScore = f[at(stepCell(me.head, best))]
      return score >= 0 && (bestScore < 0 || score < bestScore) ? d : best
    })
  } else {
    const turnToward = wanted && isOppositeDirection(wanted, me.direction) ? (plan?.side ?? LEFT_OF[me.direction]) : wanted
    direction = turnToward && options.includes(turnToward) ? turnToward : options[0]
  }
  return { direction, plan }
}

// Whether the CPU uses the powerup it's holding this tick.
//
// Every level uses Fence, Sod, Frost, Mud or Dash to get out of trouble: out on a trail the other
// rider could cut before it gets home. Normal and hard also wait for each one's moment: Sod on a long
// trail (it brings the trail home), Dash on a long ride home, Frost or Mud when the other rider's
// trail is close enough to cut while they're frozen or slowed, Tangle while they're out (a wrong turn costs most then), and
// Gust when they're heading for the edge or have a long trail of their own to run into. Otherwise
// each level has a small chance a tick of using it anyway.
export function shouldTurfCpuActivate(state: TurfState, seat: TurfSeat, difficulty: TurfCpuDifficulty, rules: TurfRules = DEFAULT_TURF_RULES, random: () => number = Math.random): boolean {
  const held = state.players[seat].held
  if (!held) return false
  const params = PARAMS[difficulty]
  const r = read(state, seat, rules)
  const { me, them, outside } = r
  const inTrouble = () => {
    const latest = r.ticksHome + params.margin + POWERUP_DANGER_SLACK
    const threat = r.threat(latest)
    return threat >= 0 && threat <= latest
  }
  const canCutWithin = (ticks: number) => {
    const toCut = r.ticksToCut(ticks)
    return toCut > 0 && toCut <= ticks
  }
  const timed = params.timesPowerups
  switch (held) {
    case 'fence':
      if (inTrouble()) return true
      break
    case 'sod':
      if ((timed && outside && me.trail.length >= 8) || inTrouble()) return true
      break
    case 'dash':
      if ((timed && outside && me.trail.length >= 6 && r.ticksHome >= 6) || inTrouble()) return true
      break
    case 'frost':
      if (inTrouble() || (timed && canCutWithin(TURF_EFFECT_TICKS.frost))) return true
      break
    case 'mud':
      // Half speed for a while: about as long to cut them as Frost gives, with time to spare.
      if (inTrouble() || (timed && canCutWithin(TURF_EFFECT_TICKS.mud / 2))) return true
      break
    case 'tangle':
      if (timed && them.trail.length >= 4) return true
      break
    case 'gust':
      if (timed && them.trail.length > 0 && (roomAhead(state.grid, them.head, them.direction) <= 4 || (rules.ownTrailDeadly && them.trail.length >= 10))) return true
      break
  }
  return random() < params.useAnyway
}

// The CPU's turn before a tick: uses its powerup when it's time, then queues its heading (a no-op
// when it's going straight on). Under Tangle, a heading it doesn't make up for comes out reversed,
// like a person's swipe.
export function applyTurfCpu(state: TurfState, seat: TurfSeat, difficulty: TurfCpuDifficulty, plan: TurfCpuPlan | null, rules: TurfRules = DEFAULT_TURF_RULES, random: () => number = Math.random): { state: TurfState; plan: TurfCpuPlan | null } {
  if (state.phase !== 'playing' || !state.players[seat].alive) return { state, plan }
  let s = state
  if (s.players[seat].held && shouldTurfCpuActivate(s, seat, difficulty, rules, random)) {
    s = applyTurfActivation(s, seat)
    // Sod can end the round.
    if (s.phase !== 'playing') return { state: s, plan }
  }
  const move = chooseTurfCpuMove(s, seat, difficulty, plan, rules, random)
  const tangled = s.players[seat].effects.reverse !== null && !compensatesForReverse(difficulty, random)
  // It decides afresh every tick from its real heading, so its decision replaces a turn it queued on
  // an earlier tick (only left over while it's frozen or flying home) rather than queuing behind it.
  const me = s.players[seat]
  const fresh = me.pendingDirection === null ? s : { ...s, players: { ...s.players, [seat]: { ...me, ...NO_TURNS } } }
  return { state: applyTurfTurn(fresh, seat, applyControlInversion(move.direction, tangled)), plan: move.plan }
}
