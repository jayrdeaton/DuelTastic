import { type Direction, type GridCell, type GridSize, isInBounds, isOppositeDirection, stepCell } from '@tastic/grid'
import { applyControlInversion } from '@tastic/input'

import { distanceField } from '@/shared/distanceField'
import { nearestRider } from '@/shared/match/nearestRider'
import { NO_TURNS } from '@/shared/match/turnQueue'
import type { Player } from '@/shared/match/types'
import { compensatesForReverse, isShielded, isSlowed, pickupFootprint, speedMultiplier, ticksFor, ticksLeft } from '@/shared/powerups'

import { TURF_EFFECT_TICKS } from './constants'
import { applyTurfActivation, applyTurfTurn, cellIndex, flightTicksLeft, isFlying, seatsIn } from './engine'
import { DEFAULT_TURF_RULES, type TurfPlayer, type TurfRules, type TurfState } from './types'

export type TurfCpuDifficulty = 'easy' | 'normal' | 'hard'

// The loop a CPU is riding: out from its ground `depth` cells, `width` cells to one side, then home by the
// shortest way. Kept between ticks by the caller, one a seat (it's the only thing a CPU remembers), and
// replaced each time that CPU gets home.
export interface TurfCpuPlan {
  out: Direction
  depth: number
  side: Direction
  width: number
  // Whether this loop goes after another rider's trail when it can cut it first ('hard' always does).
  aggressive: boolean
  // Set once the CPU has left its ground on this plan, so getting back to it ends the plan.
  started: boolean
}

// Each CPU's, none for a seat that hasn't had a turn yet.
export type TurfCpuPlans = Partial<Record<Player, TurfCpuPlan | null>>

interface CpuParams {
  // How far out and across a loop goes, a random pick in [min, max], cut short by the board's edge.
  depth: [number, number]
  width: [number, number]
  // How much slack it wants before heading home: it turns for home once another rider could reach its trail
  // within (steps home + margin). Negative is reckless, positive careful.
  margin: number
  // Chance a loop goes after another rider's trail.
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

// Each seat's ground on a board, cell by cell, indexed by seat. A board is never written to once it's in a
// state, and one nobody has claimed any of since is the same array from tick to tick (tickTurf), so it's read
// once a claim rather than once a turn for every rider asked about.
const groundCells = new WeakMap<Uint8Array, number[][]>()

function groundOf(owner: Uint8Array, seat: Player): number[] {
  let cells = groundCells.get(owner)
  if (!cells) {
    cells = [[], [], [], [], []]
    for (let i = 0; i < owner.length; i++) if (owner[i] !== 0) cells[owner[i]].push(i)
    groundCells.set(owner, cells)
  }
  return cells[seat]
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

// How near in ticks rather than cells something is, so a rider under Dash, Gust or Frost, or still flying
// home, counts at its real speed.
type Ticks = (within: number) => number

// What a CPU reads about one of the other riders still in. Each fill is made once, when it's first asked for,
// and only as far as the cells it's asked about (distanceField's `until`), and none is made while that rider
// is too far off, even in a straight line, for the answer to change anything: -1, as for what can't be done.
interface Rival {
  seat: Player
  rider: TurfPlayer
  // Ticks until they could cut the CPU's trail (no sooner than its Fence comes down); -1 when they can't, or
  // the CPU is home, or it's longer than `within` ticks.
  threat: Ticks
  // Ticks until they could reach a cell (no sooner than the CPU's Fence comes down); -1 when they can't, or
  // it's longer than `within` ticks. `cells` are all it's going to be asked about.
  reach: (cells: GridCell[]) => (cell: GridCell) => Ticks
  // Ticks to their trail, when it's no longer than `within`; -1 when it is, or they're home.
  ticksToCut: Ticks
  // The CPU's way to their trail, when it can get there within that many ticks and before they get home, with
  // their Fence down by then.
  cut: (within: number) => Cut | null
}

// A distance field to another rider's trail, exact around the CPU's head, and the ticks it takes to get there.
interface Cut {
  field: Int32Array
  ticks: number
}

// What a CPU reads off the board before deciding anything. Nearly every turn makes one short fill. Reading
// everything up front takes up to six of the whole board for each other rider, two thirds of a tick on a slower
// phone's JS thread with only one of them (CLAUDE.md, "Android performance on the LG Stylo 6").
interface Reading {
  me: TurfPlayer
  // Every other rider still in, in seat order.
  rivals: Rival[]
  outside: boolean
  myBlocked: Uint8Array
  // Steps to its own ground, exact from the cells around its head.
  home: Int32Array
  ticksHome: number
  // The soonest any of them could cut its trail (Rival's threat).
  threat: Ticks
  // The soonest any of them could reach a cell (Rival's reach).
  theirReach: (cells: GridCell[]) => (cell: GridCell, within: number) => number
  // A distance field to the nearest trail it can cut of these riders', when none of them could cut its own
  // first.
  cut: (rivals: readonly Rival[]) => Int32Array | null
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

// What every CPU's turn in one tick reads alike, made once however many ask: each rider's board as it meets
// it (the walls, and its own trail unless Cross Your Own Trail is on: a rider's own trail is no wall to it
// then, but the arena's walls still are), and its steps home, exact from the cells around its head. Read again
// when its trail or the ground it was read off has changed, as another CPU's Sod can before the tick.
interface TurfCpuReads {
  blocked: (state: TurfState, seat: Player) => Uint8Array
  home: (state: TurfState, seat: Player) => Int32Array
}

function readsFor(rules: TurfRules): TurfCpuReads {
  const kept: Partial<Record<Player, { owner: Uint8Array; trail: readonly GridCell[]; blocked: Uint8Array; home: Int32Array | null }>> = {}
  const of = ({ grid, owner, blocked, players }: TurfState, seat: Player) => {
    const { trail } = players[seat]!
    const last = kept[seat]
    if (last && last.owner === owner && last.trail === trail) return last
    return (kept[seat] = { owner, trail, blocked: rules.ownTrailDeadly ? trailMask(grid, trail, blocked) : blocked, home: null })
  }
  return {
    blocked: (state, seat) => of(state, seat).blocked,
    home: (state, seat) => {
      const its = of(state, seat)
      return (its.home ??= distanceField(state.grid, groundOf(state.owner, seat), its.blocked, around(state.grid, state.players[seat]!.head, HOME_REACH)))
    }
  }
}

// The soonest of some riders' ticks, each asked only for one sooner than the last's; -1 when none is.
function soonest(asks: readonly Ticks[], within: number): number {
  let best = -1
  for (const ask of asks) {
    const ticks = ask(best < 0 ? within : Math.min(within, best))
    if (ticks >= 0 && (best < 0 || ticks < best)) best = ticks
  }
  return best
}

function readRival(state: TurfState, me: TurfPlayer, myBlocked: Uint8Array, seat: Player, reads: TurfCpuReads): Rival {
  const { grid, tick } = state
  const at = (cell: GridCell) => cellIndex(cell, grid)
  const rider = state.players[seat]!
  const shieldLeft = ticksLeft(me.effects.shield, tick)

  let theirs: number | null = null
  const threat = (within: number) => {
    if (me.trail.length === 0 || ticksForRider(straightTo(rider.head, me.trail), rider, tick) > within) return -1
    theirs ??= ticksForRider(stepsFrom(distanceField(grid, me.trail.map(at), reads.blocked(state, seat), around(grid, rider.head, 1)), grid, rider.head, rider.direction), rider, tick)
    return theirs < 0 ? -1 : Math.max(theirs, shieldLeft)
  }

  const reach = (cells: GridCell[]) => {
    let field: Int32Array | null = null
    return (cell: GridCell) => (within: number) => {
      if (ticksForRider(straight(rider.head, cell), rider, tick) > within) return -1
      field ??= distanceField(grid, [at(rider.head)], reads.blocked(state, seat), cells.map(at))
      const ticks = ticksForRider(field[at(cell)], rider, tick)
      return ticks < 0 ? -1 : Math.max(ticks, shieldLeft)
    }
  }

  let toTheirTrail: Int32Array | null = null
  const ticksToCut = (within: number) => {
    if (rider.trail.length === 0 || ticksForRider(straightTo(me.head, rider.trail), me, tick) > within) return -1
    toTheirTrail ??= distanceField(grid, rider.trail.map(at), myBlocked, around(grid, me.head, 1))
    return ticksForRider(stepsFrom(toTheirTrail, grid, me.head, me.direction), me, tick)
  }

  const cut = (within: number) => {
    if (rider.trail.length === 0 || ticksForRider(straightTo(me.head, rider.trail), me, tick) > within) return null
    const theirHome = ticksForRider(stepsFrom(reads.home(state, seat), grid, rider.head, rider.direction), rider, tick)
    const before = theirHome < 0 ? Infinity : theirHome
    const ticks = ticksToCut(Math.min(within, before))
    if (!toTheirTrail || ticks <= ticksLeft(rider.effects.shield, tick) || ticks >= before || ticks > within) return null
    return { field: toTheirTrail, ticks }
  }
  return { seat, rider, threat, reach, ticksToCut, cut }
}

function read(state: TurfState, seat: Player, reads: TurfCpuReads): Reading {
  const { grid, tick } = state
  const me = state.players[seat]!
  const myBlocked = reads.blocked(state, seat)
  const home = reads.home(state, seat)
  const ticksHome = ticksForRider(stepsFrom(home, grid, me.head, me.direction), me, tick)
  const rivals = seatsIn(state)
    .filter((them) => them !== seat)
    .map((them) => readRival(state, me, myBlocked, them, reads))

  const threats = rivals.map((rival) => rival.threat)
  const threat = (within: number) => soonest(threats, within)
  const theirReach = (cells: GridCell[]) => {
    const reaches = rivals.map((rival) => rival.reach(cells))
    return (cell: GridCell, within: number) =>
      soonest(
        reaches.map((reach) => reach(cell)),
        within
      )
  }
  const cut = (of: readonly Rival[]) => {
    let nearest: Cut | null = null
    for (const rival of of) nearest = rival.cut(nearest ? nearest.ticks - 1 : Infinity) ?? nearest
    if (!nearest) return null
    const threatened = threat(nearest.ticks)
    return threatened < 0 || nearest.ticks < threatened ? nearest.field : null
  }
  return { me, rivals, outside: me.trail.length > 0, myBlocked, home, ticksHome, threat, theirReach, cut }
}

// A new loop from where the CPU is: out the way with the most room past its ground (never straight
// back), then to whichever side has more room, both cut short to stay a cell off the edge.
function makePlan(state: TurfState, seat: Player, params: CpuParams, random: () => number): TurfCpuPlan {
  const { grid, owner } = state
  const me = state.players[seat]!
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
// Out on a loop, it heads home as soon as any other rider could reach its trail before (or about as soon as)
// it gets home, or once its trail is as long as it allows. It goes for the nearest trail it can get to before
// that rider gets home, on a loop marked aggressive, or of a rider that's frozen or stuck in Mud. Normal and
// hard ride out for a pickup in reach when they're holding nothing.
// Every pick is filtered for safety first, over every cell it covers this tick (two under Dash or
// Gust): never off the board or into its own trail, never into a cell another rider's head could
// take next unless that cell is its own ground (where it wins a head-on) or it's fenced, and never
// into a cell with no way back home.
export function chooseTurfCpuMove(state: TurfState, seat: Player, difficulty: TurfCpuDifficulty, plan: TurfCpuPlan | null, rules: TurfRules = DEFAULT_TURF_RULES, random: () => number = Math.random, reads: TurfCpuReads = readsFor(rules)): TurfCpuMove {
  const params = PARAMS[difficulty]
  const { grid, owner } = state
  const r = read(state, seat, reads)
  const { me, outside } = r
  const at = (cell: GridCell) => cellIndex(cell, grid)
  const nextTick = state.tick + 1

  if (plan?.started && !outside) plan = null
  if (!plan && !outside) plan = makePlan(state, seat, params, random)
  if (plan && outside && !plan.started) plan = { ...plan, started: true }

  // Frozen or flying home, it still picks the heading it'll take once it can move.
  const mySteps = Math.max(1, Math.ceil(speedMultiplier(me.effects, nextTick)))
  const fenced = isShielded(me.effects, nextTick)
  // The cells another rider's head could be in next, but for the ones on that rider's own trail: riding into
  // it cuts them. Another's trail doesn't stop them meeting it there.
  const threatened = new Set<number>()
  for (const { rider } of r.rivals) {
    const theirSteps = isFlying(rider, nextTick) ? 0 : Math.ceil(speedMultiplier(rider.effects, nextTick))
    const cells = [rider.head]
    for (const d of [rider.direction, LEFT_OF[rider.direction], RIGHT_OF[rider.direction]]) {
      let cell = rider.head
      for (let i = 0; i < theirSteps; i++) {
        cell = stepCell(cell, d)
        if (isInBounds(cell, grid)) cells.push(cell)
      }
    }
    for (const cell of cells) if (!rider.trail.some((c) => c.x === cell.x && c.y === cell.y)) threatened.add(at(cell))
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
      if (!fenced && threatened.has(index)) return false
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
  // Whether heading `d` leaves trail another rider could reach before the CPU gets it home, within its margin:
  // the cell it lands on, or the trail it already has. Without this it stepped off its ground right in front
  // of an oncoming rider, who rode through that cell the tick after.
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
  const cut = r.cut(plan?.aggressive ? r.rivals : r.rivals.filter(({ rider }) => isSlowed(rider.effects, nextTick)))
  if (cut) field = cut
  else if (outside && (danger || me.trail.length >= params.maxTrail)) field = r.home
  else if (seek) field = seek
  else if (outside) {
    if (!plan || me.trail.length >= plan.depth + plan.width) field = r.home
    else wanted = me.trail.length < plan.depth ? plan.out : plan.side
  } else if (plan) wanted = plan.out

  // Of the safe ones, the ones that keep its trail out of every other rider's reach, when there are any.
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
// Every level uses Fence, Sod, Frost, Mud or Dash to get out of trouble: out on a trail another rider could cut
// before it gets home. Normal and hard also wait for each one's moment: Sod on a long trail (it brings the
// trail home), Dash on a long ride home, Frost or Mud when the other rider's trail is close enough to cut while
// they're frozen or slowed, Tangle while they're out (a wrong turn costs most then), and Gust when they're
// heading for the edge or have a long trail of their own to run into. Otherwise each level has a small chance a
// tick of using it anyway.
//
// The other rider is whoever an aimed one would hit (nearestRider), so Frost and Mud only get it out of trouble
// with that one.
export function shouldTurfCpuActivate(state: TurfState, seat: Player, difficulty: TurfCpuDifficulty, rules: TurfRules = DEFAULT_TURF_RULES, random: () => number = Math.random, reads: TurfCpuReads = readsFor(rules)): boolean {
  const held = state.players[seat]!.held
  if (!held) return false
  const params = PARAMS[difficulty]
  const r = read(state, seat, reads)
  const { me, outside } = r
  const aimedAt = nearestRider(seat, seatsIn(state), (them) => state.players[them]!.head)
  // There's always one while the round is on.
  const target = r.rivals.find((rival) => rival.seat === aimedAt)!
  const inTrouble = (threat: Ticks) => {
    const latest = r.ticksHome + params.margin + POWERUP_DANGER_SLACK
    const ticks = threat(latest)
    return ticks >= 0 && ticks <= latest
  }
  const canCutWithin = (ticks: number) => {
    const toCut = target.ticksToCut(ticks)
    return toCut > 0 && toCut <= ticks
  }
  const timed = params.timesPowerups
  switch (held) {
    case 'fence':
      if (inTrouble(r.threat)) return true
      break
    case 'sod':
      if ((timed && outside && me.trail.length >= 8) || inTrouble(r.threat)) return true
      break
    case 'dash':
      if ((timed && outside && me.trail.length >= 6 && r.ticksHome >= 6) || inTrouble(r.threat)) return true
      break
    case 'frost':
      if (inTrouble(target.threat) || (timed && canCutWithin(TURF_EFFECT_TICKS.frost))) return true
      break
    case 'mud':
      // Half speed for a while: about as long to cut them as Frost gives, with time to spare.
      if (inTrouble(target.threat) || (timed && canCutWithin(TURF_EFFECT_TICKS.mud / 2))) return true
      break
    case 'tangle':
      if (timed && target.rider.trail.length >= 4) return true
      break
    case 'gust': {
      const { head, direction, trail } = target.rider
      if (timed && trail.length > 0 && (roomAhead(state.grid, head, direction) <= 4 || (rules.ownTrailDeadly && trail.length >= 10))) return true
      break
    }
  }
  return random() < params.useAnyway
}

// Uses the CPU's powerup when it's time.
function spendPowerup(state: TurfState, seat: Player, difficulty: TurfCpuDifficulty, rules: TurfRules, random: () => number, reads: TurfCpuReads): TurfState {
  if (state.phase !== 'playing' || !state.players[seat]!.alive) return state
  return state.players[seat]!.held && shouldTurfCpuActivate(state, seat, difficulty, rules, random, reads) ? applyTurfActivation(state, seat) : state
}

// Queues the CPU's heading (a no-op when it's going straight on). Under Tangle, a heading it doesn't make up
// for comes out reversed, like a person's swipe.
function steer(state: TurfState, seat: Player, difficulty: TurfCpuDifficulty, plan: TurfCpuPlan | null, rules: TurfRules, random: () => number, reads: TurfCpuReads): { state: TurfState; plan: TurfCpuPlan | null } {
  // Sod can put a rider out, or end the round.
  if (state.phase !== 'playing' || !state.players[seat]!.alive) return { state, plan }
  const move = chooseTurfCpuMove(state, seat, difficulty, plan, rules, random, reads)
  const me = state.players[seat]!
  const tangled = me.effects.reverse !== null && !compensatesForReverse(difficulty, random)
  // It decides afresh every tick from its real heading, so its decision replaces a turn it queued on
  // an earlier tick (only left over while it's frozen or flying home) rather than queuing behind it.
  const fresh = me.pendingDirection === null ? state : { ...state, players: { ...state.players, [seat]: { ...me, ...NO_TURNS } } }
  return { state: applyTurfTurn(fresh, seat, applyControlInversion(move.direction, tangled)), plan: move.plan }
}

// One CPU's turn before a tick: its powerup, then its heading.
export function applyTurfCpu(state: TurfState, seat: Player, difficulty: TurfCpuDifficulty, plan: TurfCpuPlan | null, rules: TurfRules = DEFAULT_TURF_RULES, random: () => number = Math.random): { state: TurfState; plan: TurfCpuPlan | null } {
  const reads = readsFor(rules)
  return steer(spendPowerup(state, seat, difficulty, rules, random, reads), seat, difficulty, plan, rules, random, reads)
}

// Every CPU's turn before a tick, in seat order, each with its own plan: all their powerups first, so one that
// lands on another CPU is in its sums when it picks its heading, whichever seat it has. None sees where another
// is about to turn: they read the headings the last tick left.
export function playTurfCpus(state: TurfState, cpuSeats: readonly Player[], difficulty: TurfCpuDifficulty, plans: TurfCpuPlans, rules: TurfRules = DEFAULT_TURF_RULES, random: () => number = Math.random): { state: TurfState; plans: TurfCpuPlans } {
  const reads = readsFor(rules)
  let s = state
  for (const seat of cpuSeats) s = spendPowerup(s, seat, difficulty, rules, random, reads)
  const next = { ...plans }
  for (const seat of cpuSeats) {
    const decided = steer(s, seat, difficulty, next[seat] ?? null, rules, random, reads)
    s = decided.state
    next[seat] = decided.plan
  }
  return { state: s, plans: next }
}
