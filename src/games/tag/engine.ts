import { type Direction, type GridCell, type GridSize, isInBounds, isOppositeDirection, stepCell } from '@tastic/grid'

import { buildArenaObstacles, buildArenaPortals } from '@/shared/match/arenas'
import { GRID_CELL_PX } from '@/shared/match/constants'
import { startingStateFor } from '@/shared/match/grid'
import { nearestRider } from '@/shared/match/nearestRider'
import { finishRound, outPlace, rankBy } from '@/shared/match/places'
import { NO_TURNS, takeTurn } from '@/shared/match/turnQueue'
import { type Places, type Player, type PlayerMap, TWO_SEATS } from '@/shared/match/types'
import { activateEffect, expireEffects, isFrozen, isShielded, newPickup, NO_EFFECTS, pickupCell, speedMultiplier, takePickup } from '@/shared/powerups'

import { TAG_DAZE_MS, TAG_EFFECT_MS, TAG_FREEZE_MS, TAG_HEAT_MS, TAG_IT_SPEED, TAG_MIN_PILLARS, TAG_PILLAR_MARGIN_PX, TAG_PILLAR_MARGIN_TIGHT_PX, TAG_PILLAR_SIZE_PX, TAG_PILLAR_SPACING_PX, TAG_PILLAR_SPACING_TIGHT_PX, TAG_POWERUP_EFFECTS, TAG_POWERUPS, TAG_REACH_PX, TAG_SPEED_INTERVAL_MS, TAG_TAIL_CELLS, TAG_UNIT_PX } from './constants'
import type { TagArena, TagEvents, TagLayout, TagMeasures, TagPillar, TagPlayer, TagPowerup, TagRule, TagState } from './types'

const NO_EVENTS = (): TagEvents => ({ tagged: null, dazed: [], collected: [] })

// Nobody's out: one object for every round that starts, so it stays the same until someone is.
const NOBODY_OUT: Places = {}

// What each of a round's seats has.
export function bySeat<T>(seats: readonly Player[], of: (seat: Player) => T): PlayerMap<T> {
  return Object.fromEntries(seats.map((seat) => [seat, of(seat)])) as Record<Player, T>
}

// The seats still in, in seat order.
export const ridersIn = (state: Pick<TagState, 'seats' | 'out'>): readonly Player[] => state.seats.filter((seat) => state.out[seat] === undefined)

// Who starts a round as It: the seats take turns, seat 2 first.
export const startingItFor = (seats: readonly Player[], roundsPlayed: number): Player => seats[(roundsPlayed + 1) % seats.length]

export function cellIndex(cell: GridCell, grid: GridSize): number {
  return cell.y * grid.cols + cell.x
}

// Whether a rider can ride into this cell: on the board and not blocked by arena geometry.
export function isOpen(state: Pick<TagState, 'grid' | 'blocked'>, cell: GridCell): boolean {
  return isInBounds(cell, state.grid) && !state.blocked[cellIndex(cell, state.grid)]
}

// The cell a rider stepping `direction` from `cell` lands on: through a gate, the gate at its other end.
export function nextCell(state: Pick<TagState, 'portals'>, cell: GridCell, direction: Direction): GridCell {
  const stepped = stepCell(cell, direction)
  for (const { a, b } of state.portals) {
    if (a.x === stepped.x && a.y === stepped.y) return b
    if (b.x === stepped.x && b.y === stepped.y) return a
  }
  return stepped
}

// Whether a rider stands dazed on tick `tick` (see TagPlayer.dazedThrough).
export const isDazed = (player: TagPlayer, tick: number) => tick <= player.dazedThrough

// Two riders touch when It's head center is within reach (TagMeasures.reach, in cells) of the other
// rider's: inside It's glow.
export function touching(a: GridCell, b: GridCell, reach: number): boolean {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= reach * reach
}

// Tag's distances and times for a round on `cellPx` cells ticking every `intervalMs` (see TagMeasures).
export function measuresFor(cellPx: number, intervalMs: number): TagMeasures {
  const ticks = (ms: number) => Math.max(1, Math.round(ms / intervalMs))
  return {
    unit: TAG_UNIT_PX / cellPx,
    reach: TAG_REACH_PX / cellPx,
    freezeTicks: ticks(TAG_FREEZE_MS),
    dazeTicks: ticks(TAG_DAZE_MS),
    heatTicks: ticks(TAG_HEAT_MS),
    effectTicks: Object.fromEntries(TAG_POWERUPS.map((p) => [p, ticks(TAG_EFFECT_MS[p])])) as Record<TagPowerup, number>
  }
}

// How much of It's freeze is left, 1 just tagged to 0 free to move.
export function freezeLeft(state: TagState): number {
  return Math.min(1, Math.max(0, state.frozenThrough - state.tick - state.sinceTick) / state.measures.freezeTicks)
}

// How many ticks of the heat are left, or null in a round that isn't played in heats.
export function heatTicksLeft(state: TagState): number | null {
  return state.heatEndsAt === null ? null : Math.max(0, state.heatEndsAt - state.tick - state.sinceTick)
}

// Where pillars `size` cells square go along one side of the board: evenly spaced, centered, and
// mirrored end to end so each rider's half is the same. On a side whose length can't center a pillar
// exactly, the middle one is a cell wider.
function lattice(length: number, margin: number, spacing: number, size: number): { at: number; size: number }[] {
  const count = Math.floor((length - 2 * margin - size) / spacing) + 1
  if (count < 1) return []
  const start = Math.floor((length - ((count - 1) * spacing + size)) / 2)
  const out: { at: number; size: number }[] = []
  for (let i = 0; i < Math.floor(count / 2); i++) out.push({ at: start + i * spacing, size })
  if (count % 2 === 1) {
    const middle = (length - size) % 2 === 0 ? size : size + 1
    out.push({ at: (length - middle) / 2, size: middle })
  }
  for (let i = Math.floor(count / 2) - 1; i >= 0; i--) out.push({ at: length - size - out[i].at, size })
  return out
}

function latticePillars(grid: GridSize, avoid: readonly GridCell[], margin: number, spacing: number, size: number, clearance: number): TagPillar[] {
  const pillars: TagPillar[] = []
  for (const row of lattice(grid.rows, margin, spacing, size)) {
    for (const col of lattice(grid.cols, margin, spacing, size)) {
      const p = { x: col.at, y: row.at, width: col.size, height: row.size }
      if (avoid.every((c) => c.x < p.x - clearance || c.x >= p.x + p.width + clearance || c.y < p.y - clearance || c.y >= p.y + p.height + clearance)) pillars.push(p)
    }
  }
  return pillars
}

// Pillars on a lattice centered on the board (see lattice), sized and spaced in px (TAG_PILLAR_*_PX)
// for `cellPx` cells, leaving out any within a unit (TAG_UNIT_PX) of a rider's starting cell. Each
// stands alone with open cells all round, so every open cell can reach every other. A board that
// leaves fewer than TAG_MIN_PILLARS gets the tighter lattice: a narrow board had 0 or 1 pillars, an
// open board under the Pillars name.
export function pillarsFor(grid: GridSize, avoid: readonly GridCell[], cellPx: number = GRID_CELL_PX.medium): TagPillar[] {
  const cells = (px: number) => Math.max(1, Math.round(px / cellPx))
  const size = cells(TAG_PILLAR_SIZE_PX)
  const clearance = cells(TAG_UNIT_PX)
  const pillars = latticePillars(grid, avoid, cells(TAG_PILLAR_MARGIN_PX), cells(TAG_PILLAR_SPACING_PX), size, clearance)
  if (pillars.length >= TAG_MIN_PILLARS) return pillars
  const tight = latticePillars(grid, avoid, cells(TAG_PILLAR_MARGIN_TIGHT_PX), cells(TAG_PILLAR_SPACING_TIGHT_PX), size, clearance)
  return tight.length > pillars.length ? tight : pillars
}

export interface CreateTagStateParams {
  // Every seat in the round: two, or a party's three or four.
  seats?: readonly Player[]
  grid: GridSize
  layout: TagLayout
  p1OnRight?: boolean
  // With three or four riders, Hot Potato is played in heats.
  rule?: TagRule
  arena?: TagArena
  // Who starts the round as It.
  it?: Player
  // Where each rider starts and which way it's heading, instead of the layout's default.
  starts?: Partial<Record<Player, { head: GridCell; direction: Direction }>>
  // The board's cell size in px and the milliseconds per cell, for TagMeasures: by default the shared
  // medium grid size at the normal speed.
  cellPx?: number
  intervalMs?: number
  // The cells under the device's cutouts (safeAreaMask), when the round plays under the safe areas.
  unsafe?: Uint8Array
}

export function createTagState({ seats = TWO_SEATS, grid, layout, p1OnRight = false, rule = 'hotPotato', arena = 'pillars', it = 2, starts = {}, cellPx = GRID_CELL_PX.medium, intervalMs = TAG_SPEED_INTERVAL_MS.normal, unsafe = new Uint8Array(grid.cols * grid.rows) }: CreateTagStateParams): TagState {
  const party = seats.length > 2
  const startOf = bySeat(seats, (seat) => starts[seat] ?? startingStateFor(seat, grid, layout, p1OnRight, seats.length))
  const heads = seats.map((seat) => startOf[seat]!.head)
  // A party's pillars keep clear of where a start would be at the other end too, so they're mirrored end
  // to end with three riders as well (four start at cells that are each other's mirrors already).
  const mirrored = party ? heads.map(({ x, y }) => ({ x: grid.cols - 1 - x, y: grid.rows - 1 - y })) : []
  const pillarBlocks = arena === 'pillars' ? pillarsFor(grid, [...heads, ...mirrored], cellPx) : []
  const obstacles =
    arena === 'pillars'
      ? pillarBlocks.flatMap((p) => {
          const cells: GridCell[] = []
          for (let y = p.y; y < p.y + p.height; y++) for (let x = p.x; x < p.x + p.width; x++) cells.push({ x, y })
          return cells
        })
      : buildArenaObstacles(arena, grid, layout, p1OnRight, seats.length)
  const pillars = arena === 'pillars' ? pillarBlocks : obstacles.map((cell) => ({ x: cell.x, y: cell.y, width: 1, height: 1 }))
  const portals = buildArenaPortals(arena, grid, layout, p1OnRight, seats.length)
  const blocked = new Uint8Array(grid.cols * grid.rows)
  for (const cell of obstacles) {
    blocked[cell.y * grid.cols + cell.x] = 1
  }
  const players = bySeat(seats, (seat): TagPlayer => {
    const { head, direction } = startOf[seat]!
    return { head, direction, ...NO_TURNS, recent: [head], stride: 0, held: null, effects: NO_EFFECTS(), dazedThrough: 0, stuck: false }
  })
  const measures = measuresFor(cellPx, intervalMs)
  return { phase: 'onboarding', seats, grid, pillars, portals, blocked, unsafe, players, out: NOBODY_OUT, pickups: [], it, taggedBy: null, frozenThrough: 0, heatEndsAt: party && rule === 'hotPotato' ? measures.heatTicks : null, itTicks: bySeat(seats, () => 0), tags: 0, outcome: null, tick: 0, sinceTick: 0, events: NO_EVENTS(), measures }
}

export function startTag(state: TagState): TagState {
  return state.phase === 'onboarding' ? { ...state, phase: 'playing' } : state
}

// Queues a turn. With no trail behind it, a rider can turn straight back. A turn into a wall or a
// pillar waits: the rider keeps going until the way opens, then takes it (as in Pac-Man), so a turn
// pressed a moment early still lands. A turn queued while dazed is taken once the daze is over.
//
// Two deep, like every game's (the shared turnQueue), with Tag's own rule for what a new swipe does
// to a turn already queued: behind a turn the next step will take (its way is open from where the
// rider is now, and it stays open, pillars never moving), a second swipe waits and is taken on the
// step after, so a quick up-then-left gets both; a swipe back the other way from the last turn
// changes it instead, and a third is dropped. A turn still waiting for its opening is replaced by a
// new swipe, as it always was, so a player is never stuck behind a turn that can't happen yet.
export function applyTagTurn(state: TagState, seat: Player, direction: Direction): TagState {
  if (state.phase !== 'playing' || state.out[seat] !== undefined) return state
  const p = state.players[seat]!
  const queue = (pendingDirection: Direction | null, queuedDirection: Direction | null): TagState => ({ ...state, players: { ...state.players, [seat]: { ...p, pendingDirection, queuedDirection } } })
  const { pendingDirection: pending, queuedDirection: queued } = p
  if (pending === null) return direction === p.direction ? state : queue(direction, null)
  if (!isOpen(state, nextCell(state, p.head, pending))) return direction === pending ? state : queue(direction === p.direction ? null : direction, null)
  if (queued === null) {
    if (direction === pending) return state
    if (isOppositeDirection(direction, pending)) return queue(direction === p.direction ? null : direction, null)
    return queue(pending, direction)
  }
  return isOppositeDirection(direction, queued) ? queue(pending, direction) : state
}

// One step for a rider: its queued turn if that way is open (the turn swiped after it is next), else
// straight on if that is (keeping its turns queued), else nowhere.
function step(state: TagState, p: TagPlayer): TagPlayer | null {
  const turn = p.pendingDirection
  if (turn) {
    const next = nextCell(state, p.head, turn)
    if (isOpen(state, next)) return { ...p, head: next, direction: turn, ...takeTurn(p), recent: [...p.recent, next].slice(-TAG_TAIL_CELLS), stuck: false }
  }
  const next = nextCell(state, p.head, p.direction)
  return isOpen(state, next) ? { ...p, head: next, recent: [...p.recent, next].slice(-TAG_TAIL_CELLS), stuck: false } : null
}

// Within this of a whole tick (or a whole cell) counts as whole, so parts that add up to one don't
// fall short on rounding.
const EPSILON = 1e-6

// Plays part of the tick under way (the one after state.tick) for every rider still in: each one's
// stride grows by its speed over that part, and it steps whenever its stride makes a whole cell. A rider
// covers a cell a tick, It a little more (TAG_IT_SPEED), twice that under Dash, half under Mud, none
// under Freeze, a newly tagged It none until its freeze is over, and a dazed rider none until its
// daze is. A step into the edge or a pillar is a bump: the rider is dazed for its daze ticks and its
// steps for the rest of the tick are lost, and it isn't dazed again until it has moved. Whenever It
// (not frozen either way, nor dazed) is touching a runner (not Safe; the nearest of them, and the next
// seat round of two as near), at the start or after any step, that runner is It: frozen for its freeze
// ticks while the old It gets away. Passing within a cell of a box picks it up, as in every game.
function ride(state: TagState, part: number, events: TagEvents): TagState {
  const tick = state.tick + 1
  const { reach, freezeTicks, dazeTicks } = state.measures
  const riders = ridersIn(state)
  const players: PlayerMap<TagPlayer> = { ...state.players }
  let { it, taggedBy, frozenThrough, tags, pickups } = state
  const tagIfTouching = () => {
    const chaser = players[it]!
    if (tick <= frozenThrough || isFrozen(chaser.effects, tick) || isDazed(chaser, tick)) return
    const inReach = riders.filter((seat) => seat !== it && !isShielded(players[seat]!.effects, tick) && touching(chaser.head, players[seat]!.head, reach))
    const runner = nearestRider(it, inReach, (seat) => players[seat]!.head)
    if (runner === null) return
    taggedBy = it
    it = runner
    frozenThrough = tick + freezeTicks
    tags++
    events.tagged = it
    players[it] = { ...players[it]!, stride: 0 }
  }

  const steps = bySeat(riders, () => 0)
  let most = 0
  for (const seat of riders) {
    const player = players[seat]!
    if ((seat === it && tick <= frozenThrough) || isDazed(player, tick)) continue
    // In hundredths of a cell.
    const stride = player.stride + (seat === it ? Math.round(TAG_IT_SPEED * 100) : 100) * speedMultiplier(player.effects, tick) * part
    const whole = Math.floor((stride + EPSILON) / 100)
    steps[seat] = whole
    most = Math.max(most, whole)
    players[seat] = { ...player, stride: Math.max(0, stride - whole * 100) }
  }

  tagIfTouching()
  for (let i = 0; i < most; i++) {
    for (const seat of riders) {
      const player = players[seat]!
      // A rider tagged or dazed this tick stands still from then on.
      if (i >= steps[seat]! || (seat === it && tick <= frozenThrough) || isDazed(player, tick)) continue
      const moved = step(state, player)
      if (!moved) {
        if (!player.stuck) {
          players[seat] = { ...player, stuck: true, stride: 0, dazedThrough: tick + dazeTicks }
          events.dazed.push(seat)
        }
        continue
      }
      players[seat] = moved
      const took = takePickup(pickups, moved.head)
      if (took) {
        players[seat] = { ...moved, held: took.taken.type }
        pickups = took.rest
        events.collected.push(seat)
      }
    }
    tagIfTouching()
  }
  return { ...state, players, pickups, it, taggedBy, frozenThrough, tags, sinceTick: state.sinceTick + part }
}

// Finishes the tick under way: with powerups on a new box turns up once the last one's taken,
// effects run out, whoever's It is charged the tick, and the heat ends if this was its last.
function endTick(state: TagState, powerups: readonly TagPowerup[], random: () => number): TagState {
  const tick = state.tick + 1
  const riders = ridersIn(state)
  const players: PlayerMap<TagPlayer> = { ...state.players }
  let { pickups } = state
  if (powerups.length > 0 && pickups.length === 0) {
    // Its footprint clear of pillars, so it can be reached from every side, and of the cells under a
    // cutout in Full Screen (state.unsafe).
    const cell = pickupCell({ grid: state.grid, heads: riders.map((seat) => players[seat]!.head), blocked: (i) => state.blocked[i] === 1 || state.unsafe[i] === 1 }, random)
    if (cell) pickups = [newPickup(tick, cell, powerups, random)]
  }
  for (const seat of riders) players[seat] = { ...players[seat]!, effects: expireEffects(players[seat]!.effects, tick) }
  const itTicks = { ...state.itTicks, [state.it]: state.itTicks[state.it]! + 1 }
  const ended: TagState = { ...state, tick, sinceTick: 0, players, pickups, itTicks }
  return tick === state.heatEndsAt ? endHeat(ended) : ended
}

// Ends a heat of a party's Hot Potato: It is out, off the board, with the last place left. The next heat
// starts at once from where everyone is, its It being whoever tagged the rider who went out, so the chase
// carries on from where it stopped, or the runner nearest them when nobody still in did (they were It all
// heat): frozen and unable to tag for as long as any new It. With one rider left, they've won the round.
function endHeat(state: TagState): TagState {
  const { it: loser, taggedBy, measures, tick } = state
  const left = ridersIn(state).filter((seat) => seat !== loser)
  const out: Places = { ...state.out, [loser]: outPlace(left.length) }
  const players: PlayerMap<TagPlayer> = { ...state.players, [loser]: { ...state.players[loser]!, ...NO_TURNS, held: null, effects: NO_EFFECTS() } }
  if (left.length === 1) return { ...state, phase: 'roundOver', players, out, outcome: finishRound([left], out) }
  const it = taggedBy !== null && left.includes(taggedBy) ? taggedBy : nearestRider(loser, left, (seat) => players[seat]!.head)!
  players[it] = { ...players[it]!, stride: 0 }
  return { ...state, players, out, it, taggedBy: null, frozenThrough: tick + measures.freezeTicks, heatEndsAt: tick + measures.heatTicks }
}

// Plays dt ticks (one by default) for every rider. The round screen plays a little each frame, so
// each rider steps on its own clock: It, being faster, steps more often rather than now and then
// two cells at once, which drew as a lurch forward every few cells.
export function tickTag(state: TagState, powerups: readonly TagPowerup[] = [], random: () => number = Math.random, dt = 1): TagState {
  if (state.phase !== 'playing') return state
  const events = NO_EVENTS()
  let s = state
  let left = dt
  // Each pass either uses up what's left or reaches the end of the tick (sinceTick never stops
  // within EPSILON of it), so this ends after a pass or two a tick. The last heat's end is the round's.
  while (left > 0 && s.phase === 'playing') {
    const part = Math.min(left, 1 - s.sinceTick)
    s = ride(s, part, events)
    left -= part
    if (s.sinceTick > 1 - EPSILON) s = endTick(s, powerups, random)
  }
  return { ...s, events }
}

// Uses the rider's held powerup, for a tap, their powerup key or a CPU: Dash and Safe on the rider,
// Freeze, Mud and Tangle on It when a runner uses it and on the nearest runner when It does (a speed
// effect replaces whatever speed effect its target already had). Safe only works for a rider being
// chased; It keeps holding it.
export function applyTagActivation(state: TagState, seat: Player): TagState {
  if (state.phase !== 'playing') return state
  const { held } = state.players[seat]!
  if (!held || (held === 'safe' && state.it === seat)) return state
  const other = state.it === seat ? nearestRider(seat, ridersIn(state), (rider) => state.players[rider]!.head)! : state.it
  return { ...state, players: activateEffect(state.players, seat, other, TAG_POWERUP_EFFECTS[held], state.tick + state.measures.effectTicks[held]) }
}

// Ends a party's Hot Potato as its last person goes out, with only CPUs (`cpuSeats`) left, so nobody has to
// watch them finish: ranked as at a buzzer, It last and the rest sharing the place above. The other rounds
// put nobody out before they end.
export function finishTagWithoutPeople(state: TagState, cpuSeats: readonly Player[]): TagState {
  if (state.phase !== 'playing' || state.heatEndsAt === null || ridersIn(state).some((seat) => !cpuSeats.includes(seat))) return state
  return { ...finishTagOnTime(state, 'hotPotato'), heatEndsAt: state.tick }
}

// Ends a round on its one clock (a party's Hot Potato has heats instead, endHeat). Hot Potato: whoever's
// It loses. Least Time It: whoever spent least of the round as It wins, the same time is a draw.
export function finishTagOnTime(state: TagState, rule: TagRule): TagState {
  if (state.phase !== 'playing') return state
  const riders = ridersIn(state)
  const ranked = rule === 'hotPotato' ? [riders.filter((seat) => seat !== state.it), [state.it]] : rankBy(riders, (seat) => -state.itTicks[seat]!)
  const { places, ...result } = finishRound(ranked, state.out)
  return { ...state, phase: 'roundOver', outcome: state.seats.length > 2 ? { ...result, places } : result, events: NO_EVENTS() }
}
