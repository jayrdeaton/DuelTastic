import { cellKey, type Direction, type GridCell, type GridSize, isInBounds, stepCell } from '@tastic/grid'

// Shared with Trap: each rider starts at the middle of their own half, facing the other (in a party, of their
// own quarter, heading round in a pinwheel).
import { buildArenaObstacles, buildArenaPortals } from '@/shared/match/arenas'
import { startingStateFor } from '@/shared/match/grid'
import { nearestRider } from '@/shared/match/nearestRider'
import { finishRound, outPlace, rankBy } from '@/shared/match/places'
import { NO_TURNS, queueTurn, takeTurn } from '@/shared/match/turnQueue'
import { type Places, type Player, type PlayerMap, TWO_SEATS } from '@/shared/match/types'
import { activateEffect, cellsOnTick, expireEffects, isShielded, newPickup, NO_EFFECTS, pickupCell, takePickup } from '@/shared/powerups'

import { claimedCells } from './capture'
import { TURF_EFFECT_TICKS, TURF_FLIGHT_TICKS, TURF_POWERUP_EFFECTS, TURF_SOD_RADIUS } from './constants'
import { DEFAULT_TURF_RULES, type TurfEndReason, type TurfEvents, type TurfLayout, type TurfOutcome, type TurfPlayer, type TurfRules, type TurfState } from './types'

// Half the side of each rider's starting square, in cells: 3 gives a 7 x 7 square.
export const TURF_HOME_RADIUS = 3

// Something for each of a round's seats.
export function bySeat<T>(seats: readonly Player[], value: (seat: Player) => T): PlayerMap<T> {
  return Object.fromEntries(seats.map((seat) => [seat, value(seat)])) as unknown as PlayerMap<T>
}

export const noEvents = (seats: readonly Player[]): TurfEvents => ({ captured: bySeat(seats, () => 0), crashed: [], sentHome: [], collected: [] })

// The seats still riding.
export function seatsIn({ seats, players }: Pick<TurfState, 'seats' | 'players'>): Player[] {
  return seats.filter((seat) => players[seat]!.alive)
}

const NO_ONE: Places = {}

// A seat's trail in a cell's trails: one bit each, so a cell can hold any of them together.
const trailBit = (seat: Player) => 1 << (seat - 1)

export function cellIndex(cell: GridCell, grid: GridSize): number {
  return cell.y * grid.cols + cell.x
}

export function countGround(owner: Uint8Array, seats: readonly Player[] = TWO_SEATS): PlayerMap<number> {
  // Indexed by owner, nobody's (0) included.
  const cells = [0, 0, 0, 0, 0]
  for (let i = 0; i < owner.length; i++) cells[owner[i]]++
  return bySeat(seats, (seat) => cells[seat])
}

// A seat's share of the whole board, 0 to 1.
export function groundShare(state: TurfState, seat: Player): number {
  return state.ground[seat]! / (state.grid.cols * state.grid.rows)
}

export interface CreateTurfStateParams {
  grid: GridSize
  layout: TurfLayout
  // Every seat in the round, in seat order.
  seats?: readonly Player[]
  p1OnRight?: boolean
  arena?: TurfRules['arena']
  homeRadius?: number
  // Where each rider starts and which way it's heading, instead of the layout's default. Its starting
  // square is centered on that cell either way.
  starts?: Partial<Record<Player, { head: GridCell; direction: Direction }>>
  // The cells under the device's cutouts (safeAreaMask), when the round plays under the safe areas.
  unsafe?: Uint8Array
}

export function createTurfState({ grid, layout, seats = TWO_SEATS, p1OnRight = false, arena = 'open', homeRadius = TURF_HOME_RADIUS, starts = {}, unsafe = new Uint8Array(grid.cols * grid.rows) }: CreateTurfStateParams): TurfState {
  const obstacles = buildArenaObstacles(arena, grid, layout, p1OnRight, seats.length)
  const portals = buildArenaPortals(arena, grid, layout, p1OnRight, seats.length)
  const blocked = new Uint8Array(grid.cols * grid.rows)
  for (const cell of obstacles) blocked[cellIndex(cell, grid)] = 1
  const owner = new Uint8Array(grid.cols * grid.rows)
  const players = bySeat(seats, (seat): TurfPlayer => {
    const { head, direction } = starts[seat] ?? startingStateFor(seat, grid, layout, p1OnRight, seats.length)
    for (let y = Math.max(0, head.y - homeRadius); y <= Math.min(grid.rows - 1, head.y + homeRadius); y++) {
      for (let x = Math.max(0, head.x - homeRadius); x <= Math.min(grid.cols - 1, head.x + homeRadius); x++) {
        const i = y * grid.cols + x
        if (!blocked[i]) owner[i] = seat
      }
    }
    return { head, direction, ...NO_TURNS, trail: [], leftFrom: null, alive: true, crashCell: null, held: null, effects: NO_EFFECTS(), flight: null }
  })
  return { phase: 'onboarding', seats, grid, obstacles, portals, blocked, unsafe, owner, ground: countGround(owner, seats), players, pickups: [], out: NO_ONE, outcome: null, tick: 0, events: noEvents(seats) }
}

export function startTurf(state: TurfState): TurfState {
  return state.phase === 'onboarding' ? { ...state, phase: 'playing' } : state
}

// Queues a turn for the next tick, two deep, by Trap's rule (the shared queueTurn): a rider can't
// turn straight back on itself, each turn is checked against the one before it, and a quick second
// swipe inside one tick is taken on the tick after it.
export function applyTurfTurn(state: TurfState, seat: Player, direction: Direction): TurfState {
  if (state.phase !== 'playing') return state
  const p = state.players[seat]!
  if (!p.alive) return state
  const turns = queueTurn(p.direction, p, direction)
  return turns ? { ...state, players: { ...state.players, [seat]: { ...p, ...turns } } } : state
}

// Whether a rider flying home stands still on tick `tick` (see TurfFlight).
export const isFlying = (p: TurfPlayer, tick: number) => p.flight !== null && tick <= p.flight.landsAtTick

// Ticks a rider still has to stand still after tick `tick` before it lands home; 0 when it isn't flying.
export const flightTicksLeft = (p: TurfPlayer, tick: number) => (p.flight ? Math.max(0, p.flight.landsAtTick - tick) : 0)

// Where 'home' puts a crashed rider: the middle of their biggest patch of ground (cells joined side to
// side), so they never land on a sliver someone else has nearly closed off. The middle is a cell of
// the patch, not its centroid (an L or a ring has its centroid outside it): the cell furthest in from
// the patch's edge (the board's edge, a pillar or anyone else's cell), ties going to the one nearest
// the centroid, then the first row by row. Never a cell in `avoid` (the other riders' heads and trails)
// while the patch has another. Null when they own nothing.
export function homeCell(owner: Uint8Array, grid: GridSize, seat: Player, avoid: ReadonlySet<number> = new Set()): GridCell | null {
  const { cols, rows } = grid
  // Cells are numbered on a board with a spare column and a spare row above and below, none of them
  // theirs, so a step off the board lands on one of those (as in distanceField).
  const width = cols + 1
  const spare = (i: number) => {
    const x = i % cols
    return ((i - x) / cols + 1) * width + x
  }
  const theirs = new Uint8Array(width * (rows + 2))
  for (let y = 0, i = 0; y < rows; y++) {
    let p = (y + 1) * width
    for (let x = 0; x < cols; x++, i++, p++) if (owner[i] === seat) theirs[p] = 1
  }

  // Each of their patches, filled out from its first cell row by row, one after another in `cells`; the
  // biggest kept (the first of two the same size).
  const left = theirs.slice()
  const cells = new Int32Array(theirs.length)
  let filled = 0
  let from = 0
  let to = 0
  for (let start = width; start < left.length - width; start++) {
    if (left[start] === 0) continue
    const first = filled
    left[start] = 0
    cells[filled++] = start
    for (let k = first; k < filled; k++) {
      const p = cells[k]
      for (let side = 0; side < 4; side++) {
        const n = side === 0 ? p + 1 : side === 1 ? p - 1 : side === 2 ? p + width : p - width
        if (left[n] === 0) continue
        left[n] = 0
        cells[filled++] = n
      }
    }
    if (filled - first > to - from) {
      from = first
      to = filled
    }
  }
  if (to === from) return null
  const patch = cells.subarray(from, to)

  // Steps in from the patch's edge, one more each: 1 on a cell beside anything that isn't the patch
  // (no other patch of theirs touches it), counting in.
  const depth = new Int32Array(theirs.length)
  const queue = new Int32Array(patch.length)
  let queued = 0
  for (let k = 0; k < patch.length; k++) {
    const p = patch[k]
    if (theirs[p + 1] === 1 && theirs[p - 1] === 1 && theirs[p + width] === 1 && theirs[p - width] === 1) continue
    depth[p] = 1
    queue[queued++] = p
  }
  for (let k = 0; k < queued; k++) {
    const p = queue[k]
    for (let side = 0; side < 4; side++) {
      const n = side === 0 ? p + 1 : side === 1 ? p - 1 : side === 2 ? p + width : p - width
      if (theirs[n] === 0 || depth[n] !== 0) continue
      depth[n] = depth[p] + 1
      queue[queued++] = n
    }
  }

  let cx = 0
  let cy = 0
  for (let k = 0; k < patch.length; k++) {
    const x = patch[k] % width
    cx += x
    cy += (patch[k] - x) / width - 1
  }
  cx /= patch.length
  cy /= patch.length
  const kept = new Set<number>()
  for (const i of avoid) kept.add(spare(i))
  // The deepest cell there is, then the nearest the middle, then the first row by row.
  const pick = (allowed: (p: number) => boolean) => {
    let best = -1
    let bestDistance = Infinity
    for (let k = 0; k < patch.length; k++) {
      const p = patch[k]
      if ((best >= 0 && depth[p] < depth[best]) || !allowed(p)) continue
      const x = p % width
      const distance = (x - cx) ** 2 + ((p - x) / width - 1 - cy) ** 2
      if (best < 0 || depth[p] > depth[best] || distance < bestDistance || (distance === bestDistance && p < best)) {
        best = p
        bestDistance = distance
      }
    }
    return best
  }
  const clear = pick((p) => !kept.has(p))
  const best = clear >= 0 ? clear : pick(() => true)
  const x = best % width
  return { x, y: (best - x) / width - 1 }
}

// Back home, the rider heads the way with the most of its own ground straight ahead, so it has the
// longest to steer before it rides out, then the way with the most board ahead (away from the edge it
// may have just hit), then the way it was heading.
function homeDirection(owner: Uint8Array, grid: GridSize, seat: Player, cell: GridCell, current: Direction): Direction {
  const ahead = (d: Direction) => {
    let own = 0
    let room = 0
    let mine = true
    for (let c = stepCell(cell, d); isInBounds(c, grid); c = stepCell(c, d)) {
      room++
      if (mine && owner[cellIndex(c, grid)] === seat) own++
      else mine = false
    }
    return { own, room }
  }
  const order: Direction[] = [current, ...(['up', 'right', 'down', 'left'] as const).filter((d) => d !== current)]
  let best = current
  let bestAhead = ahead(current)
  for (const d of order) {
    const a = ahead(d)
    if (a.own > bestAhead.own || (a.own === bestAhead.own && a.room > bestAhead.room)) {
      best = d
      bestAhead = a
    }
  }
  return best
}

const sameCell = (a: GridCell, b: GridCell) => a.x === b.x && a.y === b.y

function buildPortalLookup(portals: { a: GridCell; b: GridCell }[]): Map<string, GridCell> {
  const lookup = new Map<string, GridCell>()
  for (const portal of portals) {
    lookup.set(cellKey(portal.a), portal.b)
    lookup.set(cellKey(portal.b), portal.a)
  }
  return lookup
}

// The board's ground while it changes hands: `owner`, `ground` and `captured` are written in place.
interface Claiming {
  owner: Uint8Array
  blocked: Uint8Array
  ground: PlayerMap<number>
  captured: PlayerMap<number>
}

// Gives a seat a cell, whoever had it: not one the arena blocks, which is never anyone's.
function takeCell({ owner, blocked, ground, captured }: Claiming, seat: Player, i: number) {
  if (blocked[i] === 1) return
  const was = owner[i] as 0 | Player
  if (was === seat) return
  if (was !== 0) ground[was]!--
  owner[i] = seat
  ground[seat]!++
  captured[seat]!++
}

// Adds claims to the board, the biggest first, so where two overlap the tighter loop keeps the cells.
// Claims of the same size that overlap leave the cells they share as they were.
function applyClaims(board: Claiming, claims: { seat: Player; cells: number[] }[]) {
  claims.sort((a, b) => b.cells.length - a.cells.length)
  for (let first = 0, next = 0; first < claims.length; first = next) {
    while (next < claims.length && claims[next].cells.length === claims[first].cells.length) next++
    const tied = claims.slice(first, next)
    const taken = new Set<number>()
    const shared = new Set<number>()
    if (tied.length > 1) for (const { cells } of tied) for (const i of cells) (taken.has(i) ? shared : taken).add(i)
    for (const { seat, cells } of tied) for (const i of cells) if (!shared.has(i)) takeCell(board, seat, i)
  }
}

// How a round ends between the riders still in it, `ranked` best first with the ones level side by side, and
// `out` already out (finishRound). Only a party's carries where everyone finished.
function outcomeOf(seats: readonly Player[], ranked: readonly (readonly Player[])[], out: Places, reason: TurfEndReason): TurfOutcome {
  if (seats.length > 2) return { ...finishRound(ranked, out), reason }
  const first = ranked[0]
  return first.length === 1 ? { type: 'win', winner: first[0], reason } : { type: 'draw', reason }
}

// Takes riders out of the round, all together. With one left the round is over and theirs; with none it's a
// draw between the ones that just went. With more left, which only a party can have, it goes on without
// them. A rider that's out of a party holds nothing, and its ground is nobody's, so nobody seems to own
// ground while out.
function putOut(state: TurfState, gone: readonly Player[], reason: TurfEndReason, crashCells: Partial<Record<Player, GridCell>> = {}): TurfState {
  const party = state.seats.length > 2
  const left = seatsIn(state).filter((seat) => !gone.includes(seat))
  const players = { ...state.players }
  const ground = { ...state.ground }
  let { owner } = state
  for (const seat of gone) {
    const p = players[seat]!
    players[seat] = { ...p, alive: false, ...NO_TURNS, crashCell: crashCells[seat] ?? p.crashCell, ...(party && { held: null, effects: NO_EFFECTS(), flight: null }) }
    if (!party || ground[seat] === 0) continue
    owner = owner.map((holder) => (holder === seat ? 0 : holder))
    ground[seat] = 0
  }
  const after = { ...state, players, owner, ground }
  if (left.length > 1) {
    const place = outPlace(left.length)
    return { ...after, out: { ...state.out, ...Object.fromEntries(gone.map((seat) => [seat, place])) } }
  }
  return { ...after, phase: 'roundOver', outcome: outcomeOf(state.seats, left.length === 1 ? [left, gone] : [gone], state.out, reason) }
}

// One tick for every rider still in at once, in steps: a rider covers one cell a tick, two under Dash or
// Gust and none while frozen, and each cell is checked in turn, so a fast rider can't skip over a trail or
// a pickup.
//
// - A rider who leaves the board crashes.
// - Two heads meeting, in one cell or by swapping cells: whoever's ground the meeting cell is wins, and
//   on nobody's ground (or a third rider's) both crash. Three or four meeting in one cell are each pair of
//   them meeting. Riding into a rider who's standing still (frozen, flying home, or done with its steps)
//   counts the same, unless it's out on a trail: its head is the end of its trail, so riding into it cuts it.
// - Riding into anyone else's trail crashes them, not you. Riding into your own crashes you, when
//   `ownTrailDeadly`.
// - Fence: nothing but the board's edge crashes its rider.
// - Getting back to your ground claims your trail and everything it encloses (see capture.ts). When
//   riders get home in the same step, the bigger claim goes first, so where two overlap the tighter loop
//   keeps the cells (or neither, when they're the same size).
// - Passing within a cell of a pickup picks it up (swapping whatever was held).
// - A rider whose ground is all taken is suffocated and out.
//
// With the 'out' crash rule a crash puts the rider out; with 'home' it sends the rider without its trail
// to the middle of its biggest patch of ground (homeCell), where it stands still while it flies there
// (TURF_FLIGHT_TICKS). A rider going out ends a round for two; in a party the round ends when one is left,
// or when the last ones go out in the same step (putOut). With powerups on, a new pickup turns up once the
// last one's been taken.
export function tickTurf(state: TurfState, rules: TurfRules = DEFAULT_TURF_RULES, random: () => number = Math.random): TurfState {
  if (state.phase !== 'playing') return state
  const { grid, seats } = state
  const portalLookup = buildPortalLookup(state.portals)
  const tick = state.tick + 1
  // The riders still in.
  let riding = seatsIn(state)
  const steps = bySeat(seats, (seat) => {
    const p = state.players[seat]!
    return isFlying(p, tick) ? 0 : cellsOnTick(p.effects, tick)
  })
  // Fence: nothing but the edge crashes its rider.
  const fenced = bySeat(seats, (seat) => isShielded(state.players[seat]!.effects, tick))
  // One turn a tick: a rider covers its steps in the direction it starts the tick with. A frozen
  // rider keeps its queued turn for when it thaws.
  const directions = bySeat(seats, (seat) => state.players[seat]!.pendingDirection ?? state.players[seat]!.direction)
  // Each rider's queue once it's moved this tick: from the tick's start, so a rider covering two
  // cells moves it up once.
  const turnsAfter = bySeat(seats, (seat) => takeTurn(state.players[seat]!))
  let players = { ...state.players }
  for (const seat of riding) players[seat] = { ...players[seat]!, crashCell: null }

  // Copied on the first change, so a tick that claims nothing keeps the same board (and the screen
  // doesn't redraw the ground).
  let owner = state.owner
  const writableOwner = () => {
    if (owner === state.owner) owner = owner.slice()
    return owner
  }
  const ownerAt = (cell: GridCell) => owner[cellIndex(cell, grid)]
  let ground = { ...state.ground }
  let pickups = state.pickups
  let out = state.out
  const events = noEvents(seats)

  // Each cell's trails, one bit per seat (trails can overlap where a Fence let one rider through).
  const trails = new Uint8Array(grid.cols * grid.rows)
  for (const seat of riding) for (const cell of players[seat]!.trail) trails[cellIndex(cell, grid)] |= trailBit(seat)
  const clearTrail = (seat: Player) => {
    for (const cell of players[seat]!.trail) trails[cellIndex(cell, grid)] &= ~trailBit(seat)
  }

  // Sent home this tick: done moving until the next one.
  const done = new Set<Player>()
  // Takes riders out (putOut), giving the round's last state when that ends it.
  const leave = (gone: readonly Player[], reason: TurfEndReason, crashCells?: Partial<Record<Player, GridCell>>): TurfState | null => {
    const after = putOut({ ...state, tick, owner, ground, pickups, out, players, events }, gone, reason, crashCells)
    if (after.phase === 'roundOver') return { ...after, players: bySeat(seats, (seat) => ({ ...after.players[seat]!, ...NO_TURNS })) }
    for (const seat of gone) clearTrail(seat)
    riding = riding.filter((seat) => !gone.includes(seat))
    ;({ owner, ground, out, players } = after)
    return null
  }

  for (let step = 0; step < Math.max(...riding.map((seat) => steps[seat]!)); step++) {
    const movers = riding.filter((seat) => !done.has(seat) && step < steps[seat]!)
    if (movers.length === 0) break
    const next: Partial<Record<Player, GridCell>> = {}
    for (const seat of movers) {
      const stepped = stepCell(players[seat]!.head, directions[seat]!)
      next[seat] = portalLookup.get(cellKey(stepped)) ?? stepped
    }
    const onBoard = (seat: Player) => next[seat] !== undefined && isInBounds(next[seat], grid)

    const crashed = new Set<Player>()
    const crash = (seat: Player) => {
      if (!fenced[seat]) crashed.add(seat)
    }
    // The edge is the one thing a Fence doesn't stop.
    for (const seat of movers) if (!onBoard(seat)) crashed.add(seat)
    const inside = movers.filter(onBoard)
    for (const seat of inside) if (state.blocked[cellIndex(next[seat]!, grid)] === 1) crash(seat)

    // Heads meeting: each pair of riders on the move, then each rider running into one standing still.
    inside.forEach((one, k) => {
      for (const two of inside.slice(k + 1)) {
        const a = next[one]!
        const b = next[two]!
        if (sameCell(a, b)) {
          const holder = ownerAt(a)
          if (holder !== one) crash(one)
          if (holder !== two) crash(two)
        } else if (sameCell(a, players[two]!.head) && sameCell(b, players[one]!.head)) {
          const home1 = ownerAt(a) === one
          const home2 = ownerAt(b) === two
          if (home1 === home2) {
            if (!home1) {
              crash(one)
              crash(two)
            }
          } else crash(home1 ? two : one)
        }
      }
    })
    for (const seat of inside) {
      for (const them of riding) {
        if (movers.includes(them) || players[them]!.trail.length > 0 || !sameCell(next[seat]!, players[them]!.head)) continue
        const holder = ownerAt(next[seat]!)
        if (holder !== seat) crash(seat)
        if (holder !== them) crash(them)
      }
    }

    for (const seat of inside) {
      const bits = trails[cellIndex(next[seat]!, grid)]
      for (const them of riding) if (them !== seat && bits & trailBit(them)) crash(them)
      if (bits & trailBit(seat) && rules.ownTrailDeadly) crash(seat)
    }

    // A rider cut while standing still crashes where it stands.
    const crashCell = (seat: Player) => next[seat] ?? players[seat]!.head
    // The riders this step puts out, so far, and where each crashed.
    const crashedOut = rules.crash === 'out' ? [...crashed] : []
    const crashCells = Object.fromEntries(crashedOut.map((seat) => [seat, crashCell(seat)]))
    if (crashedOut.length > 0) {
      events.crashed.push(...crashedOut)
      // With one left, or none, it's over before anyone moves.
      if (riding.length - crashedOut.length <= 1) return leave(crashedOut, 'crash', crashCells)!
    }

    // Everyone who didn't crash moves; whoever got back to their ground has a claim to make.
    const claims: { seat: Player; cells: number[] }[] = []
    for (const seat of movers) {
      if (crashed.has(seat)) continue
      const p = players[seat]!
      const cell = next[seat]!
      const moved = { ...p, head: cell, direction: directions[seat]!, ...turnsAfter[seat]! }
      if (ownerAt(cell) === seat) {
        if (p.trail.length > 0) {
          claims.push({ seat, cells: claimedCells(owner, grid, seat, p.trail) })
          clearTrail(seat)
        }
        players[seat] = { ...moved, trail: [], leftFrom: null }
      } else {
        trails[cellIndex(cell, grid)] |= trailBit(seat)
        players[seat] = { ...moved, trail: [...p.trail, cell], leftFrom: p.trail.length === 0 ? p.head : p.leftFrom }
      }
    }
    if (claims.length > 0) applyClaims({ owner: writableOwner(), blocked: state.blocked, ground, captured: events.captured }, claims)

    // Back home after a crash, under the 'home' rule, flying there. crashCell keeps where they crashed
    // for the rest of the tick.
    if (rules.crash === 'home') {
      for (const seat of crashed) {
        const p = players[seat]!
        const others = riding.filter((them) => them !== seat).map((them) => players[them]!)
        const avoid = new Set(others.flatMap((them) => [them.head, ...them.trail]).map((c) => cellIndex(c, grid)))
        const cell = homeCell(owner, grid, seat, avoid)
        events.crashed.push(seat)
        done.add(seat)
        if (!cell) continue
        clearTrail(seat)
        const from = crashCell(seat)
        players[seat] = { ...p, head: cell, direction: homeDirection(owner, grid, seat, cell, p.direction), ...NO_TURNS, trail: [], leftFrom: null, crashCell: from, flight: { from, trail: p.leftFrom ? [p.leftFrom, ...p.trail] : p.trail, startTick: tick, landsAtTick: tick + TURF_FLIGHT_TICKS } }
        events.sentHome.push(seat)
      }
    }

    for (const seat of movers) {
      if (crashed.has(seat)) continue
      const took = takePickup(pickups, players[seat]!.head)
      if (!took) continue
      players[seat] = { ...players[seat]!, held: took.taken.type }
      pickups = took.rest
      events.collected.push(seat)
    }

    const gone = riding.filter((seat) => crashedOut.includes(seat) || ground[seat] === 0)
    if (gone.length > 0) {
      const over = leave(gone, crashedOut.length > 0 ? 'crash' : 'suffocation', crashCells)
      if (over) return over
    }
  }

  if (rules.powerups.length > 0 && pickups.length === 0) {
    // Never next to a trail, and on nobody's ground when it can, so going for it means leaving home;
    // never under a cutout in Full Screen (state.unsafe).
    const cell = pickupCell({ grid, heads: riding.map((seat) => players[seat]!.head), blocked: (i) => trails[i] !== 0 || state.blocked[i] === 1 || state.unsafe[i] === 1, preferred: (i) => owner[i] === 0 && state.blocked[i] === 0 }, random)
    if (cell) pickups = [newPickup(tick, cell, rules.powerups, random)]
  }

  for (const seat of riding) {
    const p = players[seat]!
    players[seat] = { ...p, effects: expireEffects(p.effects, tick), flight: p.flight && tick >= p.flight.landsAtTick ? null : p.flight }
  }

  return { ...state, tick, owner, ground, pickups, out, players, events }
}

// Sod: the square around the rider's head becomes theirs. Out on a trail, that brings them home on
// the spot, claiming the trail and what it encloses as if they'd ridden back. Anyone it leaves with no
// ground is suffocated.
function plantSod(state: TurfState, seat: Player): TurfState {
  const { grid, seats, blocked } = state
  const p = state.players[seat]!
  const owner = state.owner.slice()
  const ground = { ...state.ground }
  const events = noEvents(seats)
  const board = { owner, blocked, ground, captured: events.captured }
  for (let y = Math.max(0, p.head.y - TURF_SOD_RADIUS); y <= Math.min(grid.rows - 1, p.head.y + TURF_SOD_RADIUS); y++) {
    for (let x = Math.max(0, p.head.x - TURF_SOD_RADIUS); x <= Math.min(grid.cols - 1, p.head.x + TURF_SOD_RADIUS); x++) takeCell(board, seat, y * grid.cols + x)
  }
  let player: TurfPlayer = { ...p, held: null }
  if (p.trail.length > 0) {
    for (const i of claimedCells(owner, grid, seat, p.trail)) takeCell(board, seat, i)
    player = { ...player, trail: [], leftFrom: null }
  }
  const planted = { ...state, owner, ground, players: { ...state.players, [seat]: player }, events }
  const suffocated = seatsIn(planted).filter((them) => ground[them] === 0)
  return suffocated.length > 0 ? putOut(planted, suffocated, 'suffocation') : planted
}

// Uses the rider's held powerup, for a tap, their powerup key or the CPU. Dash, Fence and Sod are for
// the rider; Frost, Mud, Tangle and Gust land on the other one, or in a party on the nearest still in. A
// speed effect replaces whatever speed effect its target already had.
export function applyTurfActivation(state: TurfState, seat: Player): TurfState {
  if (state.phase !== 'playing') return state
  const p = state.players[seat]!
  if (!p.alive || !p.held) return state
  const type = p.held
  if (type === 'sod') return plantSod(state, seat)
  const other = nearestRider(seat, seatsIn(state), (them) => state.players[them]!.head)!
  return { ...state, players: activateEffect(state.players, seat, other, TURF_POWERUP_EFFECTS[type], state.tick + TURF_EFFECT_TICKS[type]) }
}

// Where everyone in a party stands: by their ground while they ride, then where they finished.
export function turfPlaces(state: TurfState): Places {
  return (
    state.outcome?.places ??
    finishRound(
      rankBy(seatsIn(state), (seat) => state.ground[seat]!),
      state.out
    ).places!
  )
}

// Ends a round on the clock: of the seats still in, the one with the most ground wins, the same amount is a
// draw between them.
export function finishTurfOnTime(state: TurfState): TurfState {
  if (state.phase !== 'playing') return state
  const ranked = rankBy(seatsIn(state), (seat) => state.ground[seat]!)
  return { ...state, phase: 'roundOver', outcome: outcomeOf(state.seats, ranked, state.out, 'time'), events: noEvents(state.seats) }
}

// Ends a party round once only CPUs are riding in it, so nobody has to watch them finish: they place by their
// ground, as on the clock. `before` is who was already out before the tick that put the last person out, so
// that one, and anyone that went with it, is in the round's outcome rather than out of it (TurfState.out).
export function finishTurfForCpus(state: TurfState, cpuSeats: readonly Player[], before: Places): TurfState {
  if (state.phase !== 'playing' || state.seats.length === 2) return state
  const left = seatsIn(state)
  if (left.some((seat) => !cpuSeats.includes(seat))) return state
  const ranked = rankBy(left, (seat) => state.ground[seat]!)
  return { ...state, phase: 'roundOver', out: before, outcome: outcomeOf(state.seats, ranked, state.out, 'cpus') }
}
