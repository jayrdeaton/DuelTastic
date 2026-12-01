import { ALL_DIRECTIONS, cellKey, isInBounds, isOppositeDirection, stepCell, wrapCell } from '@tastic/grid'
import { applyControlInversion } from '@tastic/input'

import { CPU_CLEAR_OF_HEADS_ROOM, CPU_EASY_RANDOM_CHANCE, CPU_FLOOD_FILL_CAP, CPU_HACK_COMPENSATION_CHANCE, CPU_NORMAL_SUBOPTIMAL_CHANCE, CPU_POWERUP_AWARENESS, POWERUP_CPU_OFFENSIVE_FALLBACK_CHANCE, POWERUP_CPU_OFFENSIVE_SPACE_THRESHOLD, POWERUP_CPU_OVERDRIVE_MIN_SPACE } from '@/games/trap/constants/game'
import { CpuDifficulty, Direction, GameState, GridCell, GridSize, Overpass, Player, PlayerState, PowerupPickup, PowerupType } from '@/games/trap/types'
import { nearestRider } from '@/shared/match/nearestRider'
import { countFrom, distanceFrom, isBlocked, makeSearchBoard, type SearchBoard, setBlocked } from '@/shared/searchBoard'

import { applyActivation, applyTurnIntent, buildOccupiedSet, buildPortalLookup, seatsIn, stepsFor } from './gameEngine'
import { axisOf, isOnOverpass, stepKey } from './overpass'

// The CPU, for any seat: seat 2 of a round for two, or any of a party's but player 1's. All of a round's
// are of one level.

// What every CPU in the round reads the board by.
interface CpuView {
  difficulty: CpuDifficulty
  // The tick's searches all run on one board, every CPU's: each puts it back as it found it.
  board: SearchBoard
  portals: ReadonlyMap<string, GridCell>
  // Whether it knows the edges wrap, where they do (see viewOf).
  wrapEdges: boolean
  random: () => number
}

// Deliberately gated to 'hard' only, not a blanket read of the raw setting - easy/normal keep
// treating the edge as a wall even when it isn't, which reads as in-character weakness for those
// tiers (see shared/match/loadout.tsx's CPU_DIFFICULTY_OPTIONS: Drone/Bot aren't supposed to be sharp) rather
// than an unfinished feature, while Mainframe - this game's own "final boss" - is expected to actually
// know the board. That goes for how much room it thinks another rider has too: an edge-unaware read of
// one near a wrapped edge could misjudge it as cornered when it's not, which would be just as wrong a
// reason to fire an offensive powerup as misjudging its own escape route.
function viewOf(grid: GridSize, occupied: ReadonlySet<string>, difficulty: CpuDifficulty, random: () => number, portals: ReadonlyMap<string, GridCell>, wrapEdges: boolean, overpass: Overpass | null): CpuView {
  const wrapAware = wrapEdges && difficulty === 'hard'
  return { difficulty, board: makeSearchBoard(grid, occupied, portals, wrapAware, overpass), portals, wrapEdges: wrapAware, random }
}

export interface ChooseCpuDirectionParams {
  player: PlayerState
  grid: GridSize
  occupied: ReadonlySet<string>
  difficulty: CpuDifficulty
  random?: () => number
  // How many cells THIS player itself advances this tick (see gameEngine.ts's stepsFor) - a
  // boosted CPU needs its own safety lookahead to walk the same number of cells ahead, or a
  // direction that's only safe for 1 cell but crashes on the 2nd (while boosted) would misscore as
  // safe. Defaults to 1 (today's behavior) for every existing call site/test.
  ownSteps?: number
  // Powerup awareness, both optional/defaulted so existing call sites/tests are unaffected.
  pickups?: PowerupPickup[]
  heldPowerup?: PowerupType | null
  // Portal-aware pathing (see gameEngine.ts's buildPortalLookup) - optional/defaulted so existing
  // call sites/tests (predating portals) are unaffected.
  portals?: ReadonlyMap<string, GridCell>
  // The Overpass's crossing (see utils/overpass.ts), so the CPU reads a trail on one level as no
  // hazard to the other and goes straight while it's on it - optional/defaulted (none) so existing
  // call sites/tests are unaffected.
  overpass?: Overpass | null
  // The round's true Settings.wrapEdges - optional/defaulted (false) so existing call
  // sites/tests are unaffected. This is the ground truth, not a per-difficulty decision: whether
  // it's actually USED is gated to 'hard' (see viewOf), same "truth flows in, the difficulty-indexed
  // logic decides how much of it to use" shape CPU_POWERUP_AWARENESS already uses for
  // pickups/shield/offense above it.
  wrapEdges?: boolean
  // Whether this player's Shield covers this tick (see types.ts's ShieldEffect): trails, walls
  // and pillars are then no hazard, only the edge, so the CPU rides through them toward open space.
  shielded?: boolean
}

// The cells other riders' heads could be in on the tick about to be played, each under its stepKey, to
// the first sub-step one could get there on (see headsReach).
type Reach = ReadonlyMap<string, number>

interface CandidateParams {
  head: GridCell
  board: SearchBoard
  ownSteps: number
  cap: number
  portals: ReadonlyMap<string, GridCell>
  wrapEdges: boolean
  shielded?: boolean
  reach?: Reach | null
}

// One step: round the edge where it wraps and out of a portal's exit, as tickGame's own movement
// resolves it, so the CPU's lookahead can never disagree with what actually happens on a real crossing.
function stepOn(cell: GridCell, direction: Direction, { board, portals, wrapEdges }: Pick<CandidateParams, 'board' | 'portals' | 'wrapEdges'>): GridCell {
  let next = stepCell(cell, direction)
  if (wrapEdges && !isInBounds(next, board.grid)) next = wrapCell(next, board.grid)
  return portals.size > 0 ? (portals.get(cellKey(next)) ?? next) : next
}

// A way to go: how much room there is past it (-1 for a crash), where it lands (null for a crash), and
// whether another rider's head could be in a cell it steps into (only ever in a party).
interface Candidate {
  space: number
  cell: GridCell | null
  contested: boolean
}

// Walks `ownSteps` cells ahead in `direction` from `head`, treating each intermediate cell as
// occupied for the next step's own check (mirroring gameEngine.ts's tickGame sub-step semantics),
// then flood-fills from wherever that lands. Unsafe (space -1, cell null) if any of those steps
// would be out of bounds or already occupied. `board` is the tick's (shared/searchBoard.ts's makeSearchBoard),
// made from the same `portals`, `overpass` and `wrapEdges`, and is as it was once this returns. On the
// Overpass each step is checked and laid on its level (utils/overpass.ts's
// stepKey), as tickGame does, and the space is counted on from the level it lands on. `wrapEdges` is
// the caller's, already gated by difficulty.
// `shielded` lets every step through an occupied cell, as a Shield does, and counts the space from
// wherever it lands as if that cell were open, so riding through a trail scores the room on its far
// side.
function candidateSafety(direction: Direction, params: CandidateParams): Candidate {
  const { head, board, ownSteps, cap, shielded = false, reach = null } = params
  const axis = axisOf(direction)
  const laid: GridCell[] = []
  let cell = head
  let safe = true
  let contested = false
  const steps = Math.max(1, ownSteps)
  for (let i = 0; i < steps; i++) {
    cell = stepOn(cell, direction, params)
    if (!isInBounds(cell, board.grid) || (!shielded && isBlocked(board, cell, axis))) {
      safe = false
      break
    }
    // A cell it's in before another rider could be is that rider's to keep out of.
    const reachedOn = reach?.get(stepKey(cell, axis, board.overpass))
    if (reachedOn !== undefined && reachedOn <= i + 1) contested = true
    if (i < steps - 1 && !isBlocked(board, cell, axis)) {
      setBlocked(board, cell, true, axis)
      laid.push(cell)
    }
  }
  let space = -1
  if (safe) {
    const opened = shielded && isBlocked(board, cell, axis)
    if (opened) setBlocked(board, cell, false, axis)
    space = countFrom(board, cell, cap, axis)
    if (opened) setBlocked(board, cell, true, axis)
  }
  for (const each of laid) setBlocked(board, each, false, axis)
  return { space, cell: safe ? cell : null, contested }
}

// Whether `player`'s Shield covers the tick tickGame plays next (it compares against state.tick + 1).
function isShielded(player: PlayerState, tick: number): boolean {
  return player.effects.shield !== null && tick + 1 <= player.effects.shield.expiresAtTick
}

// The ways `player` can go next tick: any but straight back, or only straight on while its head is
// on the Overpass's crossing (tickGame holds a turn there until it's off).
function legalDirections(player: PlayerState, overpass: Overpass | null): Direction[] {
  if (isOnOverpass(player.trail[player.trail.length - 1], overpass)) return [player.direction]
  return ALL_DIRECTIONS.filter((direction) => !isOppositeDirection(direction, player.direction))
}

// The way `player` will actually go next tick: its queued turn, unless the crossing holds it.
function nextDirection(player: PlayerState, overpass: Overpass | null): Direction {
  return isOnOverpass(player.trail[player.trail.length - 1], overpass) ? player.direction : (player.pendingDirection ?? player.direction)
}

// True only when every legal (non-180°) direction is unsafe within the player's own lookahead -
// used to decide when a held Shield is worth popping preemptively (see activates) rather
// than accepting a move that's about to crash anyway.
function isCornered(player: PlayerState, overpass: Overpass | null, params: CandidateParams): boolean {
  return legalDirections(player, overpass).every((direction) => candidateSafety(direction, params).space < 0)
}

// Where every other rider still in could get to on the tick about to be played, for a party's CPU to keep
// its head out of. Null in a round for two, whose CPU reads nothing but the room there is.
function headsReach(state: GameState, seat: Player, view: CpuView): Reach | null {
  if (state.seats.length === 2) return null
  const { overpass, players, tick } = state
  const shielded = isShielded(players[seat]!, tick)
  const reach = new Map<string, number>()
  for (const other of seatsIn(state)) {
    const rider = players[other]!
    // A Shield wins a head-on with a rider that has none.
    if (other === seat || (shielded && !isShielded(rider, tick))) continue
    const steps = stepsFor(rider.effects)
    for (const direction of legalDirections(rider, overpass)) {
      let cell = rider.trail[rider.trail.length - 1]
      for (let step = 1; step <= steps; step++) {
        cell = stepOn(cell, direction, view)
        const key = stepKey(cell, axisOf(direction), overpass)
        reach.set(key, Math.min(step, reach.get(key) ?? step))
      }
    }
  }
  return reach
}

// Leaves out the ways another rider's head could meet this one's, as long as one of the rest is about as
// good as the best of all (they're in order, best first). Every way in a round for two.
function clearOfHeads<C extends Candidate>(scored: C[]): C[] {
  const clear = scored.filter(({ contested }) => !contested)
  return clear.length > 0 && clear[0].space >= scored[0].space * CPU_CLEAR_OF_HEADS_ROOM ? clear : scored
}

// Scores each legal turn (i.e. not a 180° reversal - same rule the reducer enforces for human
// input, see gameEngine.ts) by how much open space it leads toward, via a flood fill from the
// resulting cell. That's what keeps the bot from boxing itself in the way a purely-greedy "avoid
// only the very next cell" bot would - a direction whose first step is safe but only opens onto a
// small pocket still scores low. Difficulty modulates how faithfully the bot follows that score,
// not how fast it reacts (see useGameState.ts) - 'hard' always takes the best-scoring move,
// 'normal'/'easy' sometimes settle for a worse one.
//
// In a party, a way another rider's head could meet it is out when there's one as good without
// (clearOfHeads), at every level: two CPUs after the same box, or the same gap, otherwise meet head-on.
//
// Powerup-seeking (difficulty-gated via CPU_POWERUP_AWARENESS) only ever breaks a tie among
// directions that already score within `seekTieToleranceCells` of the best - it can never pull the
// bot toward a pickup at the cost of a genuinely safer option, which is what keeps existing
// survival behavior stable with powerups on.
export function chooseCpuDirection({ player, grid, occupied, difficulty, random = Math.random, ownSteps = 1, pickups = [], heldPowerup = null, portals = new Map(), overpass = null, wrapEdges = false, shielded = false }: ChooseCpuDirectionParams): Direction {
  const view = viewOf(grid, occupied, difficulty, random, portals, wrapEdges, overpass)
  return chooseDirection(view, player, { ownSteps, pickups, heldPowerup, shielded, reach: null })
}

function chooseDirection(view: CpuView, player: PlayerState, { ownSteps, pickups, heldPowerup, shielded, reach }: { ownSteps: number; pickups: PowerupPickup[]; heldPowerup: PowerupType | null; shielded: boolean; reach: Reach | null }): Direction {
  const { difficulty, board, portals, wrapEdges, random } = view
  const params: CandidateParams = { head: player.trail[player.trail.length - 1], board, ownSteps, cap: CPU_FLOOD_FILL_CAP, portals, wrapEdges, shielded, reach }
  const candidates = legalDirections(player, board.overpass).map((direction) => ({ direction, ...candidateSafety(direction, params) }))
  const scored = clearOfHeads(candidates.sort((a, b) => b.space - a.space))

  const maxSpace = scored[0].space
  const tiedForBest = scored.filter((s) => s.space === maxSpace)
  // Prefers continuing straight over an equally-good turn, purely so the bot doesn't zigzag
  // through symmetric open space for no reason - ties on open-space score are common early in a
  // round, when nothing has carved up the grid yet.
  let best = (tiedForBest.find((s) => s.direction === player.direction) ?? tiedForBest[0]).direction

  const awareness = CPU_POWERUP_AWARENESS[difficulty]
  if (awareness.seekPickups && !heldPowerup && pickups.length > 0 && maxSpace >= 0) {
    const targets = new Set(pickups.map((pu) => cellKey(pu.cell)))
    const tied = scored.filter((s) => s.space >= 0 && maxSpace - s.space <= awareness.seekTieToleranceCells)
    if (tied.length > 1) {
      const ranked = tied
        .map((s) => ({ direction: s.direction, dist: s.cell ? distanceFrom(board, s.cell, targets, CPU_FLOOD_FILL_CAP, axisOf(s.direction)) : null }))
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

// Whether the CPU "notices" it's currently Hack'd and steers to compensate this tick - difficulty
// gates how often, not whether it's even capable of it (see CPU_HACK_COMPENSATION_CHANCE's own
// comment: this is a decision-quality knob, same as every other difficulty-gated choice here, not
// a reaction-speed one). Chances of exactly 0 or 1 skip the random() call entirely, so 'easy'/'hard'
// never consume an extra roll a test wouldn't expect.
function shouldCompensateForHack(difficulty: CpuDifficulty, random: () => number): boolean {
  const chance = CPU_HACK_COMPENSATION_CHANCE[difficulty]
  if (chance <= 0) return false
  if (chance >= 1) return true
  return random() < chance
}

// What a CPU's decision is made on besides the state itself.
export interface CpuOptions {
  // What's taken, and the round's portals: built from the state when left out (buildOccupiedSet,
  // buildPortalLookup).
  occupied?: ReadonlySet<string>
  portals?: ReadonlyMap<string, GridCell>
  // The round's own Settings.wrapEdges. Which levels know it is viewOf's to say.
  wrapEdges?: boolean
  random?: () => number
}

function viewOfState(state: GameState, difficulty: CpuDifficulty, { occupied = buildOccupiedSet(state.players, state.obstacles, state.overpass), portals = buildPortalLookup(state.portals), wrapEdges = false, random = Math.random }: CpuOptions): CpuView {
  return viewOf(state.grid, occupied, difficulty, random, portals, wrapEdges, state.overpass)
}

// Whether a CPU has anything to decide: it's in, in a round being played.
function isRiding(state: GameState, seat: Player): boolean {
  return state.phase === 'playing' && state.players[seat]!.alive
}

// On the crossing it can only go straight, and a turn queued there would wait until it's off, decided
// on a board that's moved on by then: it decides once it's off.
function canTurn(state: GameState, seat: Player): boolean {
  return isRiding(state, seat) && !isOnOverpass(state.players[seat]!.trail.at(-1)!, state.overpass)
}

// Queues a CPU's chosen turn the same way a human input source would (see turnIntent.ts) -
// applyTurnIntent still owns the actual reversal/no-op/phase/alive guards, so the bot can't bypass
// those rules just by going through a different call site than human input does.
//
// chooseDirection always reasons about the true best direction, uninverted - it has no idea
// whether it's currently Hack'd. Left uncorrected, blindly applying Hack's flip on top of that
// choice (the same way a human's own swipe gets flipped) reliably steers the CPU into a wall
// whenever the actual best escape happens to be lateral - a free kill, not an earned one. So
// whether the CPU compensates is decided first (see shouldCompensateForHack): if it does, the flip
// is skipped entirely (the two inversions - its own deliberate counter-steer and the automatic one
// applyControlInversion would otherwise apply - would just cancel out, so there's nothing to
// actually invert); if it doesn't "notice," the flip lands exactly as it would against unaware
// human input.
function turn(state: GameState, seat: Player, view: CpuView): GameState {
  const player = state.players[seat]!
  const rawDirection = chooseDirection(view, player, { ownSteps: stepsFor(player.effects), pickups: state.pickups, heldPowerup: player.heldPowerup, shielded: isShielded(player, state.tick), reach: headsReach(state, seat, view) })
  const hacked = player.effects.control?.type === 'hack'
  const compensates = hacked && shouldCompensateForHack(view.difficulty, view.random)
  const direction = hacked && !compensates ? applyControlInversion(rawDirection, true) : rawDirection
  // It decides afresh every tick from its real heading, so its decision replaces a turn it queued
  // on an earlier tick (only left over while it's frozen) rather than queuing behind it.
  const fresh = player.pendingDirection === null ? state : { ...state, players: { ...state.players, [seat]: { ...player, pendingDirection: null, queuedDirection: null } } }
  return applyTurnIntent(fresh, seat, direction)
}

// One CPU's turn on its own (playCpus is every CPU's whole tick).
export function applyCpuTurn(state: GameState, seat: Player, difficulty: CpuDifficulty, options: CpuOptions = {}): GameState {
  return canTurn(state, seat) ? turn(state, seat, viewOfState(state, difficulty, options)) : state
}

// Decides whether a CPU should activate its held powerup this tick - a difficulty-gated
// heuristic layer (see CPU_POWERUP_AWARENESS) on top of the same flood-fill space assessment
// chooseDirection already uses, not a separate lookahead system. Each branch reasons only about
// its own held type; there's no "pick the best of several held items" question since the
// single-slot inventory (see gameEngine.ts's applyActivation) means at most one is ever held.
function activates(state: GameState, seat: Player, view: CpuView): boolean {
  const cpu = state.players[seat]!
  const held = cpu.heldPowerup
  if (!held) return false

  const awareness = CPU_POWERUP_AWARENESS[view.difficulty]
  const { board, portals, wrapEdges, random } = view
  const overpass = state.overpass
  const own: CandidateParams = { head: cpu.trail[cpu.trail.length - 1], board, ownSteps: stepsFor(cpu.effects), cap: CPU_FLOOD_FILL_CAP, portals, wrapEdges }

  if (held === 'shield' && awareness.defensiveCounters) {
    return isCornered(cpu, overpass, own)
  }
  if (held === 'overdrive' && awareness.opportunisticSelfUse) {
    return !cpu.effects.speed && candidateSafety(nextDirection(cpu, overpass), own).space > POWERUP_CPU_OVERDRIVE_MIN_SPACE
  }
  if ((held === 'hack' || held === 'overclock' || held === 'stasis' || held === 'prune') && awareness.offensiveUse) {
    // Whoever it would hit (applyActivation): the other rider, or in a party the nearest still in.
    const target = nearestRider(seat, seatsIn(state), (each) => state.players[each]!.trail.at(-1)!)
    if (target === null) return false
    const rider = state.players[target]!
    const space = candidateSafety(nextDirection(rider, overpass), { ...own, head: rider.trail[rider.trail.length - 1], ownSteps: stepsFor(rider.effects) }).space
    return (space >= 0 && space < POWERUP_CPU_OFFENSIVE_SPACE_THRESHOLD) || random() < POWERUP_CPU_OFFENSIVE_FALLBACK_CHANCE
  }
  return false
}

export function shouldCpuActivate(state: GameState, seat: Player, difficulty: CpuDifficulty, options: CpuOptions = {}): boolean {
  return state.players[seat]!.heldPowerup !== null && activates(state, seat, viewOfState(state, difficulty, options))
}

// Delegates to the exact same applyActivation a human's tap goes through - CPU-awareness is
// purely a decision layer on top (see activates), mirroring how turn above delegates to
// applyTurnIntent.
export function applyCpuActivation(state: GameState, seat: Player, difficulty: CpuDifficulty, options: CpuOptions = {}): GameState {
  return isRiding(state, seat) && shouldCpuActivate(state, seat, difficulty, options) ? applyActivation(state, seat) : state
}

// The CPUs' whole tick, as the round hook plays it (useGameState.ts): the powerup of each still in, in
// seat order, then the turn of each, every one decided on the board as it is after that (a Prune cuts a
// trail back). With what's occupied then, for the tickGame call that follows. All of them read one
// occupied set and one search board, read again only when a powerup cuts a trail.
export function playCpus(state: GameState, cpuSeats: readonly Player[], difficulty: CpuDifficulty, { powerups, ...options }: { powerups: boolean } & Omit<CpuOptions, 'occupied'>): { state: GameState; occupied: ReadonlySet<string> } {
  let occupied = buildOccupiedSet(state.players, state.obstacles, state.overpass)
  const cpus = cpuSeats.filter((seat) => isRiding(state, seat))
  if (cpus.length === 0) return { state, occupied }

  let view = viewOfState(state, difficulty, { ...options, occupied })
  let played = state
  if (powerups) {
    for (const seat of cpus) {
      if (!activates(played, seat, view)) continue
      const before = played
      played = applyActivation(before, seat)
      if (before.seats.every((each) => played.players[each]!.trail === before.players[each]!.trail)) continue
      occupied = buildOccupiedSet(played.players, played.obstacles, played.overpass)
      view = viewOfState(played, difficulty, { ...options, occupied })
    }
  }
  for (const seat of cpus) {
    if (canTurn(played, seat)) played = turn(played, seat, view)
  }
  return { state: played, occupied }
}
