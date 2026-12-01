import { cellKey, computeGridSize, isInBounds, stepCell, wrapCell } from '@tastic/grid'

import { MIN_TRAIL_LENGTH_BEFORE_TRIM, POWERUP_COLLECT_RADIUS_CELLS, POWERUP_EDGE_MARGIN_CELLS, POWERUP_EFFECT_DURATION_TICKS, POWERUP_PRUNE_FRACTION, SPEED_RAMP_DECREMENT_MS, SPEED_RAMP_INTERVAL_MS, SPEED_RAMP_MIN_INTERVAL_MS } from '@/games/trap/constants/game'
import { ArenaVariant, Axis, ControlEffect, Direction, GameState, GridCell, GridSize, OrientationMode, Overpass, Places, Player, PlayerEffects, PlayerMap, PlayerState, Portal, PowerupPickup, PowerupType, RoundOutcome, ShieldEffect, SpeedEffect } from '@/games/trap/types'
import { axisOf, isOnOverpass, overpassFootprint, stepKey, trailKeys } from '@/games/trap/utils/overpass'
import { buildArenaObstacles, buildArenaOverpass, buildArenaPortals } from '@/shared/match/arenas'
import { startingStateFor } from '@/shared/match/grid'
import { nearestRider } from '@/shared/match/nearestRider'
import { finishRound, outPlace } from '@/shared/match/places'
import { NO_TURNS, queueTurn, takeTurn, type TurnQueue } from '@/shared/match/turnQueue'
import { TWO_SEATS } from '@/shared/match/types'

const NO_EFFECTS: PlayerEffects = { speed: null, control: null, shield: null }

function createPlayerState(grid: GridSize, player: Player, mode: OrientationMode, color: string, p1OnRight: boolean, seatCount: number): PlayerState {
  const { head, direction } = startingStateFor(player, grid, mode, p1OnRight, seatCount)
  return { trail: [head], direction, ...NO_TURNS, alive: true, color, heldPowerup: null, effects: NO_EFFECTS, crashCell: null }
}

// The grid-cell margin along each edge that falls inside the device's own safe-area inset -
// `insetsPx` is expected to already be zeroed out by the caller (see MatchScreen's own
// extendIntoSafeArea branch) whenever the board ISN'T bleeding under it, since otherwise the
// board's pixel container already stops short of the inset and every cell is already clear of it;
// this function itself stays agnostic of that setting. Ceil'd up to whole cells so a pickup can
// never spawn partially under the notch/Dynamic Island/home-indicator/speaker cutout - better to
// lose a cell of margin than leave one still hidden.
function buildUnsafeAreaCells(grid: GridSize, cellPx: number, insetsPx: { top: number; right: number; bottom: number; left: number }): GridCell[] {
  const marginTop = Math.ceil(insetsPx.top / cellPx)
  const marginBottom = Math.ceil(insetsPx.bottom / cellPx)
  const marginLeft = Math.ceil(insetsPx.left / cellPx)
  const marginRight = Math.ceil(insetsPx.right / cellPx)
  if (marginTop <= 0 && marginBottom <= 0 && marginLeft <= 0 && marginRight <= 0) return []
  const cells: GridCell[] = []
  for (let x = 0; x < grid.cols; x++) {
    for (let y = 0; y < grid.rows; y++) {
      if (x < marginLeft || x >= grid.cols - marginRight || y < marginTop || y >= grid.rows - marginBottom) cells.push({ x, y })
    }
  }
  return cells
}

// `arenaVariant` defaults to 'open' (the original, fully-open rectangle - buildArenaObstacles
// returns [] for it immediately) so every existing call site, including every current test that
// predates arenas, keeps compiling and stays byte-identical in behavior. `safeAreaInsetsPx`
// defaults to all-zero (no margin) for the same reason - see buildUnsafeAreaCells above - and `seats`
// to a round for two.
export function createInitialGameState(width: number, height: number, mode: OrientationMode, colors: PlayerMap<string>, cellPx: number, p1OnRight: boolean, arenaVariant: ArenaVariant = 'open', safeAreaInsetsPx: { top: number; right: number; bottom: number; left: number } = { top: 0, right: 0, bottom: 0, left: 0 }, seats: readonly Player[] = TWO_SEATS): GameState {
  const grid = computeGridSize(width, height, cellPx)
  const seatCount = seats.length
  const players = Object.fromEntries(seats.map((seat) => [seat, createPlayerState(grid, seat, mode, colors[seat]!, p1OnRight, seatCount)])) as PlayerMap<PlayerState>
  return {
    phase: 'onboarding',
    grid,
    seats,
    players,
    out: {},
    outcome: null,
    tick: 0,
    pickups: [],
    obstacles: buildArenaObstacles(arenaVariant, grid, mode, p1OnRight, seatCount),
    portals: buildArenaPortals(arenaVariant, grid, mode, p1OnRight, seatCount),
    overpass: buildArenaOverpass(arenaVariant, grid, mode, p1OnRight, seatCount),
    unsafeCells: buildUnsafeAreaCells(grid, cellPx, safeAreaInsetsPx)
  }
}

export function startPlaying(state: GameState): GameState {
  return state.phase === 'onboarding' ? { ...state, phase: 'playing' } : state
}

// The round's riders still in, in seat order.
export function seatsIn({ seats, players }: GameState): Player[] {
  return seats.filter((seat) => players[seat]!.alive)
}

// Every cell the given trails occupy, plus the round's static arena obstacles. A trail cell on the
// Overpass's crossing is keyed by the level it's on (see utils/overpass.ts's trailKeys), so it blocks
// only riders on that level.
function occupiedBy(trails: readonly GridCell[][], obstacles: readonly GridCell[], overpass: Overpass | null): Set<string> {
  const occupied = new Set<string>()
  for (const trail of trails) {
    for (const key of trailKeys(trail, overpass)) occupied.add(key)
  }
  for (const cell of obstacles) occupied.add(cellKey(cell))
  return occupied
}

// The same for every rider still in - the shared "what's blocked" set both tickGame's own collision
// check and cpuAi.ts's flood-fill scoring read from, built the same way in both places so they can
// never disagree about what counts as occupied. A rider that's out of a party round blocks nothing:
// its trail's cells are free. `obstacles` and `overpass` default to none (an 'open' round has neither).
export function buildOccupiedSet(players: PlayerMap<PlayerState>, obstacles: readonly GridCell[] = [], overpass: Overpass | null = null): Set<string> {
  const riders: PlayerState[] = Object.values(players)
  return occupiedBy(
    riders.filter((rider) => rider.alive).map((rider) => rider.trail),
    obstacles,
    overpass
  )
}

// Symmetric a<->b lookup for the round's portal pair (see types/index.ts's own Portal comment) -
// rebuilt fresh wherever needed rather than cached on GameState, matching the same "always re-
// derive from state" idiom buildOccupiedSet above already uses for `obstacles` (there's at most one
// pair, so this costs nothing to rebuild). Portal cells are deliberately absent from
// buildOccupiedSet's own output - entering one redirects the mover during movement resolution (see
// tickGame below), it never crashes them on its own.
export function buildPortalLookup(portals: Portal[]): Map<string, GridCell> {
  const lookup = new Map<string, GridCell>()
  for (const { a, b } of portals) {
    lookup.set(cellKey(a), b)
    lookup.set(cellKey(b), a)
  }
  return lookup
}

// Queues a turn for the next tick, two deep (the shared queueTurn: a quick second swipe inside one
// tick is taken on the tick after it). Ignored outside 'playing' and for an eliminated player. A
// frozen (Stasis'd) player can still queue turns - it just won't move this tick; tickGame leaves a
// 0-step player's `direction` and queue as they are until they unfreeze, so turns queued across
// several frozen ticks still chain from the real heading and can't compound into an unnoticed 180.
export function applyTurnIntent(state: GameState, player: Player, direction: Direction): GameState {
  if (state.phase !== 'playing') return state
  const p = state.players[player]
  if (!p?.alive) return state
  const turns = queueTurn(p.direction, p, direction)
  return turns ? { ...state, players: { ...state.players, [player]: { ...p, ...turns } } } : state
}

// True on ticks that should trim one cell off the trail's tail, to hold its long-run average
// growth at `growthRate` cells/tick (1 = never trims, i.e. the original behavior). Compares how
// many trims *should* have happened by this tick vs. by the last one, rather than a fixed
// "every Nth tick" cadence, so any rate between 0 and 1 is honored exactly on average - not just
// simple fractions like 1/2 or 1/3. Exported so GameBoard.tsx's own tailProgress can look up the
// real previous/next trim tick from this exact schedule instead of a separately-derived formula
// that could drift out of sync with it - see tailProgress's own comment for why that drift used
// to be a real, visible bug.
export function shouldTrimTrailAt(tick: number, growthRate: number): boolean {
  if (growthRate >= 1) return false
  const trimsDueBefore = Math.floor((tick - 1) * (1 - growthRate))
  const trimsDueNow = Math.floor(tick * (1 - growthRate))
  return trimsDueNow > trimsDueBefore
}

// Slices `count` cells off the front (oldest end), clamped so the head is never removed - shared
// by the periodic trailSpeedTier trim above, Prune's instant multi-cell application (see
// applyActivation), and Shield's break-through trim (see trimTrailAtCell) below.
function trimTrailFront(trail: GridCell[], count: number): GridCell[] {
  const maxRemovable = trail.length - 1
  return trail.slice(Math.min(count, maxRemovable))
}

// Shield's break-through variant: destroys everything at-or-behind the cell the trail takes up
// under `key` (the point a shielded player just punched through; a stepKey, so on the Overpass it's
// the trail's cell on that level, not the other), keeping only the newer portion - clamped, via
// trimTrailFront, so the trail's own current head always survives even if that cell happens to be
// it (e.g. a shielded player passing through the exact cell the trail's owner currently occupies).
function trimTrailAtKey(trail: GridCell[], key: string, overpass: Overpass | null): GridCell[] {
  const index = trailKeys(trail, overpass).indexOf(key)
  if (index === -1) return trail
  return trimTrailFront(trail, index + 1)
}

// Whose trail currently takes up `key`, if any rider's does - used only once a Shield has got a rider
// into a taken cell, to decide which trail trimTrailAtKey above should apply to. A key only ever belongs
// to one trail at a time (the collision rules prevent two trails from double-occupying it), but where a
// Shield rode through the cell another rider's head was on: then it's the first in seat order.
function ownerOf(key: string, riders: readonly Ride[], overpass: Overpass | null): Ride | null {
  return riders.find(({ trail }) => trailKeys(trail, overpass).includes(key)) ?? null
}

// Deterministic id - a spawn tick + cell pair is already unique for a single spawn event, so no
// uuid/Date.now() is needed (this file stays pure/I-O-free).
function pickupId(tick: number, cell: GridCell): string {
  return `pu-${tick}-${cell.x}-${cell.y}`
}

// Where a box can't land: one byte a cell, 1 for taken. A box's full collection footprint - its own
// cell plus every neighbor within POWERUP_COLLECT_RADIUS_CELLS - must be clear of any trail, not just
// its own cell, so a player can actually approach it from an open direction rather than finding part
// of that footprint boxed in behind a wall of trail. So each occupied cell takes every cell within that
// radius of it (the grid edge doesn't: a footprint spilling off the board there is fine, since there's
// no trail to be unreachable behind). A portal cell is never itself in `occupied` (see
// buildPortalLookup's own comment), and a crossing cell is keyed by level there (see buildOccupiedSet),
// so without taking those too a pickup could land on a portal mouth or on the bridge: the crossing plus
// a ring around it (overpassFootprint), so a box never hangs over the bridge's edge either. And the
// device's safe-area margin (`unsafeCells`, see buildUnsafeAreaCells): still fully traversable board,
// just not somewhere a pickup should ever land.
//
// Marked out from what's taken rather than asked of every cell on the board: checking each cell's nine
// neighbors by string key held the JS thread for a quarter of a second on an LG Stylo 6, each time a
// box was due.
function cellsNoPickup(grid: GridSize, occupied: readonly ReadonlySet<string>[], portalLookup: ReadonlyMap<string, GridCell>, overpass: Overpass | null, unsafeCells: readonly GridCell[]): Uint8Array {
  const { cols, rows } = grid
  const taken = new Uint8Array(cols * rows)
  const take = (x: number, y: number, radius: number) => {
    for (let ty = Math.max(0, y - radius); ty <= Math.min(rows - 1, y + radius); ty++) {
      for (let tx = Math.max(0, x - radius); tx <= Math.min(cols - 1, x + radius); tx++) taken[ty * cols + tx] = 1
    }
  }
  const takeKey = (key: string, radius: number) => {
    const comma = key.indexOf(',')
    take(Number(key.slice(0, comma)), Number(key.slice(comma + 1)), radius)
  }
  for (const keys of occupied) {
    // A crossing cell's key carries its level; the cell is inside the crossing's footprint.
    for (const key of keys) if (!key.includes('|')) takeKey(key, POWERUP_COLLECT_RADIUS_CELLS)
  }
  for (const key of portalLookup.keys()) takeKey(key, 0)
  for (const key of overpassFootprint(overpass, POWERUP_COLLECT_RADIUS_CELLS)) takeKey(key, 0)
  for (const { x, y } of unsafeCells) take(x, y, 0)
  return taken
}

// A cell for a new box, or null when nowhere is clear. Only ever called with an empty `pickups` (see
// maybeSpawnPickup's own guard), so there's no "avoid the other live pickup's cell" case to account for
// here. The outer POWERUP_EDGE_MARGIN_CELLS along every edge are skipped too, where the glyph would hang
// over the wall.
function pickRandomEmptyCell(grid: GridSize, taken: Uint8Array, random: () => number): GridCell | null {
  const m = POWERUP_EDGE_MARGIN_CELLS
  const clear: number[] = []
  for (let x = m; x < grid.cols - m; x++) {
    for (let y = m; y < grid.rows - m; y++) {
      const index = y * grid.cols + x
      if (taken[index] === 0) clear.push(index)
    }
  }
  if (clear.length === 0) return null
  const index = clear[Math.floor(random() * clear.length)]
  const x = index % grid.cols
  return { x, y: (index - x) / grid.cols }
}

// Exactly one pickup on the board at a time, like a single apple in Snake - the instant it's
// collected (or none has spawned yet this round) a replacement appears immediately, on the very
// next tick, with no interval/cooldown to wait out. `occupied` here should already reflect every
// cell committed this tick (what was taken as it began, and tickGame's own `laid`) so a pickup never spawns under a
// cycle that just moved there. `enabledPowerups` is the per-round selection from Settings - an
// empty list (the "powerups off" case, see Settings' own comment) means this never spawns
// anything at all.
function maybeSpawnPickup(state: GameState, tick: number, pickups: PowerupPickup[], occupied: readonly ReadonlySet<string>[], enabledPowerups: PowerupType[], random: () => number, portalLookup: ReadonlyMap<string, GridCell>): PowerupPickup[] {
  if (enabledPowerups.length === 0) return pickups
  if (pickups.length > 0) return pickups
  const cell = pickRandomEmptyCell(state.grid, cellsNoPickup(state.grid, occupied, portalLookup, state.overpass, state.unsafeCells), random)
  if (!cell) return pickups
  const type = enabledPowerups[Math.floor(random() * enabledPowerups.length)]
  return [...pickups, { id: pickupId(tick, cell), type, cell }]
}

// Activation-side counterpart to applyTurnIntent - the single choke point a held powerup's effect
// goes through, for a human's tap or the CPU's own decision (see cpuAi.ts's playCpus).
// Clears the activating player's single-slot inventory in every branch. Same-axis effects replace
// rather than stack (see PlayerEffects) - assigning `effects.speed`/`.control`/`.shield` directly
// overwrites whatever was already there with a fresh expiresAtTick, which is what lets, say, a
// well-timed Overdrive shrug off an incoming Overclock's own timer with no special-casing.
export function applyActivation(state: GameState, player: Player): GameState {
  if (state.phase !== 'playing') return state
  const p = state.players[player]
  if (!p?.alive) return state
  if (!p.heldPowerup) return state

  // Who one aimed at the opponent hits: the other rider, or in a party the nearest still in.
  const opponent = nearestRider(player, seatsIn(state), (seat) => state.players[seat]!.trail.at(-1)!)
  if (opponent === null) return state
  const opp = state.players[opponent]!
  const type = p.heldPowerup
  const tick = state.tick

  if (type === 'prune') {
    // Offensive, like Hack/Overclock/Stasis below - severs a chunk off the opponent's own trail,
    // proportional to its current length (not a fixed cell count) so it stays a meaningful punish
    // no matter how long the round has run.
    const trimmed = trimTrailFront(opp.trail, Math.floor(opp.trail.length * POWERUP_PRUNE_FRACTION))
    return { ...state, players: { ...state.players, [player]: { ...p, heldPowerup: null }, [opponent]: { ...opp, trail: trimmed } } }
  }

  if (type === 'overdrive') {
    const speed: SpeedEffect = { type: 'overdrive', multiplier: 2, expiresAtTick: tick + POWERUP_EFFECT_DURATION_TICKS.overdrive }
    return { ...state, players: { ...state.players, [player]: { ...p, heldPowerup: null, effects: { ...p.effects, speed } } } }
  }

  if (type === 'stasis') {
    // Offensive, like Hack/Overclock below - freezing yourself is a punishment, not a boon, so
    // Stasis (unlike Overdrive) always targets the opponent: pin them in place for the duration so
    // the activator can box them into a trap.
    const speed: SpeedEffect = { type: 'stasis', multiplier: 0, expiresAtTick: tick + POWERUP_EFFECT_DURATION_TICKS.stasis }
    return { ...state, players: { ...state.players, [player]: { ...p, heldPowerup: null }, [opponent]: { ...opp, effects: { ...opp.effects, speed } } } }
  }

  if (type === 'shield') {
    const shield: ShieldEffect = { expiresAtTick: tick + POWERUP_EFFECT_DURATION_TICKS.shield }
    return { ...state, players: { ...state.players, [player]: { ...p, heldPowerup: null, effects: { ...p.effects, shield } } } }
  }

  if (type === 'hack') {
    const control: ControlEffect = { type: 'hack', expiresAtTick: tick + POWERUP_EFFECT_DURATION_TICKS.hack }
    return { ...state, players: { ...state.players, [player]: { ...p, heldPowerup: null }, [opponent]: { ...opp, effects: { ...opp.effects, control } } } }
  }

  // type === 'overclock'
  const speed: SpeedEffect = { type: 'overclock', multiplier: 2, expiresAtTick: tick + POWERUP_EFFECT_DURATION_TICKS.overclock }
  return { ...state, players: { ...state.players, [player]: { ...p, heldPowerup: null }, [opponent]: { ...opp, effects: { ...opp.effects, speed } } } }
}

// How many grid cells a player advances THIS tick, from their current speed effect - Stasis's 0
// isn't a lookup miss, it's "skip movement entirely," so it's checked first and explicitly.
// Exported so cpuAi.ts's own survival scoring can walk the same number of cells ahead for itself
// when boosted, rather than a second, potentially-drifting copy of this same 3-line rule.
export function stepsFor(effects: PlayerEffects): number {
  if (effects.speed?.multiplier === 0) return 0
  if (effects.speed?.multiplier === 2) return 2
  return 1
}

// A rider's turn queue after a tick: moved up (takeTurn) when it stepped and took its turn; as it
// was otherwise (frozen, or held straight on the Overpass).
function nextTurns(p: PlayerState, tookTurn: boolean): TurnQueue {
  return tookTurn ? takeTurn(p) : { pendingDirection: p.pendingDirection, queuedDirection: p.queuedDirection }
}

// A rider still in as a tick plays it out.
interface Ride {
  seat: Player
  // As it was when the tick began.
  rider: PlayerState
  // Nobody turns on the Overpass's crossing: a rider whose head is on it keeps going straight, and a
  // turn it queued there stays queued until it's off.
  held: boolean
  direction: Direction
  axis: Axis
  // How many cells it rides this tick, and whether its Shield covers it.
  steps: number
  shielded: boolean
  trail: GridCell[]
  heldPowerup: PowerupType | null
  // The sub-step being played: where it's going, null once it has used up its steps, and what that's
  // checked and laid under (its cell, or on the Overpass its cell on the level it's riding).
  next: GridCell | null
  key: string
  // Where it crashed this tick.
  crashCell: GridCell | null
}

function startRide(seat: Player, rider: PlayerState, tick: number, overpass: Overpass | null): Ride {
  const held = isOnOverpass(rider.trail[rider.trail.length - 1], overpass)
  const direction = held ? rider.direction : (rider.pendingDirection ?? rider.direction)
  const { shield } = rider.effects
  return { seat, rider, held, direction, axis: axisOf(direction), steps: stepsFor(rider.effects), shielded: shield !== null && tick <= shield.expiresAtTick, trail: rider.trail, heldPowerup: rider.heldPowerup, next: null, key: '', crashCell: null }
}

// Where a rider's next step takes it. A step off the edge of a board whose edges wrap comes in at the
// opposite one, and a step onto a portal's entrance comes out at its exit (a wrapped one too). Every
// check in tickGame is of where the step ends up, so an already-occupied exit crashes like any blocked
// move, two riders landing on one exit is an ordinary head-on, and a portal cell can never itself be in
// a trail (see buildPortalLookup's own comment), so it's never "used up" by a prior crossing.
function destination({ trail, direction }: Ride, grid: GridSize, portalLookup: ReadonlyMap<string, GridCell>, wrapEdges: boolean): GridCell {
  let next = stepCell(trail[trail.length - 1], direction)
  if (wrapEdges && !isInBounds(next, grid)) next = wrapCell(next, grid)
  return portalLookup.get(cellKey(next)) ?? next
}

// Whether a rider crashes on the sub-step every rider in `riding` is about to take.
function crashes(ride: Ride, riding: readonly Ride[], grid: GridSize, isTaken: (key: string) => boolean): boolean {
  const { next, key, shielded } = ride
  if (next === null) return false
  if (!isInBounds(next, grid)) return true
  // Others moving into the same cell on the same sub-step - a head-on collision for all of them, but
  // for a lone shielded rider among them: it wins the head-on outright (a real, if rare, "clutch"
  // moment), where two shielded riders crash like any. Not on the Overpass when one goes over and the
  // other under: same cell, different keys.
  const into = riding.filter((other) => other !== ride && other.next !== null && other.key === key)
  if (into.length > 0) return !shielded || into.some((other) => other.shielded)
  // A Shield rides through trails and walls (see the breaks in tickGame). It's never used up by what it
  // saves a rider from, here or in a head-on: it lasts its full time (Jay and the kids, 2026-11-04).
  return isTaken(key) && !shielded
}

// The trail of a rider that crashed on the sub-step just checked, or that the round ended on: on to the
// cell it was heading into, so the rider visibly reaches whatever it hit. A crash off the board can't
// do that, since that cell doesn't exist on the grid to render, and a rider that had already used up its
// steps wasn't going anywhere.
function trailAtEnd({ trail, next }: Ride, grid: GridSize): GridCell[] {
  return next !== null && isInBounds(next, grid) ? [...trail, next] : trail
}

// How a round ends between the riders still in on its last tick: whoever of them is left wins it, or
// it's a draw between everyone that crashed. A party's carries the place everyone took, the ones that
// went out before included.
function outcomeOf(rides: readonly Ride[], state: GameState): RoundOutcome {
  const left = rides.filter((ride) => ride.crashCell === null).map((ride) => ride.seat)
  const crashed = rides.filter((ride) => ride.crashCell !== null).map((ride) => ride.seat)
  if (state.seats.length > 2) return finishRound(left.length > 0 ? [left, crashed] : [crashed], state.out)
  return left.length > 0 ? { type: 'win', winner: left[0] } : { type: 'draw' }
}

// Advances the round exactly one tick, in 1 or 2 sub-steps per rider depending on any active
// speed effect (Overdrive/Overclock cover 2 cells this call; Stasis covers 0). Each rider still
// resolves exactly one queued direction for the whole tick - a boosted rider just covers 2 cells
// in it, not two independent turns. Sub-steps are checked one at a time (rather than computing
// every rider's full 2-cell path up front) so a mid-tick crash - including one rider's second
// step crossing where any rider just landed on the first - is caught exactly when it happens,
// against what was occupied plus every cell committed earlier this same tick.
//
// A crash ends a round for two. In a party it puts the rider out and the rest ride on, its trail's cells
// free from the next sub-step, until one is left (or the last of them crash together): everyone that
// went out on one tick did so together, and shares a place.
//
// `occupied` defaults to a fresh build from `state.players` (correct for every existing call
// site/test), but a caller that's already built one from this same state can pass it in to skip
// rebuilding it a second time on the same tick (see cpuAi.ts's playCpus, which hands on what its CPUs
// decided on). `trailSpeedRate` defaults to 1 (the original
// behavior). `enabledPowerups`/`random` default to []/Math.random so every existing call site and
// test - which never pass them - sees byte-identical behavior to before powerups existed. An empty
// `enabledPowerups` is what "powerups off" actually means (see Settings' own comment) - there's
// no separate boolean gate. `portalLookup` defaults to a fresh build from `state.portals` (empty
// for every arena but 'portals'), same "rebuild by default, or pass an already-built one" shape as
// `occupied` itself. On the Overpass, a step's collision key is its level's (see utils/overpass.ts),
// and a rider whose head is on the crossing goes straight: its queued turn waits until it's off.
// `wrapEdges` defaults to false (the original behavior - an off-grid step always crashes) so every
// existing call site/test stays unaffected.
export function tickGame(state: GameState, occupied: ReadonlySet<string> = buildOccupiedSet(state.players, state.obstacles, state.overpass), trailSpeedRate: number = 1, enabledPowerups: PowerupType[] = [], random: () => number = Math.random, portalLookup: ReadonlyMap<string, GridCell> = buildPortalLookup(state.portals), wrapEdges: boolean = false): GameState {
  if (state.phase !== 'playing') return state

  const { grid, overpass } = state
  const tick = state.tick + 1
  const rides = seatsIn(state).map((seat) => startRide(seat, state.players[seat]!, tick, overpass))
  const maxSteps = Math.max(...rides.map((ride) => ride.steps))

  // The ones that haven't crashed this tick.
  let riding = rides
  let pickups = state.pickups
  // What's taken, and what's been laid so far this tick on top of it: a set of its own, since copying
  // every occupied key to add two was a good part of a tick.
  let taken = occupied
  let laid = new Set<string>()
  const isTaken = (key: string) => taken.has(key) || laid.has(key)
  let over = false

  for (let step = 1; step <= maxSteps && !over; step++) {
    for (const ride of riding) {
      ride.next = step <= ride.steps ? destination(ride, grid, portalLookup, wrapEdges) : null
      ride.key = ride.next === null ? '' : stepKey(ride.next, ride.axis, overpass)
    }

    const crashed = riding.filter((ride) => crashes(ride, riding, grid, isTaken))
    over = crashed.length > 0 && riding.length - crashed.length <= 1
    if (crashed.length > 0) {
      for (const ride of over ? riding : crashed) ride.trail = trailAtEnd(ride, grid)
      for (const ride of crashed) ride.crashCell = ride.next
      riding = riding.filter((ride) => ride.crashCell === null)
      if (over) break
    }

    // Shield breaks - destroy the broken trail back to (not including) the break point, before
    // committing this sub-step's moves, every time the shielded rider hits one while the shield lasts.
    // An arena wall or pillar isn't anyone's trail, so the rider just rides through it, and neither is
    // one whose rider has just crashed. Applied by CELL, not a precomputed index, so two shielded breaks
    // landing on the same trail in the same sub-step (a rare but possible edge case) compose
    // correctly regardless of order - each lookup re-finds its own cell in whatever the trail
    // currently is, rather than risking a stale index into an already-shortened array.
    for (const ride of riding) {
      if (ride.next === null || !isTaken(ride.key)) continue
      const owner = ownerOf(ride.key, riding, overpass)
      if (owner) owner.trail = trimTrailAtKey(owner.trail, ride.key, overpass)
    }

    for (const ride of riding) {
      if (ride.next === null) continue
      ride.trail = [...ride.trail, ride.next]
      laid.add(ride.key)
    }

    // Pickup collection - per sub-step, so a boosted player can't glide past a pickup on an
    // intermediate cell without collecting it. Any cell within POWERUP_COLLECT_RADIUS_CELLS of the
    // pickup's own counts, not just its exact cell - matching the glyph's own rendered footprint,
    // which visually spans past a single cell (see powerupPickupRadiusPx). Collecting always
    // REPLACES whatever's currently held, rather than no-op'ing while already holding something -
    // there's only ever one held slot, so grabbing a new pickup is a deliberate swap. In seat order
    // rather than needing an explicit tie-break: two players within radius of the SAME pickup in the
    // same sub-step is possible without a head-on (unlike an exact-cell match), but whichever is
    // checked first removes it from `pickups` before the next one's own check runs, so at most one of
    // them ever collects it.
    if (enabledPowerups.length > 0) {
      for (const ride of riding) {
        const { next } = ride
        if (next === null) continue
        const found = pickups.find((pu) => Math.abs(pu.cell.x - next.x) <= POWERUP_COLLECT_RADIUS_CELLS && Math.abs(pu.cell.y - next.y) <= POWERUP_COLLECT_RADIUS_CELLS)
        if (!found) continue
        ride.heldPowerup = found.type
        pickups = pickups.filter((pu) => pu.id !== found.id)
      }
    }

    // What the riders that just went out were riding is free from here on.
    if (crashed.length > 0) {
      taken = occupiedBy(
        riding.map((ride) => ride.trail),
        state.obstacles,
        overpass
      )
      laid = new Set()
    }
  }

  const players = { ...state.players }
  if (over) {
    for (const { seat, rider, trail, heldPowerup, crashCell } of rides) players[seat] = { ...rider, trail, alive: crashCell === null, ...NO_TURNS, heldPowerup, crashCell }
    return { ...state, phase: 'roundOver', outcome: outcomeOf(rides, state), tick, pickups, players }
  }

  // Periodic trailSpeedTier trim - gated per-player on whether that player actually moved this
  // tick (a Stasis'd, 0-step player's trail is fully frozen: no append, no trim, for the duration)
  // and on having grown past MIN_TRAIL_LENGTH_BEFORE_TRIM - every tier just grows like 'off'
  // until then, so a round doesn't start trimming a trail that's barely begun.
  if (shouldTrimTrailAt(tick, trailSpeedRate)) {
    for (const ride of riding) {
      if (ride.steps > 0 && ride.trail.length > MIN_TRAIL_LENGTH_BEFORE_TRIM) ride.trail = trimTrailFront(ride.trail, 1)
    }
  }

  const spawnedPickups = maybeSpawnPickup(state, tick, pickups, [taken, laid], enabledPowerups, random, portalLookup)

  // Effect expiry - cleared once `tick` has fully consumed the effect's own expiresAtTick.
  const expire = (effects: PlayerEffects): PlayerEffects => ({
    speed: effects.speed && tick >= effects.speed.expiresAtTick ? null : effects.speed,
    control: effects.control && tick >= effects.control.expiresAtTick ? null : effects.control,
    shield: effects.shield && tick >= effects.shield.expiresAtTick ? null : effects.shield
  })

  // `direction` only resolves from the ride's (and the turn queue only moves up, see nextTurns)
  // on a tick where that player actually stepped. A 0-step (Stasis'd) player keeps their pre-freeze
  // `direction` and their still-unresolved turns untouched - see applyTurnIntent's own comment for
  // why that pin matters (it's what stops turns queued across separate frozen ticks from
  // compounding into an unnoticed 180°). A rider held straight on the Overpass keeps its queued
  // turns too.
  for (const { seat, rider, steps, held, direction, trail, heldPowerup } of riding) {
    players[seat] = { ...rider, trail, direction: steps > 0 ? direction : rider.direction, ...nextTurns(rider, steps > 0 && !held), heldPowerup, effects: expire(rider.effects) }
  }

  // A party's riders that went out this tick: nothing queued, held or in force any more, only the crash
  // the board draws.
  const crashed = rides.filter((ride) => ride.crashCell !== null)
  for (const { seat, rider, trail, crashCell } of crashed) players[seat] = { ...rider, trail, alive: false, ...NO_TURNS, heldPowerup: null, effects: NO_EFFECTS, crashCell }
  const out: Places = crashed.length === 0 ? state.out : { ...state.out, ...Object.fromEntries(crashed.map(({ seat }) => [seat, outPlace(riding.length)])) }

  return { ...state, tick, pickups: spawnedPickups, players, out }
}

// A party's round with CPUs in it is over once its last person is out, so nobody has to watch the CPUs
// finish it: the riders left, CPUs all and two or more of them (tickGame ends it for one), share first
// place. Called with the round as a tick began and as it left it. As after tickGame's own last tick, the
// seats that went out on it aren't in `out`: their places are the outcome's.
export function endWithoutPeople(before: GameState, after: GameState, people: readonly Player[]): GameState {
  if (after.phase !== 'playing' || after.seats.length === 2 || people.some((seat) => after.players[seat]!.alive)) return after
  return { ...after, phase: 'roundOver', outcome: finishRound([seatsIn(after)], after.out), out: before.out }
}

// Effective ms-per-grid-step at a given point in round time. Ramping is layered on top of the
// selected base tier rather than replacing it, so 'fast' + ramp reaches the floor sooner than
// 'slow' + ramp does. decrementMs/minIntervalMs default to the reference (medium grid-size tier)
// constants - a caller at a different tier passes its own scaleMsForCellPx'd values (see
// useGameState.ts) so the ramp scales consistently with the rest of the tick timing.
export function computeTickIntervalMs(baseIntervalMs: number, elapsedMs: number, rampEnabled: boolean, decrementMs: number = SPEED_RAMP_DECREMENT_MS, minIntervalMs: number = SPEED_RAMP_MIN_INTERVAL_MS): number {
  if (!rampEnabled) return baseIntervalMs
  const steps = Math.floor(elapsedMs / SPEED_RAMP_INTERVAL_MS)
  return Math.max(minIntervalMs, baseIntervalMs - steps * decrementMs)
}
