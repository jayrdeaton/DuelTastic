import { cellKey, isInBounds, stepCell, wrapCell } from '@tastic/grid'

import { SNAKE_PARTY_FOOD_COUNT, SNAKE_POWERUP_CONSTRICT_FRACTION, SNAKE_POWERUP_EFFECT_DURATION_TICKS } from '@/games/snake/constants/snake'
import { Direction, GridCell, GridSize, Places, RoundOutcome, SnakeControlEffect, SnakeCount, SnakeEntity, SnakeGameState, SnakeId, SnakePortal, SnakeRoundSettings, SnakeShieldEffect, SnakeSpeedEffect, SnakeTunnel } from '@/games/snake/types'
import { nearestRider } from '@/shared/match/nearestRider'
import { finishRound, outPlace, rankBy } from '@/shared/match/places'
import { NO_TURNS, queueTurn, takeTurn } from '@/shared/match/turnQueue'

import { buildArenaObstacles, buildArenaPortals, buildArenaTunnels } from './arenas'
import { SNAKE_START_LENGTH, snakeIdsFor, type SnakeSpawn, spawnPointFor, startingBody } from './grid'

export { SNAKE_START_LENGTH }

// Default per-seat colors, for any caller that doesn't supply its own `colors` (the engine's tests).
// In the pack every round passes the seats' colors in (see createInitialSnakeState's own `colors`
// param), from the theme the shell paints in the seat colors, so a snake is its seat's color, the
// same blue and red as every other DuelTastic game. The first two were Snake's own seat colors when
// it was its own app.
export const SNAKE_COLORS: Record<SnakeId, string> = { 1: '#2E7D32', 2: '#FBC02D', 3: '#1565C0', 4: '#6A1B9A' }

const NOBODY_OUT: Places = {}

function buildSnake(id: SnakeId, spawn: SnakeSpawn, color: string): SnakeEntity {
  return {
    id,
    body: startingBody(spawn),
    direction: spawn.direction,
    ...NO_TURNS,
    alive: true,
    score: 0,
    color,
    crashCell: null,
    heldPowerup: null,
    effects: { speed: null, control: null, shield: null },
    peakLength: SNAKE_START_LENGTH
  }
}

// Every cell any living snake currently occupies, plus the round's static arena obstacles - the "what's
// blocked" set CPU pathing reads from (see snakeAi.ts). `obstacles` defaults to [] so any existing call site/test
// that only ever passed `snakes` keeps compiling and behaves exactly as before (an 'open' round has
// none anyway).
export function buildSnakeOccupiedSet(snakes: SnakeEntity[], obstacles: GridCell[] = []): Set<string> {
  const occupied = new Set<string>()
  for (const { alive, body } of snakes) if (alive) for (const cell of body) occupied.add(cellKey(cell))
  for (const cell of obstacles) occupied.add(cellKey(cell))
  return occupied
}

// Symmetric a<->b lookup for the round's portal pair(s) - mirrors Trap's buildPortalLookup.
// Portal cells are deliberately absent from buildSnakeOccupiedSet's own output - entering one
// redirects the mover during movement resolution (see tickSnake below), it never crashes them.
// Exported for snakeAi.ts's own lookahead, which needs the identical portal-aware stepping tickSnake
// itself uses so the CPU's own safety scoring can never disagree with what actually happens to it.
export function buildPortalLookup(portals: SnakePortal[]): Map<string, GridCell> {
  const lookup = new Map<string, GridCell>()
  for (const { a, b } of portals) {
    lookup.set(cellKey(a), b)
    lookup.set(cellKey(b), a)
  }
  return lookup
}

// Flat membership set of every cell across the round's tunnel corridor - see types/index.ts's own
// SnakeTunnel comment for why membership alone (no per-snake exclusion layer) is enough here.
// Exported for snakeAi.ts's own lookahead, same reasoning as buildPortalLookup above.
export function buildTunnelCellSet(tunnels: SnakeTunnel[]): Set<string> {
  const cells = new Set<string>()
  for (const tunnel of tunnels) for (const cell of tunnel.cells) cells.add(cellKey(cell))
  return cells
}

// A uniformly random empty cell for food or a pickup - no clearance-radius check needed, unlike Trap's
// powerup spawn: Snake's collectibles are a single exact-cell target a snake either lands on or doesn't.
// `taken` is every list of cells it can't be: bodies and obstacles, and cells that are technically empty
// but still shouldn't host a collectible - portal and tunnel cells (one could never be landed on in a
// portal, see buildArenaPortals' own redirect-before-any-check behavior), cells under a cutout, and the
// OTHER live collectibles' own cells (food and a pickup are on the board at once). By number rather than
// by a key a cell, and only for a collectible that's due: the board is scanned a column at a time.
function pickRandomEmptyCell(grid: GridSize, taken: readonly (readonly GridCell[])[], random: () => number): GridCell | null {
  const { cols, rows } = grid
  const isTaken = new Uint8Array(cols * rows)
  let empty = cols * rows
  for (const cells of taken) {
    for (const cell of cells) {
      if (!isInBounds(cell, grid)) continue
      const index = cell.x * rows + cell.y
      if (isTaken[index] === 0) empty--
      isTaken[index] = 1
    }
  }
  if (empty === 0) return null
  let left = Math.floor(random() * empty)
  for (let index = 0; index < isTaken.length; index++) {
    if (isTaken[index] === 1) continue
    if (left === 0) return { x: Math.floor(index / rows), y: index % rows }
    left--
  }
  return null
}

// The cells no collectible turns up on, whatever's on the board (see pickRandomEmptyCell).
function keptClear(state: Pick<SnakeGameState, 'portals' | 'tunnels' | 'unsafeCells'>): (readonly GridCell[])[] {
  return [...state.tunnels.map((tunnel) => tunnel.cells), ...state.portals.map(({ a, b }) => [a, b]), state.unsafeCells]
}

function isAmong(cell: GridCell, cells: readonly GridCell[]): boolean {
  return cells.some((each) => each.x === cell.x && each.y === cell.y)
}

function pickupId(tick: number, cell: GridCell): string {
  return `pu-${tick}-${cell.x}-${cell.y}`
}

// The grid-cell margin along each edge that falls inside the device's own safe-area inset -
// `insetsPx` is expected to already be zeroed out by the caller (see PlayScreen's own fullScreen
// branch) whenever the board ISN'T bleeding under it, since otherwise the board's pixel container
// already stops short of the inset and every cell is already clear of it; this function itself
// stays agnostic of that setting. Mirrors Trap's identical buildUnsafeAreaCells. Ceil'd up to
// whole cells so food/a pickup can never spawn partially under the notch/Dynamic Island/
// home-indicator/speaker cutout - better to lose a cell of margin than leave one still hidden.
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

// `settings.arenaVariant`/`settings.enabledPowerups` default this round's obstacle layout and
// powerup pool; `snakeCount` is 1 (Solo), 2 (Vs CPU / 2 Player) - identical spawn either way for
// 2, a face-to-face pair on opposite halves of the board - or a party's 3 or 4 (spawnPointFor).
// `colors` lets the loadout's per-round color pickers override the SNAKE_COLORS defaults. `random` defaults to Math.random so every existing
// call site behaves normally, while a test can inject a seeded/fixed generator. `cellPx`/
// `safeAreaInsetsPx` default to 1/all-zero (no margin) - see buildUnsafeAreaCells above - so every
// existing call site/test (predating safe-area avoidance) stays byte-identical.
export function createInitialSnakeState(grid: GridSize, snakeCount: SnakeCount, settings: SnakeRoundSettings, colors?: Partial<Record<SnakeId, string>>, random: () => number = Math.random, cellPx: number = 1, safeAreaInsetsPx: { top: number; right: number; bottom: number; left: number } = { top: 0, right: 0, bottom: 0, left: 0 }): SnakeGameState {
  const snakes = snakeIdsFor(snakeCount).map((id) => buildSnake(id, spawnPointFor(id, grid, snakeCount), colors?.[id] ?? SNAKE_COLORS[id]))

  const obstacles = buildArenaObstacles(settings.arenaVariant, grid, snakeCount)
  const portals = buildArenaPortals(settings.arenaVariant, grid, snakeCount)
  const tunnels = buildArenaTunnels(settings.arenaVariant, grid, snakeCount)
  const unsafeCells = buildUnsafeAreaCells(grid, cellPx, safeAreaInsetsPx)

  // Solo has no opponent, so the four opponent-targeted powerups (coldblood/constrict/mesmerize/
  // frenzy) would never do anything - see types/index.ts's own SnakePowerupType comment. Filtered
  // once here, into the EFFECTIVE pool stored on state, so the tick loop and pickup-spawn logic
  // below never need mode-awareness of their own.
  const enabledPowerups = snakeCount === 1 ? settings.enabledPowerups.filter((type) => type === 'sidewind' || type === 'scales') : settings.enabledPowerups

  // Falls back to the origin cell only if the board is so small every cell is already blocked -
  // never expected on any real playable grid, but keeps this total rather than throwing.
  const food: GridCell[] = []
  const pieces = snakeCount > 2 ? SNAKE_PARTY_FOOD_COUNT : 1
  while (food.length < pieces) food.push(pickRandomEmptyCell(grid, [...snakes.map((s) => s.body), obstacles, ...keptClear({ portals, tunnels, unsafeCells }), food], random) ?? { x: 0, y: 0 })

  return { phase: 'playing', grid, snakes, food, wrapEdges: settings.wrapEdges, outcome: null, out: NOBODY_OUT, tick: 0, obstacles, portals, tunnels, enabledPowerups, pickups: [], unsafeCells }
}

// Queues a turn for the next tick, two deep (the shared queueTurn, Trap's rule): never a 180° back
// into the snake's own body, each turn checked against the one before it, and a quick second swipe
// inside one tick taken on the tick after it. Ignored outside 'playing', for a dead snake or an
// unknown `snakeId` - enforced here, once, rather than by every input source (human swipe or CPU
// decision) that could dispatch a turn. A snake currently frozen (Coldblood, 0 steps this tick) can
// still queue turns here - it just won't move until it unfreezes; see tickSnake's own
// direction/queue resolution for why that's safe across multiple frozen ticks.
export function applySnakeTurnIntent(state: SnakeGameState, snakeId: SnakeId, direction: Direction): SnakeGameState {
  if (state.phase !== 'playing') return state
  const snake = state.snakes.find((s) => s.id === snakeId)
  if (!snake || !snake.alive) return state
  const turns = queueTurn(snake.direction, snake, direction)
  return turns ? { ...state, snakes: state.snakes.map((s) => (s.id === snakeId ? { ...s, ...turns } : s)) } : state
}

// Cells advanced in one tickSnake sub-step loop for a boosted/frozen snake - Coldblood's 0 isn't a
// multiplier lookup, it's "skip movement entirely," checked first and explicitly. Mirrors
// Trap's stepsFor exactly. Exported so snakeAi.ts's own survival scoring can walk the same
// number of cells ahead for itself when boosted, rather than a second, potentially-drifting copy.
export function stepsForSnake(effects: SnakeEntity['effects']): number {
  if (effects.speed?.multiplier === 0) return 0
  if (effects.speed?.multiplier === 2) return 2
  return 1
}

// Effect expiry - cleared once `tick` has fully consumed the effect's own expiresAtTick. Applied
// unconditionally, every tick, to every snake (harmless for a snake that died this same tick, which
// is done with them) - mirrors Trap's own `expire`.
function expireEffects(effects: SnakeEntity['effects'], tick: number): SnakeEntity['effects'] {
  return {
    speed: effects.speed && tick >= effects.speed.expiresAtTick ? null : effects.speed,
    control: effects.control && tick >= effects.control.expiresAtTick ? null : effects.control,
    shield: effects.shield && tick >= effects.shield.expiresAtTick ? null : effects.shield
  }
}

// Slices `count` cells off the front (the tail end - see SnakeEntity.body's own convention),
// clamped so the head is never removed. Shared by Constrict's instant application below and
// Scales' break-through trim (see trimSnakeBodyAtCell).
function trimSnakeBodyFront(body: GridCell[], count: number): GridCell[] {
  const maxRemovable = body.length - 1
  return body.slice(Math.min(count, maxRemovable))
}

// Scales' break-through variant, mirroring Trap's trimTrailAtCell: destroys everything
// at-or-behind `cell` (the point a shielded snake just punched through), keeping only the newer
// part of the body. Clamped through trimSnakeBodyFront, so the body's own head always survives
// even if `cell` happens to be it.
function trimSnakeBodyAtCell(body: GridCell[], cell: GridCell): GridCell[] {
  const index = body.findIndex((c) => c.x === cell.x && c.y === cell.y)
  if (index === -1) return body
  return trimSnakeBodyFront(body, index + 1)
}

// Which body (index into `bodies`) a shielded snake broke through at `cell`, or -1 for an obstacle.
// Runs after the breaker's own move has committed, so the breaker's new head (its last cell, which
// is `cell` itself) is skipped; anything else at `cell`, including an older cell of the breaker's
// own body, is what it broke through. `gone` is the bodies that were no longer there to break through.
function locateBrokenBody(bodies: GridCell[][], cell: GridCell, breaker: number, gone: readonly boolean[]): number {
  return bodies.findIndex((body, k) => !gone[k] && body.some((c, idx) => (k !== breaker || idx < body.length - 1) && c.x === cell.x && c.y === cell.y))
}

function headOf(snake: SnakeEntity): GridCell {
  return snake.body[snake.body.length - 1]
}

// The snake a powerup aimed at the opponent hits, used by `snakeId`: in a party the nearest still alive
// (shared/match/nearestRider.ts). Null with nobody left to hit.
export function aimedAt(snakes: readonly SnakeEntity[], snakeId: SnakeId): SnakeEntity | null {
  const living = snakes.filter((s) => s.alive)
  const target = nearestRider(
    snakeId,
    living.map((s) => s.id),
    (id) => headOf(living.find((s) => s.id === id)!)
  )
  return living.find((s) => s.id === target) ?? null
}

// Activation-side counterpart to applySnakeTurnIntent - the single choke point a held powerup's
// effect goes through, for a human's tap or the CPU's own decision (see snakeAi.ts's
// applyCpuSnakePowerupActivation). Clears the activating snake's single-slot inventory in every
// branch. Same-axis effects replace rather than stack (see types/index.ts's SnakePlayerEffects).
// Sidewind/Scales are self-targeted and work fine solo; Coldblood/Constrict/Mesmerize/Frenzy target
// the opponent (aimedAt) and no-op (still clearing the held slot) if there isn't one - defensive only, since
// createInitialSnakeState's own solo-mode filtering already keeps these four out of solo's spawn
// pool entirely.
export function applySnakePowerupActivation(state: SnakeGameState, snakeId: SnakeId): SnakeGameState {
  if (state.phase !== 'playing') return state
  const snake = state.snakes.find((s) => s.id === snakeId)
  if (!snake || !snake.alive || !snake.heldPowerup) return state

  const opponent = aimedAt(state.snakes, snakeId)
  const type = snake.heldPowerup
  const tick = state.tick

  const withCleared = (s: SnakeEntity): SnakeEntity => ({ ...s, heldPowerup: null })

  if (type === 'sidewind') {
    const speed: SnakeSpeedEffect = { type: 'sidewind', multiplier: 2, expiresAtTick: tick + SNAKE_POWERUP_EFFECT_DURATION_TICKS.sidewind }
    return { ...state, snakes: state.snakes.map((s) => (s.id === snakeId ? { ...withCleared(s), effects: { ...s.effects, speed } } : s)) }
  }

  if (type === 'scales') {
    const shield: SnakeShieldEffect = { expiresAtTick: tick + SNAKE_POWERUP_EFFECT_DURATION_TICKS.scales }
    return { ...state, snakes: state.snakes.map((s) => (s.id === snakeId ? { ...withCleared(s), effects: { ...s.effects, shield } } : s)) }
  }

  if (!opponent) return { ...state, snakes: state.snakes.map((s) => (s.id === snakeId ? withCleared(s) : s)) }

  if (type === 'constrict') {
    // Proportional to the opponent's own current length (not a fixed cell count) so it stays a
    // meaningful punish no matter how long the round has run - and deliberately leaves
    // opponent.peakLength untouched, since that's a high-water mark, not the live length (see
    // types/index.ts's own SnakeEntity.peakLength comment).
    const trimmed = trimSnakeBodyFront(opponent.body, Math.floor(opponent.body.length * SNAKE_POWERUP_CONSTRICT_FRACTION))
    return {
      ...state,
      snakes: state.snakes.map((s) => {
        if (s.id === snakeId) return withCleared(s)
        if (s.id === opponent.id) return { ...s, body: trimmed }
        return s
      })
    }
  }

  if (type === 'coldblood') {
    const speed: SnakeSpeedEffect = { type: 'coldblood', multiplier: 0, expiresAtTick: tick + SNAKE_POWERUP_EFFECT_DURATION_TICKS.coldblood }
    return { ...state, snakes: state.snakes.map((s) => (s.id === snakeId ? withCleared(s) : s.id === opponent.id ? { ...s, effects: { ...s.effects, speed } } : s)) }
  }

  if (type === 'mesmerize') {
    const control: SnakeControlEffect = { type: 'mesmerize', expiresAtTick: tick + SNAKE_POWERUP_EFFECT_DURATION_TICKS.mesmerize }
    return { ...state, snakes: state.snakes.map((s) => (s.id === snakeId ? withCleared(s) : s.id === opponent.id ? { ...s, effects: { ...s.effects, control } } : s)) }
  }

  // type === 'frenzy'
  const speed: SnakeSpeedEffect = { type: 'frenzy', multiplier: 2, expiresAtTick: tick + SNAKE_POWERUP_EFFECT_DURATION_TICKS.frenzy }
  return { ...state, snakes: state.snakes.map((s) => (s.id === snakeId ? withCleared(s) : s.id === opponent.id ? { ...s, effects: { ...s.effects, speed } } : s)) }
}

// How a round ends once no more than one snake is left alive: `died` the snakes that died on the tick
// that ended it, `out` a party's places already taken. Solo has nobody to beat, so no outcome, and two
// snakes need only who won. A party's is its places: the last snake alive first, or, when the last of
// them died together, the highest score, the same score sharing first as a draw between them.
function outcomeOf(snakes: readonly SnakeEntity[], died: readonly SnakeEntity[], out: Places): RoundOutcome | null {
  const alive = snakes.find((s) => s.alive)
  if (snakes.length === 1) return null
  if (snakes.length === 2) return alive ? { type: 'win', winner: alive.id } : { type: 'draw' }
  const scoreOf = (id: SnakeId) => died.find((s) => s.id === id)!.score
  return finishRound(
    alive
      ? [[alive.id]]
      : rankBy(
          died.map((s) => s.id),
          scoreOf
        ),
    out
  )
}

// Advances the round exactly one tick, in 1-2 sub-steps per snake depending on any active speed
// effect (Sidewind/Frenzy cover 2 cells this call; Coldblood covers 0) - mirrors Trap's
// tickGame's own sub-step loop. Each snake still resolves exactly one queued direction for the
// whole tick; a boosted snake just covers 2 cells in it, not two independent turns. When no snake
// has an active effect, maxSteps is always 1 and this reduces to exactly the same single-pass
// resolution this function used before powerups existed.
//
// Resolution per sub-step: compute the raw next cell → wrap-edges redirect (if still off-grid) →
// portal redirect (unconditional, before any check below ever sees the raw destination) → wall/
// out-of-bounds check on the FINAL cell → food-landing check → build the `vacating` list (current
// tails of snakes stepping-and-surviving-and-not-growing this sub-step) → head-to-head among
// snakes actually stepping this sub-step → body/obstacle collision against every not-already-dead
// snake's CURRENT body minus `vacating`, with a tunnel-member destination exempted from this check
// entirely (see types/index.ts's own SnakeTunnel comment for why no per-snake exclusion layer is
// needed here, unlike Trap's equivalent). Scales (an active shield: tick <= its
// expiresAtTick) negates every hit until it runs out, never used up by one, the same rule as
// Trap's Shield. Walls and out-of-bounds always kill. Two or more snakes entering one cell is a head-on
// for all of them: exactly one of them shielded wins it and moves into the cell while the rest die;
// none or several shielded is a crash for them all. A shielded body or obstacle hit survives and moves
// into the cell (breaking through), and the body it hit, if it belongs to a live snake (the breaker's own included), loses
// every cell at or behind the hit cell. A snake that dies this sub-step has its crashCell recorded
// and its own move never commits, while every survivor's move still does; the loop then stops
// if that leaves no more than one alive, since the round is over (in a party the rest ride on, and the
// dead snake's body is out of their way from the next sub-step). Each surviving snake's move commits
// (grow-and-keep-tail if it landed on food, slide otherwise), and pickup collection is checked at
// the exact landed cell, snake-index order, so at most one snake can claim a given pickup in one
// sub-step. Break-through trims apply after the commits.
export function tickSnake(state: SnakeGameState, random: () => number = Math.random): SnakeGameState {
  if (state.phase !== 'playing') return state

  const { grid, wrapEdges, snakes, obstacles, enabledPowerups } = state
  const tick = state.tick + 1
  const count = snakes.length

  const portalLookup = buildPortalLookup(state.portals)
  const tunnelCellSet = buildTunnelCellSet(state.tunnels)

  const aliveBefore = snakes.map((s) => s.alive)
  const direction = snakes.map((s) => s.pendingDirection ?? s.direction)
  const steps = snakes.map((s) => stepsForSnake(s.effects))
  const maxSteps = steps.reduce((max, s) => Math.max(max, s), 0)

  // Mutable per-tick locals, seeded from pre-tick values, accumulated across sub-steps.
  const dead = aliveBefore.map((alive) => !alive)
  const crashCell: (GridCell | null)[] = snakes.map((s) => s.crashCell)
  const heldPowerup = snakes.map((s) => s.heldPowerup)
  const bodies = snakes.map((s) => s.body)
  // Food eaten this tick, counted as each growing move commits: a break-through trim can shrink a
  // body in the same tick, so the score can't be read off the change in length.
  const foodEaten = snakes.map(() => 0)
  // Which pieces were eaten: each is replaced once the tick is over.
  const eaten = state.food.map(() => false)
  let pickups = state.pickups
  let food = state.food

  for (let step = 1; step <= maxSteps; step++) {
    const gone = dead.slice()
    const stepping = snakes.map((_, i) => !dead[i] && step <= steps[i])

    const nextCell: (GridCell | null)[] = bodies.map((body, i) => {
      if (!stepping[i]) return null
      let cell = stepCell(body[body.length - 1], direction[i])
      if (wrapEdges && !isInBounds(cell, grid)) cell = wrapCell(cell, grid)
      return portalLookup.size > 0 ? (portalLookup.get(cellKey(cell)) ?? cell) : cell
    })

    const outOfBounds = nextCell.map((cell, i) => stepping[i] && !isInBounds(cell!, grid))
    const wallDeath = outOfBounds.map((oob, i) => stepping[i] && oob)
    // Which piece of food each lands on, or -1.
    const landsOn = nextCell.map((cell, i) => (stepping[i] && !wallDeath[i] ? food.findIndex((piece) => piece.x === cell!.x && piece.y === cell!.y) : -1))

    const shieldActive = snakes.map((s) => s.effects.shield !== null && tick <= s.effects.shield.expiresAtTick)
    const headOn = snakes.map(() => false)
    const brokeThrough = snakes.map(() => false)

    const stepDead = wallDeath.slice()
    for (let i = 0; i < count; i++) {
      if (!stepping[i] || wallDeath[i] || headOn[i]) continue
      const met: number[] = []
      for (let j = i; j < count; j++) if (stepping[j] && !wallDeath[j] && nextCell[j]!.x === nextCell[i]!.x && nextCell[j]!.y === nextCell[i]!.y) met.push(j)
      if (met.length === 1) continue
      const shielded = met.filter((k) => shieldActive[k])
      for (const k of met) {
        headOn[k] = true
        if (shielded.length !== 1 || k !== shielded[0]) stepDead[k] = true
      }
    }

    // The tails of snakes stepping, surviving and not growing this sub-step are cells about to be empty.
    // A snake that dies never moves, however it dies, so its tail still blocks (Jay, 2026-12-27). One
    // death can so cause another (a snake following the tail of one that just crashed), so this goes
    // round until nobody else dies.
    for (let settled = false; !settled;) {
      settled = true
      const vacating = bodies.filter((_, i) => stepping[i] && !stepDead[i] && landsOn[i] === -1).map((body) => body[0])
      for (let i = 0; i < count; i++) {
        if (stepDead[i] || !stepping[i] || headOn[i] || brokeThrough[i]) continue
        const cell = nextCell[i]!
        if (tunnelCellSet.size > 0 && tunnelCellSet.has(cellKey(cell))) continue
        if (isAmong(cell, obstacles) || (bodies.some((body, k) => !gone[k] && isAmong(cell, body)) && !isAmong(cell, vacating))) {
          if (shieldActive[i]) brokeThrough[i] = true
          else {
            stepDead[i] = true
            settled = false
          }
        }
      }
    }

    // A dying snake's move on THIS sub-step never commits (crashCell alone records where it would have
    // landed - see SnakeEntity.crashCell's own comment: the body array stays exactly as of its last
    // successful sub-step), and a snake that DIDN'T die still commits its own, whoever else did: e.g.
    // one snake eating food the exact tick another steps into its body. Only stepping snakes are
    // touched; a 0-step (frozen) snake was never in the running to begin with.
    for (let i = 0; i < count; i++) {
      if (!stepping[i]) continue
      const landed = nextCell[i]!
      if (stepDead[i]) {
        dead[i] = true
        crashCell[i] = landed
        continue
      }
      if (landsOn[i] === -1) bodies[i] = [...bodies[i].slice(1), landed]
      else {
        bodies[i] = [...bodies[i], landed]
        foodEaten[i]++
        eaten[landsOn[i]] = true
      }
      if (enabledPowerups.length > 0 && pickups.length > 0) {
        const found = pickups.find((pu) => pu.cell.x === landed.x && pu.cell.y === landed.y)
        if (found) {
          heldPowerup[i] = found.type
          pickups = pickups.filter((pu) => pu.id !== found.id)
        }
      }
    }

    // Scales break-throughs, after every surviving move has committed: the body that was hit loses
    // the hit cell and everything behind it. A snake that died this sub-step keeps its body exactly
    // as it was (the death fade in SnakeBoardCanvas draws that last committed body), so it's never
    // trimmed.
    for (let i = 0; i < count; i++) {
      if (!brokeThrough[i] || dead[i]) continue
      const owner = locateBrokenBody(bodies, nextCell[i]!, i, gone)
      if (owner !== -1 && !dead[owner]) bodies[owner] = trimSnakeBodyAtCell(bodies[owner], nextCell[i]!)
    }

    if (stepDead.includes(true) && dead.filter((each) => !each).length <= 1) break
  }

  const diedThisTick = dead.map((d, i) => d && aliveBefore[i])

  // Score comes from foodEaten, not from how much a body grew: a Scales break-through can cut a
  // snake's body in the same tick that snake eats, so the change in length would undercount.
  const nextSnakes: SnakeEntity[] = snakes.map((s, i) => {
    if (!aliveBefore[i]) return s
    const scoreGain = foodEaten[i]
    return {
      ...s,
      body: bodies[i],
      alive: !dead[i],
      direction: steps[i] > 0 ? direction[i] : s.direction,
      ...(steps[i] > 0 ? takeTurn(s) : { pendingDirection: s.pendingDirection, queuedDirection: s.queuedDirection }),
      score: s.score + scoreGain,
      heldPowerup: heldPowerup[i],
      effects: expireEffects(s.effects, tick),
      crashCell: diedThisTick[i] ? crashCell[i] : s.crashCell,
      peakLength: Math.max(s.peakLength, bodies[i].length)
    }
  })

  // The bodies a collectible can't turn up under. A snake that was already dead is out of the way, and
  // one that died on this tick is still there, starting to fade.
  const inTheWay = bodies.filter((_, i) => aliveBefore[i])
  if (eaten.includes(true)) {
    const pieces = [...food]
    eaten.forEach((wasEaten, k) => {
      if (!wasEaten) return
      const others = pieces.filter((_, j) => j !== k)
      pieces[k] = pickRandomEmptyCell(grid, [...inTheWay, obstacles, ...keptClear(state), others, pickups.slice(0, 1).map((pu) => pu.cell)], random) ?? pieces[k]
    })
    food = pieces
  }

  // Exactly one pickup on the board at a time - the instant it's collected (or
  // none has spawned yet this round) a replacement appears immediately, next tick.
  if (enabledPowerups.length > 0 && pickups.length === 0) {
    const cell = pickRandomEmptyCell(grid, [...inTheWay, obstacles, ...keptClear(state), food], random)
    if (cell) {
      const type = enabledPowerups[Math.floor(random() * enabledPowerups.length)]
      pickups = [...pickups, { id: pickupId(tick, cell), type, cell }]
    }
  }

  const died = nextSnakes.filter((_, i) => diedThisTick[i])
  if (died.length === 0) return { ...state, tick, snakes: nextSnakes, food, pickups }

  // In a party a snake that dies is out and the rest play on, until no more than one is left.
  const left = nextSnakes.filter((s) => s.alive).length
  const out = count > 2 && left > 0 ? { ...state.out, ...Object.fromEntries(died.map((s) => [s.id, outPlace(left)])) } : state.out
  if (left > 1) return { ...state, tick, snakes: nextSnakes, food, pickups, out }
  return { ...state, phase: 'roundOver', outcome: outcomeOf(nextSnakes, died, out), out, tick, snakes: nextSnakes, food, pickups }
}

// A party's game is over once the last person in it goes out, however many of its CPUs are left: the ones
// still alive are ranked by score, the same score side by side. The hook calls it after every tick.
export function endOnceCpusAreAlone(state: SnakeGameState, cpuSeats: readonly SnakeId[]): SnakeGameState {
  if (state.phase !== 'playing' || state.snakes.length <= 2 || cpuSeats.length === 0) return state
  const left = state.snakes.filter((s) => s.alive)
  if (left.some((s) => !cpuSeats.includes(s.id))) return state
  const ranked = rankBy(
    left.map((s) => s.id),
    (id) => left.find((s) => s.id === id)!.score
  )
  return { ...state, phase: 'roundOver', outcome: finishRound(ranked, state.out) }
}
