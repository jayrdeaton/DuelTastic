// CPU opponent for Snake - adapted from Trap's cpuAi.ts, keeping its flood-fill-scoring +
// tie-break-toward-straight + food-seeking-bias core. Originally dropped everything powerup/
// held-item-related since Snake had no powerups; now that it does, this file grows the same
// lookahead/powerup-awareness/mesmerize-compensation shape Trap's own cpuAi.ts already has.

import { ALL_DIRECTIONS, cellKey, isInBounds, isOppositeDirection, stepCell, wrapCell } from '@tastic/grid'
import { applyControlInversion } from '@tastic/input'

import { Direction, GridCell, GridSize, SnakeEntity, SnakeGameState, SnakeId, SnakePowerupPickup, SnakePowerupType } from '@/games/snake/types'
import { NO_TURNS } from '@/shared/match/turnQueue'
import { countFrom, distanceFrom, isBlocked, makeSearchBoard, type SearchBoard, setBlocked } from '@/shared/searchBoard'

import { aimedAt, applySnakePowerupActivation, applySnakeTurnIntent, buildPortalLookup, buildSnakeOccupiedSet, buildTunnelCellSet, stepsForSnake } from './snakeEngine'

export type CpuDifficulty = 'easy' | 'normal' | 'hard'

// Caps the room-counting walk (shared/searchBoard.ts's countFrom) at this many cells, same role as
// Trap's CPU_FLOOD_FILL_CAP: once a candidate direction has this much
// open room it reads as "plenty of space" regardless of the board's actual size, so the CPU only
// needs to compare candidates against each other, not know the exact count. This file keeps its
// own constant (rather than importing Trap's) per the plan's decision to give Snake's AI its
// own tuning home instead of a cross-project shared constants module.
//
// Only the space-scoring walk is capped. The food/pickup distance search (distanceFrom in
// chooseCpuSnakeDirection) runs uncapped: capped, any target more than ~900 cells away was
// invisible, so on a big board (an iPad 13" at the Large grid is about 43 x 57, desktop web more)
// every direction read as "no food reachable" and the CPU wandered around one corner forever. That
// search stops at the first target it reaches, so it only walks the whole board when the food is
// far or walled off.
export const CPU_FLOOD_FILL_CAP = 900

// Difficulty degrades decision QUALITY only, never reaction speed - the CPU always ticks in step
// with everyone else; only how faithfully it follows its own best-scoring move varies. Same names
// and values as Trap's own CPU_NORMAL_SUBOPTIMAL_CHANCE/CPU_EASY_RANDOM_CHANCE (see
// constants/game.ts there), reused here rather than shared since this is a new, standalone file.
//
// CPU_NORMAL_SUBOPTIMAL_CHANCE is rolled independently every tick, so it compounds fast across a
// whole round - kept low so 'normal' wobbles off the optimal line occasionally without reading as
// self-destructive. 'easy' rolls far more often (CPU_EASY_RANDOM_CHANCE) and, when it hits, takes
// any move that merely survives the next step rather than the best-scoring one.
export const CPU_NORMAL_SUBOPTIMAL_CHANCE = 0.05
export const CPU_EASY_RANDOM_CHANCE = 0.5

// How much less room (in cells) a way on out of every other head's reach can have in a party and still be
// taken over one another snake could meet it on (see clearOfHeads).
export const CPU_HEAD_CLEARANCE_TOLERANCE_CELLS = 20

// How close two directions' open-space scores must be (in cells) to let food-seeking break the tie
// - mirrors Trap's CPU_POWERUP_AWARENESS[difficulty].seekTieToleranceCells, collapsed to one
// constant since food-seeking itself is unconditional/difficulty-independent (core to the genre,
// not an optional flourish - see chooseCpuSnakeDirection's own comment). Pickup-seeking below has
// its own, difficulty-gated tolerance in CPU_POWERUP_AWARENESS instead.
export const CPU_FOOD_SEEK_TIE_TOLERANCE_CELLS = 20

// CPU powerup-awareness knobs, one config per difficulty tier - layered onto the existing
// flood-fill scoring the same way CPU_NORMAL_SUBOPTIMAL_CHANCE/CPU_EASY_RANDOM_CHANCE layer onto
// its base direction choice: same algorithm, different faithfulness per tier, not a different
// algorithm per tier. Mirrors Trap's CPU_POWERUP_AWARENESS exactly.
export interface CpuSnakePowerupAwareness {
  seekPickups: boolean // bias tied survival-safe directions toward a nearby pickup
  seekTieToleranceCells: number // how close two directions' space scores must be to let pickup-seeking break the tie
  defensiveCounters: boolean // pop held Scales when truly cornered
  opportunisticSelfUse: boolean // use held Sidewind proactively, not just reactively
  offensiveUse: boolean // use held Mesmerize/Frenzy/Coldblood/Constrict against the snake it would hit when advantageous
}
export const CPU_POWERUP_AWARENESS: Record<CpuDifficulty, CpuSnakePowerupAwareness> = {
  easy: { seekPickups: false, seekTieToleranceCells: 0, defensiveCounters: true, opportunisticSelfUse: false, offensiveUse: false },
  normal: { seekPickups: true, seekTieToleranceCells: 20, defensiveCounters: true, opportunisticSelfUse: true, offensiveUse: true },
  hard: { seekPickups: true, seekTieToleranceCells: 40, defensiveCounters: true, opportunisticSelfUse: true, offensiveUse: true }
}
export const POWERUP_CPU_SIDEWIND_MIN_SPACE = 60 // "coast is clear" - floor for opportunistic Sidewind
export const POWERUP_CPU_OFFENSIVE_SPACE_THRESHOLD = 15 // its target's own space this low = most punishing moment to strike
export const POWERUP_CPU_OFFENSIVE_FALLBACK_CHANCE = 0.02 // per-tick chance to use an offensive item anyway, so it doesn't hoard forever

// Per-tick chance the CPU "notices" it's currently Mesmerized and steers to compensate - reasoning
// about the true best direction as always (chooseCpuSnakeDirection never itself knows about the
// inversion), then pre-inverting its own output so the automatic Mesmerize flip cancels out and the
// correct direction still lands. Without this, a mesmerized CPU blindly applies the flip on top of
// its own genuinely-best choice, which reliably steers it into a wall whenever the correct escape
// happens to be lateral - a free kill, not an earned one. Mirrors Trap's identical
// CPU_HACK_COMPENSATION_CHANCE: 'hard' always compensates (decision quality, not reaction speed, is
// what difficulty already models here), 'normal' sometimes still gets caught out, 'easy' never
// adapts.
export const CPU_MESMERIZE_COMPENSATION_CHANCE: Record<CpuDifficulty, number> = { easy: 0, normal: 0.6, hard: 1 }

interface ScoredDirection {
  direction: Direction
  space: number
  cell: GridCell | null
  // Another head could be there too (HeadReach's `could`).
  contested: boolean
}

export interface ChooseCpuSnakeDirectionParams {
  snake: SnakeEntity
  grid: GridSize
  occupied: ReadonlySet<string>
  difficulty: CpuDifficulty
  random?: () => number
  food: readonly GridCell[]
  // How many cells THIS snake itself advances this tick (see snakeEngine.ts's stepsForSnake) - a
  // boosted CPU needs its own safety lookahead to walk the same number of cells ahead, or a
  // direction that's only safe for 1 cell but crashes on the 2nd (while boosted) would misscore as
  // safe. Defaults to 1 (today's behavior) for every existing call site/test.
  ownSteps?: number
  // Powerup awareness, both optional/defaulted so existing call sites/tests are unaffected.
  pickups?: SnakePowerupPickup[]
  heldPowerup?: SnakePowerupType | null
  // Portal/tunnel-aware pathing (see snakeEngine.ts's buildPortalLookup/buildTunnelCellSet) -
  // optional/defaulted so existing call sites/tests (predating arenas) are unaffected.
  portals?: ReadonlyMap<string, GridCell>
  tunnelCellSet?: ReadonlySet<string>
  // The round's true wrapEdges - optional/defaulted (false) so existing call sites/tests are
  // unaffected. This is the ground truth, not a per-difficulty decision; whether it's actually
  // USED is gated to 'hard' (seesWrap).
  wrapEdges?: boolean
  // Whether this snake's Scales covers this tick (see types.ts's SnakeShieldEffect): bodies and
  // obstacles are then no hazard, only the edge, so the CPU rides through them toward open space.
  shielded?: boolean
  // Where the other heads could be this tick, in a party. Nowhere in a round for two.
  reach?: HeadReach
  // The tick's board, read off `occupied` and the round's portals, tunnels and edges here when it isn't
  // handed (a tick's CPUs share one, see readTick).
  board?: SearchBoard
}

// Where the other heads still in a party could be this tick, by cell: the step of the tick (1, or a boosted
// snake's 2) one could be there by. `could` is a snake still free to turn, whichever way it does, and
// `will` a CPU that has had its turn.
export interface HeadReach {
  could: ReadonlyMap<string, number>
  will: ReadonlyMap<string, number>
}
const NO_REACH: HeadReach = { could: new Map(), will: new Map() }

// The board a tick's searches share (shared/searchBoard.ts), read off what's taken. A tunnel's cells
// are never in anyone's way (see types.ts's SnakeTunnel), so whatever is in one is left off it.
export function snakeSearchBoard(grid: GridSize, occupied: ReadonlySet<string>, portals: ReadonlyMap<string, GridCell>, tunnelCellSet: ReadonlySet<string>, wrapEdges: boolean): SearchBoard {
  const inTheWay = tunnelCellSet.size === 0 ? occupied : new Set([...occupied].filter((key) => !tunnelCellSet.has(key)))
  return makeSearchBoard(grid, inTheWay, portals, wrapEdges)
}

// What a CPU makes of an edge that wraps (see SnakeCpuTick's wrapAware).
function seesWrap(wrapEdges: boolean, difficulty: CpuDifficulty): boolean {
  return wrapEdges && difficulty === 'hard'
}

// What a tick's CPUs work everything out on, read off the state once for all of them: each makes three
// to eight searches of the board, and a search leaves it as it was.
export interface SnakeCpuTick {
  occupied: ReadonlySet<string>
  portals: ReadonlyMap<string, GridCell>
  tunnelCellSet: ReadonlySet<string>
  // Whether a CPU sees past an edge that wraps. Deliberately gated to 'hard' only, matching Trap's
  // identical reasoning - easy/normal keep treating the edge as a wall even when it isn't, which reads
  // as in-character weakness for those tiers rather than an unfinished feature.
  wrapAware: boolean
  board: SearchBoard
}
export function readTick(state: SnakeGameState, difficulty: CpuDifficulty): SnakeCpuTick {
  const occupied = buildSnakeOccupiedSet(state.snakes, state.obstacles)
  const portals = buildPortalLookup(state.portals)
  const tunnelCellSet = buildTunnelCellSet(state.tunnels)
  const wrapAware = seesWrap(state.wrapEdges, difficulty)
  return { occupied, portals, tunnelCellSet, wrapAware, board: snakeSearchBoard(state.grid, occupied, portals, tunnelCellSet, wrapAware) }
}

// Whether Scales covers the coming tick (tickSnake compares its expiresAtTick against state.tick + 1).
function isShielded({ effects }: SnakeEntity, state: SnakeGameState): boolean {
  return effects.shield !== null && state.tick + 1 <= effects.shield.expiresAtTick
}

// Two heads in one cell is a crash for both, so in a party a CPU rides into no cell another CPU's head is
// about to be in (`settled` is the CPUs that have had their turn this tick) and keeps out of the reach of
// the rest where it can (clearOfHeads). An unshielded head is no danger to a snake whose Scales cover the
// tick, which wins it. Nowhere in a round for two, where every way on is as good as its room.
export function headReach(state: SnakeGameState, snake: SnakeEntity, portals: ReadonlyMap<string, GridCell>, settled: readonly SnakeId[] = []): HeadReach {
  if (state.snakes.length <= 2) return NO_REACH
  const shielded = isShielded(snake, state)
  const could = new Map<string, number>()
  const will = new Map<string, number>()
  for (const other of state.snakes) {
    if (other.id === snake.id || !other.alive || (shielded && !isShielded(other, state))) continue
    const steps = stepsForSnake(other.effects)
    const isSettled = settled.includes(other.id)
    const reach = isSettled ? will : could
    for (const direction of isSettled ? [other.pendingDirection ?? other.direction] : legalDirections(other)) {
      let cell = other.body[other.body.length - 1]
      for (let step = 1; step <= steps; step++) {
        cell = stepCell(cell, direction)
        if (state.wrapEdges && !isInBounds(cell, state.grid)) cell = wrapCell(cell, state.grid)
        if (portals.size > 0) cell = portals.get(cellKey(cell)) ?? cell
        if (!isInBounds(cell, state.grid)) break
        const key = cellKey(cell)
        reach.set(key, Math.min(step, reach.get(key) ?? step))
      }
    }
  }
  return { could, will }
}

// Whether a head could be in a cell by a step of the tick: on that very step, or before it, leaving its body.
function isReached(reach: ReadonlyMap<string, number>, cell: GridCell, step: number): boolean {
  return reach.size > 0 && (reach.get(cellKey(cell)) ?? Infinity) <= step
}

// Walks `ownSteps` cells ahead in `direction` from `head`, treating each intermediate cell as
// occupied for the next step's own check (mirroring snakeEngine.ts's tickSnake sub-step
// semantics), then counts the room from wherever that lands. Unsafe (space -1, cell null) if any of
// those steps would be out of bounds or already occupied. `board` is the tick's (snakeSearchBoard, from
// the same portals, tunnels and wrapEdges), and is as it was once this returns. A tunnel cell is never a
// hazard, its own included (a later step through the same one reads it as clear), matching tickSnake's
// own "tunnel cells never block" rule exactly. `shielded` lets every step through an occupied cell, as
// Scales does, and counts the space from wherever it lands as if that cell were open, so riding through a
// body scores the room on its far side. A way on into a cell another head is sure to be in (`reach`) is unsafe,
// and one it could be in is only marked as contested.
interface CandidateParams {
  head: GridCell
  grid: GridSize
  board: SearchBoard
  ownSteps: number
  cap: number
  portals: ReadonlyMap<string, GridCell>
  tunnelCellSet: ReadonlySet<string>
  wrapEdges: boolean
  shielded?: boolean
  reach?: HeadReach
}
function candidateSnakeSafety(direction: Direction, { head, grid, board, ownSteps, cap, portals, tunnelCellSet, wrapEdges, shielded = false, reach = NO_REACH }: CandidateParams): Omit<ScoredDirection, 'direction'> {
  const laid: GridCell[] = []
  let cell = head
  let safe = true
  let contested = false
  const steps = Math.max(1, ownSteps)
  for (let i = 0; i < steps && safe; i++) {
    cell = stepCell(cell, direction)
    if (wrapEdges && !isInBounds(cell, grid)) cell = wrapCell(cell, grid)
    if (portals.size > 0) cell = portals.get(cellKey(cell)) ?? cell
    if (isReached(reach.could, cell, i + 1)) contested = true
    if (!isInBounds(cell, grid) || (!shielded && isBlocked(board, cell)) || isReached(reach.will, cell, i + 1)) safe = false
    else if (i < steps - 1 && !isBlocked(board, cell) && !(tunnelCellSet.size > 0 && tunnelCellSet.has(cellKey(cell)))) {
      setBlocked(board, cell, true)
      laid.push(cell)
    }
  }
  let space = -1
  if (safe) {
    const opened = shielded && isBlocked(board, cell)
    if (opened) setBlocked(board, cell, false)
    space = countFrom(board, cell, cap)
    if (opened) setBlocked(board, cell, true)
  }
  for (const each of laid) setBlocked(board, each, false)
  return { space, cell: safe ? cell : null, contested }
}

// The ways a snake can go next tick: any but straight back.
function legalDirections(snake: SnakeEntity): Direction[] {
  return ALL_DIRECTIONS.filter((direction) => !isOppositeDirection(direction, snake.direction))
}

// True only when every legal (non-180°) direction is unsafe within the snake's own lookahead -
// used to decide when a held Scales is worth popping preemptively (see shouldCpuActivateSnakePowerup)
// rather than accepting a move that's about to crash anyway.
function isCornered(snake: SnakeEntity, params: CandidateParams): boolean {
  return legalDirections(snake).every((direction) => candidateSnakeSafety(direction, params).space < 0)
}

// The ways on a CPU chooses between, best room first: in a party the safe ones out of every other head's
// reach, where one of those has about as much room as the best of them all. Boxing itself in to keep clear
// of a head that may well turn elsewhere would be the worse bet, so otherwise it's all of them, as it is in
// a round for two.
function clearOfHeads(scored: ScoredDirection[]): ScoredDirection[] {
  if (!scored.some((s) => s.contested)) return scored
  const clear = scored.filter((s) => s.space >= 0 && !s.contested)
  return clear.length > 0 && scored[0].space - clear[0].space <= CPU_HEAD_CLEARANCE_TOLERANCE_CELLS ? clear : scored
}

// Scores each legal turn (i.e. not a 180° reversal - the same rule applySnakeTurnIntent enforces
// for human input) by how much open space it leads toward, via a flood fill from the resulting
// cell. That's what keeps the CPU from boxing itself in the way a purely-greedy "avoid only the
// very next cell" bot would - a direction whose first step is safe but only opens onto a small
// pocket still scores low. Difficulty modulates how faithfully the CPU follows that score, not how
// fast it reacts - 'hard' always takes the best-scoring move, 'normal'/'easy' sometimes settle for
// a worse one.
//
// Food-seeking is unconditional and difficulty-independent - core to the genre, not an optional
// flourish. Pickup-seeking (difficulty-gated via CPU_POWERUP_AWARENESS) unions in every live
// pickup's cell as an additional target once seeking, so a single tie-break pass covers both
// rather than two competing systems; like food-seeking, it can only ever break a tie among
// directions that already score within tolerance of the best - it can never pull the CPU toward a
// target at the cost of a genuinely safer option.
export function chooseCpuSnakeDirection({ snake, grid, occupied, difficulty, random = Math.random, food, ownSteps = 1, pickups = [], heldPowerup = null, portals = new Map(), tunnelCellSet = new Set(), wrapEdges = false, shielded = false, reach = NO_REACH, board: tickBoard }: ChooseCpuSnakeDirectionParams): Direction {
  const head = snake.body[snake.body.length - 1]
  const candidates = legalDirections(snake)
  const wrapAware = seesWrap(wrapEdges, difficulty)

  // The tick's searches all run on one board, read off `occupied` once.
  const board = tickBoard ?? snakeSearchBoard(grid, occupied, portals, tunnelCellSet, wrapAware)
  const params: CandidateParams = { head, grid, board, ownSteps, cap: CPU_FLOOD_FILL_CAP, portals, tunnelCellSet, wrapEdges: wrapAware, shielded, reach }
  const scored = clearOfHeads(candidates.map((direction) => ({ direction, ...candidateSnakeSafety(direction, params) })).sort((a, b) => b.space - a.space))

  const maxSpace = scored[0].space
  const tiedForBest = scored.filter((s) => s.space === maxSpace)
  // Prefers continuing straight over an equally-good turn, purely so the CPU doesn't zigzag through
  // symmetric open space for no reason - ties on open-space score are common early in a round,
  // before anyone's body has carved up the grid yet.
  let best = (tiedForBest.find((s) => s.direction === snake.direction) ?? tiedForBest[0]).direction

  if (maxSpace >= 0) {
    const targets = new Set(food.map(cellKey))
    const awareness = CPU_POWERUP_AWARENESS[difficulty]
    let tolerance = CPU_FOOD_SEEK_TIE_TOLERANCE_CELLS
    if (awareness.seekPickups && !heldPowerup && pickups.length > 0) {
      for (const pickup of pickups) targets.add(cellKey(pickup.cell))
      tolerance = Math.max(tolerance, awareness.seekTieToleranceCells)
    }
    const tied = scored.filter((s) => s.space >= 0 && maxSpace - s.space <= tolerance)
    if (tied.length > 1) {
      const ranked = tied
        .map((s) => ({ direction: s.direction, dist: s.cell ? distanceFrom(board, s.cell, targets) : null }))
        .filter((s): s is { direction: Direction; dist: number } => s.dist !== null)
        .sort((a, b) => a.dist - b.dist)
      if (ranked.length > 0) best = ranked[0].direction
    }
  }

  if (difficulty === 'hard') return best

  if (difficulty === 'normal') {
    const runnerUp = scored.find((s) => s.direction !== best)
    if (runnerUp && runnerUp.space >= 0 && random() < CPU_NORMAL_SUBOPTIMAL_CHANCE) return runnerUp.direction
    return best
  }

  // 'easy': half the time, ignore the score entirely and take any move that at least survives
  // this step - weak, but not so weak it feels broken by driving straight into a wall on purpose.
  const safeOptions = scored.filter((s) => s.space >= 0)
  if (safeOptions.length > 0 && random() < CPU_EASY_RANDOM_CHANCE) {
    const index = Math.min(safeOptions.length - 1, Math.floor(random() * safeOptions.length))
    return safeOptions[index].direction
  }
  return best
}

// Whether the CPU "notices" it's currently Mesmerized and steers to compensate this tick -
// difficulty gates how often, not whether it's even capable of it. Chances of exactly 0 or 1 skip
// the random() call entirely, so 'easy'/'hard' never consume an extra roll a test wouldn't expect.
function shouldCompensateForMesmerize(difficulty: CpuDifficulty, random: () => number): boolean {
  const chance = CPU_MESMERIZE_COMPENSATION_CHANCE[difficulty]
  if (chance <= 0) return false
  if (chance >= 1) return true
  return random() < chance
}

// One CPU-controlled snake's turn this tick (playSnakeCpus): computes its direction and queues it through the exact same choke point human input goes through
// (applySnakeTurnIntent) - the CPU can't bypass turn-legality rules any more than a human can. A
// no-op (state passed through unchanged) when there's no such snake, it's already dead, or the
// round isn't in progress.
//
// chooseCpuSnakeDirection always reasons about the true best direction, uninverted - it has no idea
// whether it's currently Mesmerized. Whether the CPU compensates is decided first (see
// shouldCompensateForMesmerize): if it does, the flip is skipped entirely (the two inversions would
// just cancel out); if it doesn't "notice," the flip lands exactly as it would against unaware
// human input (see @tastic/input's applyControlInversion, already a dependency via
// keyboardControls.ts).
// `tick` is what the tick's CPUs share (playSnakeCpus hands it theirs, read once), and `settled` the ones
// that have had their turn.
export function applyCpuSnakeTurn(state: SnakeGameState, cpuSnakeId: SnakeId, difficulty: CpuDifficulty, random: () => number = Math.random, tick: SnakeCpuTick = readTick(state, difficulty), settled: readonly SnakeId[] = []): SnakeGameState {
  if (state.phase !== 'playing') return state
  const snake = state.snakes.find((s) => s.id === cpuSnakeId)
  if (!snake || !snake.alive) return state

  const { occupied, portals, tunnelCellSet, board } = tick
  const rawDirection = chooseCpuSnakeDirection({
    snake,
    grid: state.grid,
    occupied,
    difficulty,
    random,
    food: state.food,
    ownSteps: stepsForSnake(snake.effects),
    pickups: state.pickups,
    heldPowerup: snake.heldPowerup,
    portals,
    tunnelCellSet,
    wrapEdges: state.wrapEdges,
    shielded: isShielded(snake, state),
    reach: headReach(state, snake, portals, settled),
    board
  })
  const mesmerized = snake.effects.control?.type === 'mesmerize'
  const compensates = mesmerized && shouldCompensateForMesmerize(difficulty, random)
  const direction = mesmerized && !compensates ? applyControlInversion(rawDirection, true) : rawDirection
  // It decides afresh every tick from its real heading, so its decision replaces a turn it queued on
  // an earlier tick (only left over while it's frozen) rather than queuing behind it.
  const fresh = snake.pendingDirection === null ? state : { ...state, snakes: state.snakes.map((s) => (s.id === cpuSnakeId ? { ...s, ...NO_TURNS } : s)) }
  return applySnakeTurnIntent(fresh, cpuSnakeId, direction)
}

// Decides whether the CPU should activate its held powerup this tick - a difficulty-gated
// heuristic layer (see CPU_POWERUP_AWARENESS) on top of the same flood-fill space assessment
// chooseCpuSnakeDirection already uses, not a separate lookahead system. Each branch reasons only
// about its own held type; there's no "pick the best of several held items" question since the
// single-slot inventory means at most one is ever held.
export function shouldCpuActivateSnakePowerup(state: SnakeGameState, cpuSnakeId: SnakeId, difficulty: CpuDifficulty, random: () => number = Math.random, tick: SnakeCpuTick = readTick(state, difficulty)): boolean {
  const cpu = state.snakes.find((s) => s.id === cpuSnakeId)
  if (!cpu || !cpu.alive) return false
  const held = cpu.heldPowerup
  if (!held) return false

  const awareness = CPU_POWERUP_AWARENESS[difficulty]
  const { portals, tunnelCellSet, wrapAware, board } = tick
  const paramsFor = (snake: SnakeEntity): CandidateParams => ({ head: snake.body[snake.body.length - 1], grid: state.grid, board, ownSteps: stepsForSnake(snake.effects), cap: CPU_FLOOD_FILL_CAP, portals, tunnelCellSet, wrapEdges: wrapAware })

  if (held === 'scales' && awareness.defensiveCounters) return isCornered(cpu, paramsFor(cpu))

  if (held === 'sidewind' && awareness.opportunisticSelfUse) {
    return !cpu.effects.speed && candidateSnakeSafety(cpu.pendingDirection ?? cpu.direction, paramsFor(cpu)).space > POWERUP_CPU_SIDEWIND_MIN_SPACE
  }

  if ((held === 'mesmerize' || held === 'frenzy' || held === 'coldblood' || held === 'constrict') && awareness.offensiveUse) {
    const target = aimedAt(state.snakes, cpuSnakeId)
    if (!target) return false
    const targetSpace = candidateSnakeSafety(target.pendingDirection ?? target.direction, paramsFor(target)).space
    return (targetSpace >= 0 && targetSpace < POWERUP_CPU_OFFENSIVE_SPACE_THRESHOLD) || random() < POWERUP_CPU_OFFENSIVE_FALLBACK_CHANCE
  }

  return false
}

// Delegates to the exact same applySnakePowerupActivation a human's tap goes through -
// CPU-awareness is purely a decision layer on top (see shouldCpuActivateSnakePowerup), mirroring
// how applyCpuSnakeTurn above delegates to applySnakeTurnIntent.
export function applyCpuSnakePowerupActivation(state: SnakeGameState, cpuSnakeId: SnakeId, difficulty: CpuDifficulty, random: () => number = Math.random, tick: SnakeCpuTick = readTick(state, difficulty)): SnakeGameState {
  if (state.phase !== 'playing') return state
  if (!shouldCpuActivateSnakePowerup(state, cpuSnakeId, difficulty, random, tick)) return state
  return applySnakePowerupActivation(state, cpuSnakeId)
}

// The CPUs' whole tick, as the round hook plays it (useSnakeState.ts): each of theirs still in, in seat
// order, its powerup first (if there are any this round) and then its turn, so its activation, its move
// and the tick that plays them all commit together. They share one read of the board, made again only when
// a powerup changed it (a Constrict).
export function playSnakeCpus(state: SnakeGameState, cpuSeats: readonly SnakeId[], difficulty: CpuDifficulty, powerups: boolean, random: () => number = Math.random): SnakeGameState {
  if (state.phase !== 'playing') return state
  let next = state
  let tick: SnakeCpuTick | null = null
  const settled: SnakeId[] = []
  for (const { id, alive } of state.snakes) {
    if (!alive || !cpuSeats.includes(id)) continue
    tick ??= readTick(next, difficulty)
    const before = next
    const activated = powerups ? applyCpuSnakePowerupActivation(before, id, difficulty, random, tick) : before
    if (activated.snakes.some((s, i) => s.body !== before.snakes[i].body)) tick = readTick(activated, difficulty)
    next = applyCpuSnakeTurn(activated, id, difficulty, random, tick, settled)
    settled.push(id)
  }
  return next
}
