import { ALL_DIRECTIONS, type Direction, type GridCell, isInBounds, isOppositeDirection, stepCell } from '@tastic/grid'
import { applyControlInversion } from '@tastic/input'

import { distanceField, distanceOrder, distanceWays } from '@/shared/distanceField'
import { nearestRider } from '@/shared/match/nearestRider'
import { NO_TURNS } from '@/shared/match/turnQueue'
import type { Player } from '@/shared/match/types'
import { compensatesForReverse, isFrozen, isShielded, pickupFootprint, speedMultiplier, ticksFor, ticksLeft } from '@/shared/powerups'

import { TAG_IT_SPEED } from './constants'
import { applyTagActivation, applyTagTurn, cellIndex, isDazed, isOpen, nextCell, ridersIn } from './engine'
import type { TagState } from './types'

export type TagCpuDifficulty = 'easy' | 'normal' | 'hard'

// The fill a tick's CPUs share: from It's head, which is the same for every one of them running, since
// nobody moves while they decide.
interface TagCpuFills {
  fromIt?: ReturnType<typeof distanceOrder>
}

// Distances below are in units (TAG_UNIT_PX, Tag's old cell, TagMeasures.unit cells each) and chances
// per unit of riding, so the CPU plays the same at every grid size.
interface CpuParams {
  // Chance per unit ridden of a random (open) heading instead of its pick.
  wobble: number
  // As It, how many units ahead of the rider it chases it aims, along that rider's heading: hard cuts
  // them off, easy chases where they are.
  lead: number
  // Running, whether it heads for the cell It would take longest to reach, of those it can reach
  // first (so it doesn't run itself into a corner), rather than just away.
  readsBoard: boolean
  // How far out of its way it rides for a box when it's holding nothing (0: only in passing).
  seekRange: number
  // Whether it waits for each powerup's moment. Every level uses one to get away when It is about to
  // tag it.
  timesPowerups: boolean
  // Chance per unit ridden it uses what it's holding anyway, so it doesn't sit on it all round.
  useAnyway: number
}

const PARAMS: Record<TagCpuDifficulty, CpuParams> = {
  easy: { wobble: 0.12, lead: 0, readsBoard: false, seekRange: 0, timesPowerups: false, useAnyway: 0.01 },
  normal: { wobble: 0.04, lead: 2, readsBoard: true, seekRange: 10, timesPowerups: true, useAnyway: 0.02 },
  hard: { wobble: 0, lead: 4, readsBoard: true, seekRange: 16, timesPowerups: true, useAnyway: 0.01 }
}

// Within this many units of a runner, It is about to tag it.
const ABOUT_TO_TAG = 3

// Further apart than this many units, no powerup's moment has come (shouldTagCpuActivate).
const FURTHEST_USE = 16

// How much one tick more before It can reach the best cell a running CPU can get to first is worth,
// against one step further from It right now.
const ESCAPE_WEIGHT = 4

// Of the headings in `options`, the one with the best score (each scored once: a running CPU's score
// fills the board); straight on wins a tie, then any turn over turning straight back, so it doesn't
// jitter.
function best(options: Direction[], current: Direction, score: (d: Direction) => number): Direction {
  const ranked = options.map((d) => ({ d, rank: score(d) + (d === current ? 0.5 : isOppositeDirection(d, current) ? 0 : 0.25) }))
  return ranked.reduce((a, b) => (b.rank > a.rank ? b : a)).d
}

// How many ticks the CPU rides between decisions: about a unit of riding (TagMeasures.unit cells, a
// cell of Tag's old board), the cadence it always had, rather than every cell, so it costs no more
// on the shared cells than it did on its own (a running CPU's decision fills the board several
// times, and the shared cells give it several times the cells and the ticks).
const decisionEvery = (state: TagState) => Math.max(1, Math.round(state.measures.unit))

// The cells a rider may cover in the next `ticks` ticks: one a tick, more as It or under Dash,
// counting the stride it's partway through.
function cellsIn(state: TagState, seat: Player, ticks: number): number {
  const me = state.players[seat]!
  return Math.max(1, Math.floor((me.stride + ticks * Math.round((state.it === seat ? TAG_IT_SPEED : 1) * 100) * speedMultiplier(me.effects, state.tick + 1)) / 100))
}

// Whether `cells` cells heading `direction` from the rider's head are all open, and for It in a party
// none of them a gate: its fills don't know about gates, so chasing a rider past one it would ride into
// it and come out across the board, over and over.
function clearFor(state: TagState, seat: Player, direction: Direction, cells: number): boolean {
  const aroundGates = state.it === seat && state.seats.length > 2
  let cell = state.players[seat]!.head
  for (let i = 0; i < cells; i++) {
    const next = nextCell(state, cell, direction)
    if (!isOpen(state, next)) return false
    if (aroundGates && (Math.abs(next.x - cell.x) > 1 || Math.abs(next.y - cell.y) > 1)) return false
    cell = next
  }
  return true
}

// Who a CPU that's It chases: the runner it can reach soonest, round the pillars, of those who aren't
// Safe (of everyone, when they all are). With two riders that's the other one.
export function quarryOf(state: TagState, seat: Player): Player {
  const runners = ridersIn(state).filter((rider) => rider !== seat)
  if (runners.length === 1) return runners[0]
  const { grid, blocked } = state
  const headOf = (rider: Player) => state.players[rider]!.head
  const inTheOpen = runners.filter((rider) => !isShielded(state.players[rider]!.effects, state.tick + 1))
  const chased = inTheOpen.length > 0 ? inTheOpen : runners
  // One fill from all of them at once, as far as here: following it a step nearer at a time leads to
  // the nearest.
  let i = cellIndex(headOf(seat), grid)
  const steps = distanceField(
    grid,
    chased.map((rider) => cellIndex(headOf(rider), grid)),
    blocked,
    [i]
  )
  for (let left = steps[i] - 1; left >= 0; left--) {
    const x = i % grid.cols
    if (x > 0 && steps[i - 1] === left) i -= 1
    else if (x < grid.cols - 1 && steps[i + 1] === left) i += 1
    else i += i >= grid.cols && steps[i - grid.cols] === left ? -grid.cols : grid.cols
  }
  // No way to any of them: whoever's nearest straight across.
  return chased.find((rider) => cellIndex(headOf(rider), grid) === i) ?? nearestRider(seat, chased, headOf)!
}

// The CPU's heading for the next tick.
//
// As It, it rides the shortest way round the pillars to the rider it chases (quarryOf), or to where
// they're headed on normal and hard. Running, it keeps away from It, and on normal and hard heads for
// the cell It would take longest to reach of those it can get to first (counting It's speed, effects
// and any freeze it has left, its own speed, and any time it's Safe), so it circles a pillar or doubles
// back rather than running into a corner; nobody else is any threat to it. Holding nothing, normal and
// hard ride for a box in reach: as It when it's much nearer than the rider it chases, running when
// they'd get there well before It. Every level keeps off the edge and the pillars, since a bump dazes
// it: it only heads where every cell it may cover before it next decides is open.
export function chooseTagCpuMove(state: TagState, seat: Player, difficulty: TagCpuDifficulty, random: () => number = Math.random, fills: TagCpuFills = {}): Direction {
  const params = PARAMS[difficulty]
  const { grid, blocked, tick } = state
  const { unit } = state.measures
  const me = state.players[seat]!
  const at = (cell: GridCell) => cellIndex(cell, grid)
  const open = ALL_DIRECTIONS.filter((d) => isOpen(state, nextCell(state, me.head, d)))
  if (open.length === 0) return me.direction
  // The cells it may cover before it next decides, so none of them can be a bump.
  const ahead = cellsIn(state, seat, decisionEvery(state))
  const cleared = open.filter((d) => clearFor(state, seat, d, ahead))
  const options = cleared.length > 0 ? cleared : open
  if (params.wobble > 0 && random() < params.wobble / unit) return options[Math.floor(random() * options.length)]
  const walk = (field: Int32Array, toward: boolean) => best(options, me.direction, (d) => (toward ? -1 : 1) * field[at(stepCell(me.head, d))])
  // Its own cell and the ones next to it: what most of its questions are about, so a fill for one of
  // them stops there.
  const here = [me.head, ...ALL_DIRECTIONS.map((d) => stepCell(me.head, d)).filter((cell) => isInBounds(cell, grid))].map(at)

  let toBox: Int32Array | null = null
  if (params.seekRange > 0 && !me.held && state.pickups.length > 0) {
    const box = state.pickups.flatMap((p) => pickupFootprint(p.cell, grid)).filter((i) => !blocked[i])
    // Not even straight there is in reach.
    const straight = Math.min(...box.map((i) => Math.abs((i % grid.cols) - me.head.x) + Math.abs(Math.floor(i / grid.cols) - me.head.y)))
    if (straight <= params.seekRange * unit) {
      const field = distanceField(grid, box, blocked, here)
      const steps = field[at(me.head)]
      if (steps > 0 && steps <= params.seekRange * unit) toBox = field
    }
  }

  if (state.it === seat) {
    const them = state.players[quarryOf(state, seat)]!
    let target = them.head
    for (let i = 0; i < Math.round(params.lead * unit) && isOpen(state, stepCell(target, them.direction)); i++) target = stepCell(target, them.direction)
    const toTarget = distanceField(grid, [at(target)], blocked, here)
    if (toBox && toBox[at(me.head)] * 2 < toTarget[at(me.head)]) return walk(toBox, true)
    return walk(toTarget, true)
  }

  const it = state.players[state.it]!
  if (!params.readsBoard) return walk(distanceField(grid, [at(it.head)], blocked, here), false)
  fills.fromIt ??= distanceOrder(grid, at(it.head), blocked)
  const { field: fromIt, reached, cellAt } = fills.fromIt
  // When It could be within reach of a cell this far from it (so touching whoever's there), in ticks:
  // never while this rider is Safe, and not before It's freeze or daze is over.
  const frozenFor = Math.max(0, state.frozenThrough - tick, it.dazedThrough - tick)
  const safeFor = ticksLeft(me.effects.shield, tick)
  const itReach = Math.floor(state.measures.reach)
  const itArrives = (steps: number) => Math.max(safeFor, frozenFor + ticksFor(Math.max(0, steps - itReach) / TAG_IT_SPEED, it.effects, tick))
  // When this rider could get somewhere, after its own daze.
  const dazedFor = Math.max(0, me.dazedThrough - tick)
  const myTicks = (steps: number) => dazedFor + ticksFor(steps, me.effects, tick)
  if (toBox && myTicks(toBox[at(me.head)]) + 2 * unit < itArrives(fromIt[at(state.pickups[0].cell)])) return walk(toBox, true)

  // For each heading, the latest It could arrive at any cell this rider can get to first that way: the
  // furthest from It of those, so looking from the furthest in, the first one found. It's all on one
  // more fill: how far each cell is from here, and which ways out are the short ones (distanceWays).
  // The times go by the steps there, so each is worked out once for each number of steps.
  const { steps: fromHere, ways } = distanceWays(grid, at(me.head), blocked)
  const arrivals: number[] = []
  const gets: number[] = []
  const escape: Record<Direction, number> = { up: 0, down: 0, left: 0, right: 0 }
  let looking = options.map((d) => ({ d, bit: 1 << ALL_DIRECTIONS.indexOf(d) }))
  for (let k = reached - 1; k >= 0 && looking.length > 0; k--) {
    const i = cellAt(k)
    const steps = fromHere[i]
    if (steps < 0) continue
    const arrival = (arrivals[fromIt[i]] ??= itArrives(fromIt[i]))
    // Too far whichever way it goes.
    if (steps > 0 && (gets[steps - 1] ??= myTicks(steps - 1) + unit) >= arrival) continue
    const found = looking.filter(({ bit }) => {
      const there = ways[i] & bit ? steps - 1 : steps + 1
      return (gets[there] ??= myTicks(there) + unit) < arrival
    })
    if (found.length === 0) continue
    for (const { d } of found) escape[d] = arrival
    looking = looking.filter((way) => !found.includes(way))
  }
  return best(options, me.direction, (d) => ESCAPE_WEIGHT * escape[d] + fromIt[at(stepCell(me.head, d))])
}

// Whether the CPU uses the powerup it's holding this tick.
//
// Every level uses Safe, Freeze, Mud or Dash to get away when It is about to tag it. Normal and hard
// also wait for each one's moment as It: Freeze when the rider it chases is near enough to catch while
// they're frozen, Mud from a little further, Dash to close a gap, and Tangle when they're near (or It
// is, running). Its Freeze, Mud and Tangle hit the nearest runner (applyTagActivation), so it keeps them
// while that's someone else: one who's Safe, or a nearer one with pillars in the way.
// Otherwise each level has a small chance a tick of using it anyway, except Safe as It, which would
// do nothing.
export function shouldTagCpuActivate(state: TagState, seat: Player, difficulty: TagCpuDifficulty, random: () => number = Math.random): boolean {
  const me = state.players[seat]!
  const { held } = me
  if (!held) return false
  const params = PARAMS[difficulty]
  const { grid, blocked } = state
  const nextTick = state.tick + 1
  const isIt = state.it === seat
  // Who it's about: It for a runner, and for It the rider it chases.
  const other = isIt ? quarryOf(state, seat) : state.it
  const them = state.players[other]!
  const lands = !isIt || nearestRider(seat, ridersIn(state), (rider) => state.players[rider]!.head) === other
  // How far apart they are, in units: as far as makes no difference below when they're that far even in
  // a straight line.
  const straight = (Math.abs(me.head.x - them.head.x) + Math.abs(me.head.y - them.head.y)) / state.measures.unit
  const apart = straight > FURTHEST_USE ? straight : distanceField(grid, [cellIndex(them.head, grid)], blocked, [cellIndex(me.head, grid)])[cellIndex(me.head, grid)] / state.measures.unit
  const itCanTag = nextTick > state.frozenThrough && !isFrozen((isIt ? me : them).effects, nextTick) && !isDazed(isIt ? me : them, nextTick)
  const trouble = !isIt && itCanTag && apart <= ABOUT_TO_TAG && !isShielded(me.effects, nextTick)
  // As It, nothing's worth using until its own freeze after a tag (or a daze) is over.
  const chasing = params.timesPowerups && isIt && nextTick > state.frozenThrough && !isDazed(me, nextTick)
  switch (held) {
    case 'safe':
      if (trouble) return true
      if (isIt) return false
      break
    case 'freeze':
      if (trouble || (chasing && lands && apart <= 12)) return true
      break
    case 'mud':
      if (trouble || (chasing && lands && apart <= 16)) return true
      break
    case 'dash':
      if (trouble || (chasing && apart <= 10)) return true
      break
    case 'tangle':
      if (params.timesPowerups && lands && apart <= (isIt ? 8 : 5) && nextTick > state.frozenThrough) return true
      break
  }
  return random() < params.useAnyway / state.measures.unit
}

// A CPU's turn before a tick: uses its powerup when it's time, then queues its heading (a no-op when
// it's going straight on). Under Tangle, a heading it doesn't make up for comes out reversed, like a
// person's swipe. It decides every decisionEvery ticks, the first of them its `order`, and between
// them only when the way it's going is about to run it into the edge or a pillar (or, as clearFor says,
// a gate).
export function applyTagCpu(state: TagState, seat: Player, difficulty: TagCpuDifficulty, random: () => number = Math.random, order = 0, fills: TagCpuFills = {}): TagState {
  if (state.phase !== 'playing' || state.out[seat] !== undefined) return state
  const me = state.players[seat]!
  const heading = me.pendingDirection && isOpen(state, nextCell(state, me.head, me.pendingDirection)) ? me.pendingDirection : me.direction
  const every = decisionEvery(state)
  if (state.tick % every !== order % every && clearFor(state, seat, heading, cellsIn(state, seat, 1))) return state
  let s = state
  if (me.held && shouldTagCpuActivate(s, seat, difficulty, random)) s = applyTagActivation(s, seat)
  const direction = chooseTagCpuMove(s, seat, difficulty, random, fills)
  const now = s.players[seat]!
  const tangled = now.effects.reverse !== null && !compensatesForReverse(difficulty, random)
  // Its decision replaces whatever it queued before rather than waiting behind it.
  const fresh = now.pendingDirection === null ? s : { ...s, players: { ...s.players, [seat]: { ...now, ...NO_TURNS } } }
  return applyTagTurn(fresh, seat, applyControlInversion(direction, tangled))
}

// Every CPU's turn before a tick, in seat order. Each decides on its own ticks (applyTagCpu's `order`),
// so several don't all think on the same one.
export function playTagCpus(state: TagState, cpuSeats: readonly Player[], difficulty: TagCpuDifficulty, random: () => number = Math.random): TagState {
  const fills: TagCpuFills = {}
  return cpuSeats.filter((seat) => state.out[seat] === undefined).reduce((s, seat, order) => applyTagCpu(s, seat, difficulty, random, order, fills), state)
}
