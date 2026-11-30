import { cellKey, computeGridSize, isInBounds, stepCell, wrapCell } from '@tastic/grid'

import { MIN_TRAIL_LENGTH_BEFORE_TRIM, POWERUP_COLLECT_RADIUS_CELLS, POWERUP_EDGE_MARGIN_CELLS, POWERUP_EFFECT_DURATION_TICKS, POWERUP_PRUNE_FRACTION, SPEED_RAMP_DECREMENT_MS, SPEED_RAMP_INTERVAL_MS, SPEED_RAMP_MIN_INTERVAL_MS } from '@/games/trap/constants/game'
import { ArenaVariant, ControlEffect, Direction, GameState, GridCell, GridSize, OrientationMode, Overpass, Player, PlayerEffects, PlayerState, Portal, PowerupPickup, PowerupType, RoundOutcome, ShieldEffect, SpeedEffect } from '@/games/trap/types'
import { axisOf, isOnOverpass, overpassFootprint, stepKey, trailKeys } from '@/games/trap/utils/overpass'
import { buildArenaObstacles, buildArenaOverpass, buildArenaPortals } from '@/shared/match/arenas'
import { startingStateFor } from '@/shared/match/grid'
import { NO_TURNS, queueTurn, takeTurn, type TurnQueue } from '@/shared/match/turnQueue'

function createPlayerState(grid: GridSize, player: Player, mode: OrientationMode, color: string, p1OnRight: boolean): PlayerState {
  const { head, direction } = startingStateFor(player, grid, mode, p1OnRight)
  return { trail: [head], direction, ...NO_TURNS, alive: true, color, heldPowerup: null, effects: { speed: null, control: null, shield: null }, crashCell: null }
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
// defaults to all-zero (no margin) for the same reason - see buildUnsafeAreaCells above.
export function createInitialGameState(width: number, height: number, mode: OrientationMode, colors: Record<Player, string>, cellPx: number, p1OnRight: boolean, arenaVariant: ArenaVariant = 'open', safeAreaInsetsPx: { top: number; right: number; bottom: number; left: number } = { top: 0, right: 0, bottom: 0, left: 0 }): GameState {
  const grid = computeGridSize(width, height, cellPx)
  return {
    phase: 'onboarding',
    grid,
    players: {
      1: createPlayerState(grid, 1, mode, colors[1], p1OnRight),
      2: createPlayerState(grid, 2, mode, colors[2], p1OnRight)
    },
    outcome: null,
    tick: 0,
    pickups: [],
    obstacles: buildArenaObstacles(arenaVariant, grid, mode, p1OnRight),
    portals: buildArenaPortals(arenaVariant, grid, mode, p1OnRight),
    overpass: buildArenaOverpass(arenaVariant, grid, mode, p1OnRight),
    unsafeCells: buildUnsafeAreaCells(grid, cellPx, safeAreaInsetsPx)
  }
}

export function startPlaying(state: GameState): GameState {
  return state.phase === 'onboarding' ? { ...state, phase: 'playing' } : state
}

// Every cell either player's trail currently occupies, plus the round's static arena obstacles -
// the shared "what's blocked" set both tickGame's own collision check and cpuAi.ts's flood-fill
// scoring read from, built the same way in both places so they can never disagree about what
// counts as occupied. `obstacles` defaults to [] so any existing call site/test that only ever
// passed `players` keeps compiling and behaves exactly as before (an 'open' round has none anyway).
// A trail cell on the Overpass's crossing is keyed by the level it's on (see utils/overpass.ts's
// trailKeys), so it blocks only riders on that level; `overpass` defaults to none.
export function buildOccupiedSet(players: Record<Player, PlayerState>, obstacles: GridCell[] = [], overpass: Overpass | null = null): Set<string> {
  const occupied = new Set<string>()
  for (const key of trailKeys(players[1].trail, overpass)) occupied.add(key)
  for (const key of trailKeys(players[2].trail, overpass)) occupied.add(key)
  for (const cell of obstacles) occupied.add(cellKey(cell))
  return occupied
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
  if (!p.alive) return state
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

// Which trail (if either) currently takes up `key` - used only once a Shield negation has already
// confirmed it's occupied, to decide which trail trimTrailAtKey above should apply to. A key can
// only ever belong to one trail at a time (the collision rules that already exist prevent both
// trails from ever double-occupying it), so this is an either/or, never both.
function locateOccupyingTrail(key: string, trail1: GridCell[], trail2: GridCell[], overpass: Overpass | null): Player | null {
  if (trailKeys(trail1, overpass).includes(key)) return 1
  if (trailKeys(trail2, overpass).includes(key)) return 2
  return null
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
// goes through, for a human's tap or the CPU's own decision (see cpuAi.ts's applyCpuActivation).
// Clears the activating player's single-slot inventory in every branch. Same-axis effects replace
// rather than stack (see PlayerEffects) - assigning `effects.speed`/`.control`/`.shield` directly
// overwrites whatever was already there with a fresh expiresAtTick, which is what lets, say, a
// well-timed Overdrive shrug off an incoming Overclock's own timer with no special-casing.
export function applyActivation(state: GameState, player: Player): GameState {
  if (state.phase !== 'playing') return state
  const p = state.players[player]
  if (!p.alive) return state
  if (!p.heldPowerup) return state

  const opponent: Player = player === 1 ? 2 : 1
  const opp = state.players[opponent]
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

// Advances the round exactly one tick, in 1 or 2 sub-steps per player depending on any active
// speed effect (Overdrive/Overclock cover 2 cells this call; Stasis covers 0). Each player still
// resolves exactly one queued direction for the whole tick - a boosted player just covers 2 cells
// in it, not two independent turns. Sub-steps are checked one at a time (rather than computing
// both players' full 2-cell paths up front) so a mid-tick crash - including one player's second
// step crossing where either player just landed on the first - is caught exactly when it happens,
// against what was occupied plus every cell committed earlier this same tick.
//
// `occupied` defaults to a fresh build from `state.players` (correct for every existing call
// site/test), but a caller that's already built one from this same state can pass it in to skip
// rebuilding it a second time on the same tick (see useGameState.ts, which also feeds
// applyCpuTurn/applyCpuActivation from it). `trailSpeedRate` defaults to 1 (the original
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

  const { grid } = state
  const p1 = state.players[1]
  const p2 = state.players[2]
  const overpass = state.overpass
  // Nobody turns on the Overpass's crossing: a rider whose head is on it keeps going straight, and a
  // turn it queued there stays queued until it's off (pendingDirection is kept below).
  const held1 = isOnOverpass(p1.trail[p1.trail.length - 1], overpass)
  const held2 = isOnOverpass(p2.trail[p2.trail.length - 1], overpass)

  const dir1 = held1 ? p1.direction : (p1.pendingDirection ?? p1.direction)
  const dir2 = held2 ? p2.direction : (p2.pendingDirection ?? p2.direction)
  const axis1 = axisOf(dir1)
  const axis2 = axisOf(dir2)

  const tick = state.tick + 1

  const steps1 = stepsFor(p1.effects)
  const steps2 = stepsFor(p2.effects)
  const maxSteps = Math.max(steps1, steps2)

  let trail1 = p1.trail
  let trail2 = p2.trail
  let heldPowerup1 = p1.heldPowerup
  let heldPowerup2 = p2.heldPowerup
  const effects1 = p1.effects
  const effects2 = p2.effects
  let pickups = state.pickups
  // What's been laid so far this tick, on top of `occupied`: a set of its own, since copying every
  // occupied key to add two was a good part of a tick.
  const laid = new Set<string>()
  const isTaken = (key: string) => occupied.has(key) || laid.has(key)

  let crash1 = false
  let crash2 = false
  let crashNext1: GridCell | null = null
  let crashNext2: GridCell | null = null
  let crashOob1 = false
  let crashOob2 = false

  for (let step = 1; step <= maxSteps; step++) {
    const stepping1 = step <= steps1
    const stepping2 = step <= steps2

    const head1 = trail1[trail1.length - 1]
    const head2 = trail2[trail2.length - 1]
    // `let`, not `const` - a step landing on a portal cell is immediately redirected to its paired
    // exit, right here, before any check below ever sees the raw stepCell destination. Every
    // downstream check (headOn, oob, rawHit, the trail append) already reads next1/next2 by name,
    // so this one redirect is the entire integration point: an already-occupied exit crashes like
    // any blocked move, two players landing on the same exit is an ordinary head-on, and a portal
    // cell can never itself appear in a trail (see buildPortalLookup's own comment) so it's never
    // "used up" by a prior crossing.
    let next1 = stepping1 ? stepCell(head1, dir1) : null
    let next2 = stepping2 ? stepCell(head2, dir2) : null
    // Wrap-mode redirect - same "rewrite next before any check sees it" integration point as the
    // portal redirect just below, applied first: an off-grid destination re-enters from the
    // opposite edge, so oob1/oob2 below come out false and this step proceeds like any ordinary
    // in-bounds move, including still chaining into a portal if the wrapped-onto cell is one.
    if (wrapEdges && next1 && !isInBounds(next1, grid)) next1 = wrapCell(next1, grid)
    if (wrapEdges && next2 && !isInBounds(next2, grid)) next2 = wrapCell(next2, grid)
    if (next1 && portalLookup.has(cellKey(next1))) next1 = portalLookup.get(cellKey(next1))!
    if (next2 && portalLookup.has(cellKey(next2))) next2 = portalLookup.get(cellKey(next2))!

    // What each step is checked and laid under: its cell, or on the Overpass its cell on the level
    // it's riding (see utils/overpass.ts).
    const key1 = stepping1 ? stepKey(next1!, axis1, overpass) : ''
    const key2 = stepping2 ? stepKey(next2!, axis2, overpass) : ''
    // Both cycles moving into the same cell on the same sub-step - a head-on collision. Not on the
    // Overpass when one goes over and the other under: same cell, different keys.
    const headOn = stepping1 && stepping2 && key1 === key2
    const oob1 = stepping1 && !isInBounds(next1!, grid)
    const oob2 = stepping2 && !isInBounds(next2!, grid)

    const rawHit1 = stepping1 && !headOn && !oob1 && isTaken(key1)
    const rawHit2 = stepping2 && !headOn && !oob2 && isTaken(key2)

    const shield1Active = effects1.shield !== null && tick <= effects1.shield.expiresAtTick
    const shield2Active = effects2.shield !== null && tick <= effects2.shield.expiresAtTick

    // A head-on is negated for a player only when THEY'RE shielded and the other one ISN'T - an
    // exactly-one-sided shield wins the head-on outright (a real, if rare, "clutch" moment) rather
    // than the usual mutual crash/draw; both or neither shielded stays an ordinary head-on for
    // both. The shield is never used up by what it saves you from, here or in a break below: it
    // lasts its full time (Jay and the kids, 2026-11-04).
    const headOnSurvives1 = headOn && shield1Active && !shield2Active
    const headOnSurvives2 = headOn && shield2Active && !shield1Active

    const wallNegated1 = rawHit1 && shield1Active
    const wallNegated2 = rawHit2 && shield2Active

    const stepCrash1 = stepping1 && ((headOn && !headOnSurvives1) || oob1 || (rawHit1 && !wallNegated1))
    const stepCrash2 = stepping2 && ((headOn && !headOnSurvives2) || oob2 || (rawHit2 && !wallNegated2))

    if (stepCrash1 || stepCrash2) {
      crash1 = stepCrash1
      crash2 = stepCrash2
      crashNext1 = next1
      crashNext2 = next2
      crashOob1 = oob1
      crashOob2 = oob2
      break
    }

    // Shield breaks (wall case - see above for head-on) - destroy the broken trail back to (not
    // including) the break point, before committing this sub-step's moves, every time the shielded
    // rider hits one while the shield lasts. An arena wall or pillar isn't anyone's trail, so the
    // rider just rides through it. Applied by CELL, not a precomputed index, so two shielded breaks
    // landing on the same trail in the same sub-step (a rare but possible edge case) compose
    // correctly regardless of order - each lookup re-finds its own cell in whatever the trail
    // currently is, rather than risking a stale index into an already-shortened array.
    if (wallNegated1) {
      const owner = locateOccupyingTrail(key1, trail1, trail2, overpass)
      if (owner === 1) trail1 = trimTrailAtKey(trail1, key1, overpass)
      else if (owner === 2) trail2 = trimTrailAtKey(trail2, key1, overpass)
    }
    if (wallNegated2) {
      const owner = locateOccupyingTrail(key2, trail1, trail2, overpass)
      if (owner === 1) trail1 = trimTrailAtKey(trail1, key2, overpass)
      else if (owner === 2) trail2 = trimTrailAtKey(trail2, key2, overpass)
    }

    if (stepping1) {
      trail1 = [...trail1, next1!]
      laid.add(key1)
    }
    if (stepping2) {
      trail2 = [...trail2, next2!]
      laid.add(key2)
    }

    // Pickup collection - per sub-step, so a boosted player can't glide past a pickup on an
    // intermediate cell without collecting it. Any cell within POWERUP_COLLECT_RADIUS_CELLS of the
    // pickup's own counts, not just its exact cell - matching the glyph's own rendered footprint,
    // which visually spans past a single cell (see powerupPickupRadiusPx). Collecting always
    // REPLACES whatever's currently held, rather than no-op'ing while already holding something -
    // there's only ever one held slot, so grabbing a new pickup is a deliberate swap. Sequential
    // (player 1 checked first) rather than needing an explicit tie-break: two players within radius
    // of the SAME pickup in the same sub-step is now possible without a head-on (unlike the old
    // exact-cell match), but whichever is checked first removes it from `pickups` before the
    // other's own check runs, so at most one of them ever collects it.
    if (enabledPowerups.length > 0) {
      if (stepping1) {
        const found = pickups.find((pu) => Math.abs(pu.cell.x - next1!.x) <= POWERUP_COLLECT_RADIUS_CELLS && Math.abs(pu.cell.y - next1!.y) <= POWERUP_COLLECT_RADIUS_CELLS)
        if (found) {
          heldPowerup1 = found.type
          pickups = pickups.filter((pu) => pu.id !== found.id)
        }
      }
      if (stepping2) {
        const found = pickups.find((pu) => Math.abs(pu.cell.x - next2!.x) <= POWERUP_COLLECT_RADIUS_CELLS && Math.abs(pu.cell.y - next2!.y) <= POWERUP_COLLECT_RADIUS_CELLS)
        if (found) {
          heldPowerup2 = found.type
          pickups = pickups.filter((pu) => pu.id !== found.id)
        }
      }
    }
  }

  if (crash1 || crash2) {
    const outcome: RoundOutcome = crash1 && crash2 ? { type: 'draw' } : { type: 'win', winner: crash1 ? 2 : 1 }
    return {
      ...state,
      phase: 'roundOver',
      outcome,
      tick,
      pickups,
      players: {
        // A crash into a trail (own, opponent's, or head-on) still extends the trail to the
        // collision cell, so the cycle visibly reaches whatever it hit - an out-of-bounds crash
        // can't do this, since that cell doesn't exist on the grid to render. `crashNext` is null
        // when that player wasn't even part of the sub-step the crash happened on (already used up
        // their own step(s) earlier this same tick), in which case their trail is simply whatever
        // it already progressed to.
        1: { ...p1, trail: crashOob1 || !crashNext1 ? trail1 : [...trail1, crashNext1], alive: !crash1, ...NO_TURNS, heldPowerup: heldPowerup1, effects: effects1, crashCell: crash1 ? crashNext1 : null },
        2: { ...p2, trail: crashOob2 || !crashNext2 ? trail2 : [...trail2, crashNext2], alive: !crash2, ...NO_TURNS, heldPowerup: heldPowerup2, effects: effects2, crashCell: crash2 ? crashNext2 : null }
      }
    }
  }

  // Periodic trailSpeedTier trim - gated per-player on whether that player actually moved this
  // tick (a Stasis'd, 0-step player's trail is fully frozen: no append, no trim, for the duration)
  // and on having grown past MIN_TRAIL_LENGTH_BEFORE_TRIM - every tier just grows like 'off'
  // until then, so a round doesn't start trimming a trail that's barely begun.
  const trimDue = shouldTrimTrailAt(tick, trailSpeedRate)
  if (trimDue && steps1 > 0 && trail1.length > MIN_TRAIL_LENGTH_BEFORE_TRIM) trail1 = trimTrailFront(trail1, 1)
  if (trimDue && steps2 > 0 && trail2.length > MIN_TRAIL_LENGTH_BEFORE_TRIM) trail2 = trimTrailFront(trail2, 1)

  const spawnedPickups = maybeSpawnPickup(state, tick, pickups, [occupied, laid], enabledPowerups, random, portalLookup)

  // Effect expiry - cleared once `tick` has fully consumed the effect's own expiresAtTick.
  const expire = (effects: PlayerEffects): PlayerEffects => ({
    speed: effects.speed && tick >= effects.speed.expiresAtTick ? null : effects.speed,
    control: effects.control && tick >= effects.control.expiresAtTick ? null : effects.control,
    shield: effects.shield && tick >= effects.shield.expiresAtTick ? null : effects.shield
  })

  // `direction` only resolves from `dir1`/`dir2` (and the turn queue only moves up, see nextTurns)
  // on a tick where that player actually stepped. A 0-step (Stasis'd) player keeps their pre-freeze
  // `direction` and their still-unresolved turns untouched - see applyTurnIntent's own comment for
  // why that pin matters (it's what stops turns queued across separate frozen ticks from
  // compounding into an unnoticed 180°). A rider held straight on the Overpass keeps its queued
  // turns too.
  return {
    ...state,
    tick,
    pickups: spawnedPickups,
    players: {
      1: { ...p1, trail: trail1, direction: steps1 > 0 ? dir1 : p1.direction, ...nextTurns(p1, steps1 > 0 && !held1), heldPowerup: heldPowerup1, effects: expire(effects1) },
      2: { ...p2, trail: trail2, direction: steps2 > 0 ? dir2 : p2.direction, ...nextTurns(p2, steps2 > 0 && !held2), heldPowerup: heldPowerup2, effects: expire(effects2) }
    }
  }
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
