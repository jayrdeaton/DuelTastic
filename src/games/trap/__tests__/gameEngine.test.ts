import { MIN_TRAIL_LENGTH_BEFORE_TRIM, POWERUP_ALL_TYPES, POWERUP_EDGE_MARGIN_CELLS, POWERUP_EFFECT_DURATION_TICKS, POWERUP_PRUNE_FRACTION, SPEED_RAMP_DECREMENT_MS, SPEED_RAMP_INTERVAL_MS, SPEED_RAMP_MIN_INTERVAL_MS } from '@/games/trap/constants/game'
import { GameState, GridCell, Overpass, PlayerEffects, PlayerState } from '@/games/trap/types'
import { applyActivation, applyTurnIntent, buildOccupiedSet, buildPortalLookup, computeTickIntervalMs, createInitialGameState, startPlaying, tickGame } from '@/games/trap/utils/gameEngine'
import { GRID_CELL_PX } from '@/shared/match/constants'

// Fills in the fields every fixture needs regardless of what it's actually testing, so each call
// site only has to spell out what's relevant to it.
function ps(overrides: Partial<PlayerState> & Pick<PlayerState, 'trail' | 'direction'>): PlayerState {
  return { pendingDirection: null, queuedDirection: null, alive: true, color: '#000', heldPowerup: null, effects: { speed: null, control: null, shield: null }, crashCell: null, ...overrides }
}

function makeState(overrides: Partial<GameState> = {}): GameState {
  const base: GameState = {
    phase: 'playing',
    grid: { cols: 10, rows: 10 },
    seats: [1, 2],
    players: {
      1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6' }),
      2: ps({ trail: [{ x: 7, y: 5 }], direction: 'left', color: '#EF4444' })
    },
    out: {},
    outcome: null,
    tick: 0,
    pickups: [],
    obstacles: [],
    portals: [],
    overpass: null,
    unsafeCells: []
  }
  return { ...base, ...overrides }
}

describe('createInitialGameState', () => {
  it('starts in the onboarding phase with two alive players and no outcome', () => {
    const state = createInitialGameState(200, 200, 'faceToFace', { 1: '#3B82F6', 2: '#EF4444' }, GRID_CELL_PX.medium, true)
    expect(state.phase).toBe('onboarding')
    expect(state.outcome).toBeNull()
    expect(state.players[1].alive).toBe(true)
    expect(state.players[2].alive).toBe(true)
    expect(state.players[1].color).toBe('#3B82F6')
    expect(state.players[2].color).toBe('#EF4444')
    expect(state.players[1].heldPowerup).toBeNull()
    expect(state.players[1].effects).toEqual({ speed: null, control: null, shield: null })
    expect(state.pickups).toEqual([])
  })

  it("defaults to no obstacles when arenaVariant is omitted, matching the 'open' variant explicitly", () => {
    const omitted = createInitialGameState(200, 200, 'faceToFace', { 1: '#3B82F6', 2: '#EF4444' }, GRID_CELL_PX.medium, true)
    const open = createInitialGameState(200, 200, 'faceToFace', { 1: '#3B82F6', 2: '#EF4444' }, GRID_CELL_PX.medium, true, 'open')
    expect(omitted.obstacles).toEqual([])
    expect(open.obstacles).toEqual([])
  })

  it("populates obstacles for 'pillars'/'gauntlet' on a board large enough to clear the arena minimums, never on either player's own starting head cell", () => {
    for (const arenaVariant of ['pillars', 'gauntlet'] as const) {
      const state = createInitialGameState(390, 844, 'faceToFace', { 1: '#3B82F6', 2: '#EF4444' }, GRID_CELL_PX.small, true, arenaVariant)
      expect(state.obstacles.length).toBeGreaterThan(0)
      const p1Head = state.players[1].trail[0]
      const p2Head = state.players[2].trail[0]
      for (const cell of state.obstacles) {
        expect(cell).not.toEqual(p1Head)
        expect(cell).not.toEqual(p2Head)
      }
    }
  })
})

describe('createInitialGameState safe-area margin', () => {
  it('defaults to no unsafeCells when safeAreaInsetsPx is omitted', () => {
    const state = createInitialGameState(200, 200, 'faceToFace', { 1: '#3B82F6', 2: '#EF4444' }, 10, true)
    expect(state.unsafeCells).toEqual([])
  })

  it('marks no cells unsafe when safeAreaInsetsPx is explicitly all-zero', () => {
    const state = createInitialGameState(200, 200, 'faceToFace', { 1: '#3B82F6', 2: '#EF4444' }, 10, true, 'open', { top: 0, right: 0, bottom: 0, left: 0 })
    expect(state.unsafeCells).toEqual([])
  })

  it('marks the ceil(inset/cellPx) cells along each edge unsafe, and none of the interior', () => {
    // A 10x10 grid at cellPx=10: a 25px top inset and 15px left inset round up to 3 and 2 cells
    // respectively (ceil(25/10)=3, ceil(15/10)=2) - anything less than a full cell of overlap still
    // counts as unsafe, since a pickup only partially clear of the notch/Dynamic Island/speaker
    // cutout is still partially hidden by it.
    const state = createInitialGameState(100, 100, 'faceToFace', { 1: '#3B82F6', 2: '#EF4444' }, 10, true, 'open', { top: 25, right: 0, bottom: 0, left: 15 })
    const unsafe = new Set(state.unsafeCells.map((c) => `${c.x},${c.y}`))
    expect(state.grid).toEqual({ cols: 10, rows: 10 })
    // Top margin (y < 3) and left margin (x < 2) are unsafe, everywhere else isn't.
    expect(unsafe.has('5,0')).toBe(true)
    expect(unsafe.has('5,2')).toBe(true)
    expect(unsafe.has('0,5')).toBe(true)
    expect(unsafe.has('1,5')).toBe(true)
    expect(unsafe.has('5,3')).toBe(false)
    expect(unsafe.has('2,5')).toBe(false)
    expect(unsafe.has('9,9')).toBe(false)
  })
})

describe('startPlaying', () => {
  it('transitions onboarding -> playing', () => {
    const state = createInitialGameState(200, 200, 'faceToFace', { 1: '#3B82F6', 2: '#EF4444' }, GRID_CELL_PX.medium, true)
    expect(startPlaying(state).phase).toBe('playing')
  })

  it('is a no-op once already playing', () => {
    const state = makeState()
    expect(startPlaying(state)).toBe(state)
  })
})

describe('applyTurnIntent', () => {
  it('queues a valid turn', () => {
    const state = makeState()
    const next = applyTurnIntent(state, 1, 'up')
    expect(next.players[1].pendingDirection).toBe('up')
  })

  it('ignores a 180° reversal into the trail', () => {
    const state = makeState()
    const next = applyTurnIntent(state, 1, 'left')
    expect(next).toBe(state)
    expect(next.players[1].pendingDirection).toBeNull()
  })

  it('ignores a turn matching the current heading (no-op)', () => {
    const state = makeState()
    const next = applyTurnIntent(state, 1, 'right')
    expect(next).toBe(state)
  })

  it('ignores turns outside the playing phase', () => {
    const state = makeState({ phase: 'onboarding' })
    expect(applyTurnIntent(state, 1, 'up')).toBe(state)
  })

  it('ignores turns for an eliminated player', () => {
    const state = makeState({ players: { ...makeState().players, 1: { ...makeState().players[1], alive: false } } })
    expect(applyTurnIntent(state, 1, 'up')).toBe(state)
  })

  describe('two swipes inside one tick', () => {
    // Heading right from (2,5) in makeState.
    it('takes a quick U-turn as both turns, one a tick, instead of dropping the second', () => {
      let state = applyTurnIntent(applyTurnIntent(makeState(), 1, 'up'), 1, 'left')
      expect(state.players[1].pendingDirection).toBe('up')
      expect(state.players[1].queuedDirection).toBe('left')
      state = tickGame(state)
      expect(state.players[1].trail.at(-1)).toEqual({ x: 2, y: 4 })
      expect(state.players[1].pendingDirection).toBe('left')
      expect(state.players[1].queuedDirection).toBeNull()
      state = tickGame(state)
      expect(state.players[1].trail.at(-1)).toEqual({ x: 1, y: 4 })
      expect(state.players[1].direction).toBe('left')
      expect(state.players[1].pendingDirection).toBeNull()
    })

    it('takes a step to the side: up one cell, then on the way it was going', () => {
      let state = applyTurnIntent(applyTurnIntent(makeState(), 1, 'up'), 1, 'right')
      state = tickGame(tickGame(state))
      expect(state.players[1].trail.slice(-2)).toEqual([
        { x: 2, y: 4 },
        { x: 3, y: 4 }
      ])
      expect(state.players[1].direction).toBe('right')
    })

    it('changes the queued turn on a swipe back the other way, rather than queuing a reversal', () => {
      const state = applyTurnIntent(applyTurnIntent(makeState(), 1, 'up'), 1, 'down')
      expect(state.players[1].pendingDirection).toBe('down')
      expect(state.players[1].queuedDirection).toBeNull()
    })

    it('changes the second turn on a swipe back the other way from it', () => {
      const state = applyTurnIntent(applyTurnIntent(applyTurnIntent(makeState(), 1, 'up'), 1, 'left'), 1, 'right')
      expect(state.players[1].pendingDirection).toBe('up')
      expect(state.players[1].queuedDirection).toBe('right')
    })

    it('drops a third turn, and a repeat of a queued one', () => {
      const queued = applyTurnIntent(applyTurnIntent(makeState(), 1, 'up'), 1, 'left')
      expect(applyTurnIntent(queued, 1, 'down')).toBe(queued)
      expect(applyTurnIntent(queued, 1, 'up')).toBe(queued)
      expect(applyTurnIntent(queued, 1, 'left')).toBe(queued)
      const one = applyTurnIntent(makeState(), 1, 'up')
      expect(applyTurnIntent(one, 1, 'up')).toBe(one)
    })

    it('never turns back into the trail, whatever order the swipes come in', () => {
      const directions = ['up', 'down', 'left', 'right'] as const
      for (const a of directions) {
        for (const b of directions) {
          for (const c of directions) {
            let state = makeState({ grid: { cols: 20, rows: 20 }, players: { ...makeState().players, 1: ps({ trail: [{ x: 10, y: 10 }], direction: 'right' }), 2: ps({ trail: [{ x: 0, y: 0 }], direction: 'down' }) } })
            state = applyTurnIntent(applyTurnIntent(applyTurnIntent(state, 1, a), 1, b), 1, c)
            for (let i = 0; i < 3; i++) {
              const before = state.players[1].direction
              state = tickGame(state)
              expect(state.players[1].alive).toBe(true)
              expect(state.players[1].direction === 'left' && before === 'right').toBe(false)
              expect(state.players[1].direction === 'right' && before === 'left').toBe(false)
              expect(state.players[1].direction === 'up' && before === 'down').toBe(false)
              expect(state.players[1].direction === 'down' && before === 'up').toBe(false)
            }
          }
        }
      }
    })

    it('clears both turns when the round ends', () => {
      const state = applyTurnIntent(applyTurnIntent(makeState({ players: { ...makeState().players, 1: ps({ trail: [{ x: 9, y: 5 }], direction: 'right' }) } }), 2, 'up'), 2, 'right')
      const next = tickGame(state)
      expect(next.phase).toBe('roundOver')
      expect(next.players[2].pendingDirection).toBeNull()
      expect(next.players[2].queuedDirection).toBeNull()
    })
  })

  it('still lets a frozen (Stasis) player queue a turn for whenever they unfreeze', () => {
    const state = makeState({ players: { ...makeState().players, 1: { ...makeState().players[1], effects: { speed: { type: 'stasis', multiplier: 0, expiresAtTick: 50 }, control: null, shield: null } } } })
    const next = applyTurnIntent(state, 1, 'up')
    expect(next.players[1].pendingDirection).toBe('up')
  })
})

describe('tickGame', () => {
  it('advances both heads by one cell when there is no collision', () => {
    const state = makeState()
    const next = tickGame(state)
    expect(next.phase).toBe('playing')
    expect(next.players[1].trail).toEqual([
      { x: 2, y: 5 },
      { x: 3, y: 5 }
    ])
    expect(next.players[2].trail).toEqual([
      { x: 7, y: 5 },
      { x: 6, y: 5 }
    ])
  })

  it('applies a queued pendingDirection and clears it', () => {
    const state = makeState({ players: { ...makeState().players, 1: { ...makeState().players[1], pendingDirection: 'up' } } })
    const next = tickGame(state)
    expect(next.players[1].direction).toBe('up')
    expect(next.players[1].pendingDirection).toBeNull()
    expect(next.players[1].trail.at(-1)).toEqual({ x: 2, y: 4 })
  })

  it('crashes a player who steps off the edge of the grid - the other player wins', () => {
    const state = makeState({
      players: {
        1: ps({ trail: [{ x: 0, y: 5 }], direction: 'left', color: '#3B82F6' }),
        2: ps({ trail: [{ x: 7, y: 5 }], direction: 'left', color: '#EF4444' })
      }
    })
    const next = tickGame(state)
    expect(next.phase).toBe('roundOver')
    expect(next.outcome).toEqual({ type: 'win', winner: 2 })
    expect(next.players[1].alive).toBe(false)
    expect(next.players[2].alive).toBe(true)
  })

  it('sets crashCell to the off-grid destination on an out-of-bounds crash, even though trail itself is not extended there', () => {
    const state = makeState({
      players: {
        1: ps({ trail: [{ x: 0, y: 5 }], direction: 'left', color: '#3B82F6' }),
        2: ps({ trail: [{ x: 7, y: 5 }], direction: 'left', color: '#EF4444' })
      }
    })
    const next = tickGame(state)
    expect(next.players[1].crashCell).toEqual({ x: -1, y: 5 })
    expect(next.players[1].trail).toEqual([{ x: 0, y: 5 }])
    expect(next.players[2].crashCell).toBeNull()
  })

  it('crashes a player who turns into their own trail', () => {
    const state = makeState({
      players: {
        1: ps({
          trail: [
            { x: 2, y: 5 },
            { x: 3, y: 5 },
            { x: 3, y: 6 }
          ],
          direction: 'up',
          color: '#3B82F6'
        }),
        2: ps({ trail: [{ x: 7, y: 0 }], direction: 'left', color: '#EF4444' })
      }
    })
    // Heading 'up' from (3,6) steps back onto (3,5), which is already in player 1's own trail.
    const next = tickGame(state)
    expect(next.outcome).toEqual({ type: 'win', winner: 2 })
  })

  it('crashes a player who drives into the opponent trail', () => {
    const state = makeState({
      players: {
        1: ps({ trail: [{ x: 4, y: 5 }], direction: 'right', color: '#3B82F6' }),
        2: ps({
          trail: [
            { x: 8, y: 5 },
            { x: 7, y: 5 },
            { x: 6, y: 5 },
            { x: 5, y: 5 }
          ],
          direction: 'up',
          color: '#EF4444'
        })
      }
    })
    const next = tickGame(state)
    expect(next.outcome).toEqual({ type: 'win', winner: 2 })
    expect(next.players[1].alive).toBe(false)
  })

  it('sets crashCell to the same collision cell trail is extended to on an in-bounds crash', () => {
    const state = makeState({
      players: {
        1: ps({ trail: [{ x: 4, y: 5 }], direction: 'right', color: '#3B82F6' }),
        2: ps({
          trail: [
            { x: 8, y: 5 },
            { x: 7, y: 5 },
            { x: 6, y: 5 },
            { x: 5, y: 5 }
          ],
          direction: 'up',
          color: '#EF4444'
        })
      }
    })
    const next = tickGame(state)
    expect(next.players[1].crashCell).toEqual({ x: 5, y: 5 })
    expect(next.players[1].trail.at(-1)).toEqual({ x: 5, y: 5 })
    expect(next.players[2].crashCell).toBeNull()
  })

  it('crashes a player who drives into a static arena obstacle, the same collision shape as driving into a trail', () => {
    const state = makeState({
      players: {
        1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6' }),
        2: ps({ trail: [{ x: 7, y: 0 }], direction: 'left', color: '#EF4444' })
      },
      obstacles: [{ x: 3, y: 5 }]
    })
    // Explicit occupied, built the same way the app itself would (see gameEngine.ts's own
    // buildOccupiedSet), to isolate this from the default-parameter case tested right below.
    const next = tickGame(state, buildOccupiedSet(state.players, state.obstacles))
    expect(next.phase).toBe('roundOver')
    expect(next.outcome).toEqual({ type: 'win', winner: 2 })
    expect(next.players[1].alive).toBe(false)
    expect(next.players[2].alive).toBe(true)
  })

  it("crashes a player who drives into a static arena obstacle via tickGame's OWN default occupied parameter (no explicit occupied argument), proving the default reads state.obstacles", () => {
    const state = makeState({
      players: {
        1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6' }),
        2: ps({ trail: [{ x: 7, y: 0 }], direction: 'left', color: '#EF4444' })
      },
      obstacles: [{ x: 3, y: 5 }]
    })
    const next = tickGame(state)
    expect(next.phase).toBe('roundOver')
    expect(next.outcome).toEqual({ type: 'win', winner: 2 })
    expect(next.players[1].alive).toBe(false)
    expect(next.players[2].alive).toBe(true)
  })

  it('calls a head-on collision a draw', () => {
    const state = makeState({
      players: {
        1: ps({ trail: [{ x: 4, y: 5 }], direction: 'right', color: '#3B82F6' }),
        2: ps({ trail: [{ x: 6, y: 5 }], direction: 'left', color: '#EF4444' })
      }
    })
    const next = tickGame(state)
    expect(next.phase).toBe('roundOver')
    expect(next.outcome).toEqual({ type: 'draw' })
    expect(next.players[1].alive).toBe(false)
    expect(next.players[2].alive).toBe(false)
  })

  it('calls simultaneous independent crashes a draw', () => {
    const state = makeState({
      grid: { cols: 10, rows: 10 },
      players: {
        1: ps({ trail: [{ x: 0, y: 5 }], direction: 'left', color: '#3B82F6' }),
        2: ps({ trail: [{ x: 9, y: 5 }], direction: 'right', color: '#EF4444' })
      }
    })
    const next = tickGame(state)
    expect(next.outcome).toEqual({ type: 'draw' })
  })

  it('is a no-op once the round is already over', () => {
    const state = makeState({ phase: 'roundOver', outcome: { type: 'draw' } })
    expect(tickGame(state)).toBe(state)
  })

  // Both players head 'up' in parallel, 5 columns apart - never cross or catch each other, so
  // every tick below stays crash-free out to the tested tick count.
  function makeParallelState(): GameState {
    return makeState({
      players: {
        1: ps({ trail: [{ x: 2, y: 9 }], direction: 'up', color: '#3B82F6' }),
        2: ps({ trail: [{ x: 7, y: 9 }], direction: 'up', color: '#EF4444' })
      }
    })
  }

  it('increments tick every advancing call, defaulting trailSpeedRate to 1 (never trims)', () => {
    let state = makeParallelState()
    for (let i = 1; i <= 4; i++) {
      state = tickGame(state)
      expect(state.tick).toBe(i)
      expect(state.players[1].trail).toHaveLength(i + 1)
    }
  })

  it('trims the trail tail on ticks needed to hold a sub-1 trailSpeedRate, keeping length below tick count', () => {
    let state = makeParallelState()
    for (let i = 0; i < 8; i++) {
      state = tickGame(state, undefined, 0.5)
    }
    // 8 ticks at a 0.5 growth rate nominally trims on ticks 2, 4, 6, 8 - but the first two land
    // while the trail is still at/under MIN_TRAIL_LENGTH_BEFORE_TRIM (5) and get skipped (see the
    // grace-period test below), so only 2 of the 4 nominally-due trims actually apply: net length =
    // 1 (start) + 8 (appends) - 2 (trims actually applied) = 7.
    expect(state.players[1].trail).toHaveLength(7)
    expect(state.players[2].trail).toHaveLength(7)
  })

  it('never trims below MIN_TRAIL_LENGTH_BEFORE_TRIM, regardless of how low trailSpeedRate is', () => {
    let state = makeParallelState()
    // A rate this low would nominally trim on almost every tick - the trail should still just grow
    // like the untrimmed default (one cell per tick, no trims at all) until it clears the minimum.
    for (let i = 0; i < MIN_TRAIL_LENGTH_BEFORE_TRIM - 1; i++) {
      state = tickGame(state, undefined, 0.1)
      expect(state.players[1].trail).toHaveLength(i + 2)
    }
  })

  it('never trims on the tick a player crashes, even under a sub-1 trailSpeedRate', () => {
    const state = makeState({
      players: {
        1: ps({ trail: [{ x: 0, y: 5 }], direction: 'left', color: '#3B82F6' }),
        2: ps({ trail: [{ x: 7, y: 5 }], direction: 'left', color: '#EF4444' })
      }
    })
    const next = tickGame(state, undefined, 0.5)
    expect(next.players[1].trail).toEqual([{ x: 0, y: 5 }])
  })

  describe('powerup speed effects', () => {
    it('Overdrive covers 2 cells in a single tickGame call', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6', effects: { speed: { type: 'overdrive', multiplier: 2, expiresAtTick: 100 }, control: null, shield: null } }),
          2: ps({ trail: [{ x: 0, y: 0 }], direction: 'down', color: '#EF4444' })
        }
      })
      const next = tickGame(state)
      expect(next.phase).toBe('playing')
      expect(next.players[1].trail).toEqual([
        { x: 2, y: 5 },
        { x: 3, y: 5 },
        { x: 4, y: 5 }
      ])
    })

    it('catches a crash on the second sub-step of a boosted player, within one tickGame call', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6', effects: { speed: { type: 'overdrive', multiplier: 2, expiresAtTick: 100 }, control: null, shield: null } }),
          // Player 2's own trail leaves (4,5) occupied - clear of player 1's first step (3,5), but
          // exactly where their second step lands.
          2: ps({
            trail: [
              { x: 6, y: 5 },
              { x: 5, y: 5 },
              { x: 4, y: 5 }
            ],
            direction: 'up',
            color: '#EF4444'
          })
        }
      })
      const next = tickGame(state)
      expect(next.phase).toBe('roundOver')
      expect(next.outcome).toEqual({ type: 'win', winner: 2 })
      // First sub-step succeeded (3,5) before the second sub-step's crash into (4,5).
      expect(next.players[1].trail).toEqual([
        { x: 2, y: 5 },
        { x: 3, y: 5 },
        { x: 4, y: 5 }
      ])
    })

    it('Stasis fully skips movement for a tick, and leaves the queued direction pending (not yet resolved)', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', pendingDirection: 'up', color: '#3B82F6', effects: { speed: { type: 'stasis', multiplier: 0, expiresAtTick: 100 }, control: null, shield: null } }),
          2: ps({ trail: [{ x: 0, y: 0 }], direction: 'down', color: '#EF4444' })
        }
      })
      const next = tickGame(state)
      expect(next.players[1].trail).toEqual([{ x: 2, y: 5 }])
      // `direction` stays pinned to the pre-freeze value - the player hasn't actually moved 'up'
      // yet, so nothing has invalidated 'right' as the reference for the next opposite-turn check.
      expect(next.players[1].direction).toBe('right')
      expect(next.players[1].pendingDirection).toBe('up')
    })

    it('resolves the queued direction into `direction` on the tick a frozen player actually unfreezes and steps', () => {
      // expiresAtTick 1 means the Stasis effect is still the active speed effect for computing this
      // very tick's step count (0 steps, tick 0 -> 1) - it only actually clears via `expire()` at
      // the end of that same tick, so the player only starts moving normally on the tick after.
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', pendingDirection: 'up', color: '#3B82F6', effects: { speed: { type: 'stasis', multiplier: 0, expiresAtTick: 1 }, control: null, shield: null } }),
          2: ps({ trail: [{ x: 0, y: 0 }], direction: 'down', color: '#EF4444' })
        }
      })
      const frozenTick = tickGame(state)
      expect(frozenTick.players[1].trail).toEqual([{ x: 2, y: 5 }])
      expect(frozenTick.players[1].direction).toBe('right')
      expect(frozenTick.players[1].pendingDirection).toBe('up')
      expect(frozenTick.players[1].effects.speed).toBeNull()

      const next = tickGame(frozenTick)
      expect(next.players[1].trail).toEqual([
        { x: 2, y: 5 },
        { x: 2, y: 4 }
      ])
      expect(next.players[1].direction).toBe('up')
      expect(next.players[1].pendingDirection).toBeNull()
    })

    // Regression test for a reported bug: travelling left, frozen by Stasis, swipe up then swipe
    // right (each individually legal against the direction at the moment of the swipe) used to
    // compound into a full 180° once both swipes had each been resolved into `direction` on their
    // own frozen tick - so the player came out of Stasis still trailed to their right and
    // immediately died stepping back into their own trail. The second turn waits behind the first
    // instead (the turn queue, see applyTurnIntent), so the player comes out of Stasis going up and
    // only then turns right, exactly as it would if the player were never frozen at all.
    it('never lets two turns queued across separate frozen ticks compound into an unnoticed 180°', () => {
      let state = makeState({
        players: {
          1: ps({
            trail: [
              { x: 4, y: 5 },
              { x: 3, y: 5 },
              { x: 2, y: 5 }
            ],
            direction: 'left',
            color: '#3B82F6',
            effects: { speed: { type: 'stasis', multiplier: 0, expiresAtTick: 100 }, control: null, shield: null }
          }),
          2: ps({ trail: [{ x: 0, y: 0 }], direction: 'down', color: '#EF4444' })
        }
      })

      // First swipe while frozen: 'up' is legal (not opposite of 'left').
      state = applyTurnIntent(state, 1, 'up')
      expect(state.players[1].pendingDirection).toBe('up')

      // A frozen tick passes - still no movement, and (with the fix) `direction` stays 'left'.
      state = tickGame(state)
      expect(state.players[1].direction).toBe('left')
      expect(state.players[1].pendingDirection).toBe('up')

      // Second swipe while still frozen: 'right' IS opposite of the player's real direction
      // ('left'), so it never replaces 'up': it waits behind it.
      state = applyTurnIntent(state, 1, 'right')
      expect(state.players[1].pendingDirection).toBe('up')
      expect(state.players[1].queuedDirection).toBe('right')

      // Out of Stasis: up first, then right, a quarter turn each.
      state = { ...state, players: { ...state.players, 1: { ...state.players[1], effects: { speed: null, control: null, shield: null } } } }
      state = tickGame(state)
      expect(state.players[1].alive).toBe(true)
      expect(state.players[1].direction).toBe('up')
      expect(state.players[1].trail.at(-1)).toEqual({ x: 2, y: 4 })
      state = tickGame(state)
      expect(state.players[1].alive).toBe(true)
      expect(state.players[1].direction).toBe('right')
      expect(state.players[1].trail.at(-1)).toEqual({ x: 3, y: 4 })
    })

    it('clears a speed effect once its expiresAtTick has passed', () => {
      const state = makeState({
        tick: 4,
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6', effects: { speed: { type: 'overdrive', multiplier: 2, expiresAtTick: 5 }, control: null, shield: null } }),
          2: ps({ trail: [{ x: 0, y: 0 }], direction: 'down', color: '#EF4444' })
        }
      })
      const next = tickGame(state)
      expect(next.tick).toBe(5)
      expect(next.players[1].effects.speed).toBeNull()
    })
  })

  describe('Shield', () => {
    it('negates a trail-collision, keeps the shield, and destroys the broken trail back to the break point', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6', effects: { speed: null, control: null, shield: { expiresAtTick: 100 } } }),
          // Player 1's next cell (3,5) is player 2's own CURRENT head - the edge case where the
          // break point is the trail owner's own last cell, which trimTrailAtCell must clamp so at
          // least that head cell survives.
          2: ps({
            trail: [
              { x: 6, y: 5 },
              { x: 5, y: 5 },
              { x: 4, y: 5 },
              { x: 3, y: 5 }
            ],
            direction: 'up',
            color: '#EF4444'
          })
        }
      })
      const next = tickGame(state)
      expect(next.phase).toBe('playing')
      expect(next.players[1].alive).toBe(true)
      expect(next.players[1].effects.shield).toEqual({ expiresAtTick: 100 })
      expect(next.players[1].trail).toEqual([
        { x: 2, y: 5 },
        { x: 3, y: 5 }
      ])
      // Trimmed back to just its own head - trimTrailAtCell's clamp, since the break point here
      // was player 2's own last trail cell.
      expect(next.players[2].trail).toEqual([
        { x: 3, y: 5 },
        { x: 3, y: 4 }
      ])
    })

    it('wins a head-on outright when only one side is shielded, keeping that shield', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 4, y: 5 }], direction: 'right', color: '#3B82F6', effects: { speed: null, control: null, shield: { expiresAtTick: 100 } } }),
          2: ps({ trail: [{ x: 6, y: 5 }], direction: 'left', color: '#EF4444' })
        }
      })
      const next = tickGame(state)
      expect(next.outcome).toEqual({ type: 'win', winner: 1 })
      expect(next.players[1].alive).toBe(true)
      expect(next.players[1].effects.shield).toEqual({ expiresAtTick: 100 })
      expect(next.players[2].alive).toBe(false)
    })

    it('still calls a head-on a draw when both sides are shielded', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 4, y: 5 }], direction: 'right', color: '#3B82F6', effects: { speed: null, control: null, shield: { expiresAtTick: 100 } } }),
          2: ps({ trail: [{ x: 6, y: 5 }], direction: 'left', color: '#EF4444', effects: { speed: null, control: null, shield: { expiresAtTick: 100 } } })
        }
      })
      const next = tickGame(state)
      expect(next.outcome).toEqual({ type: 'draw' })
    })

    it('does not protect against leaving the arena', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 0, y: 5 }], direction: 'left', color: '#3B82F6', effects: { speed: null, control: null, shield: { expiresAtTick: 100 } } }),
          2: ps({ trail: [{ x: 7, y: 0 }], direction: 'down', color: '#EF4444' })
        }
      })
      const next = tickGame(state)
      expect(next.outcome).toEqual({ type: 'win', winner: 2 })
    })

    it('lasts its full time, breaking through every trail it hits', () => {
      // Player 2 stands frozen at the end of a U its trail makes across player 1's row, so
      // player 1 hits it twice: at (4,5), then again at (6,5).
      const frozen: PlayerEffects = { speed: { type: 'stasis', multiplier: 0, expiresAtTick: 100 }, control: null, shield: null }
      let state = makeState({
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6', effects: { speed: null, control: null, shield: { expiresAtTick: 100 } } }),
          2: ps({
            trail: [
              { x: 4, y: 3 },
              { x: 4, y: 4 },
              { x: 4, y: 5 },
              { x: 4, y: 6 },
              { x: 5, y: 6 },
              { x: 6, y: 6 },
              { x: 6, y: 5 },
              { x: 6, y: 4 }
            ],
            direction: 'up',
            color: '#EF4444',
            effects: frozen
          })
        }
      })
      for (let i = 0; i < 5; i++) state = tickGame(state)
      expect(state.phase).toBe('playing')
      expect(state.players[1].alive).toBe(true)
      expect(state.players[1].effects.shield).toEqual({ expiresAtTick: 100 })
      expect(state.players[1].trail.at(-1)).toEqual({ x: 7, y: 5 })
      expect(state.players[2].trail).toEqual([{ x: 6, y: 4 }])
    })

    it('rides through an arena wall, however thick', () => {
      let state = makeState({
        obstacles: [
          { x: 4, y: 5 },
          { x: 5, y: 5 }
        ],
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6', effects: { speed: null, control: null, shield: { expiresAtTick: 100 } } }),
          2: ps({ trail: [{ x: 7, y: 0 }], direction: 'down', color: '#EF4444' })
        }
      })
      for (let i = 0; i < 4; i++) state = tickGame(state)
      expect(state.phase).toBe('playing')
      expect(state.players[1].trail).toEqual([
        { x: 2, y: 5 },
        { x: 3, y: 5 },
        { x: 4, y: 5 },
        { x: 5, y: 5 },
        { x: 6, y: 5 }
      ])
      expect(state.players[1].effects.shield).toEqual({ expiresAtTick: 100 })
    })

    it('stops protecting once it runs out', () => {
      const state = makeState({
        obstacles: [{ x: 4, y: 5 }],
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6', effects: { speed: null, control: null, shield: { expiresAtTick: 1 } } }),
          2: ps({ trail: [{ x: 7, y: 0 }], direction: 'down', color: '#EF4444' })
        }
      })
      const afterLastTick = tickGame(state)
      expect(afterLastTick.players[1].effects.shield).toBeNull()
      expect(tickGame(afterLastTick).outcome).toEqual({ type: 'win', winner: 2 })
    })
  })

  describe('powerup pickups', () => {
    function stateWithPickup(pickupCell: GridCell, overrides: Partial<GameState> = {}): GameState {
      return makeState({
        pickups: [{ id: 'pu-test', type: 'overdrive', cell: pickupCell }],
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6' }),
          2: ps({ trail: [{ x: 0, y: 0 }], direction: 'down', color: '#EF4444' })
        },
        ...overrides
      })
    }

    it('collects a pickup into heldPowerup, only when powerups are enabled', () => {
      const state = stateWithPickup({ x: 3, y: 5 })
      const next = tickGame(state, undefined, 1, POWERUP_ALL_TYPES)
      expect(next.players[1].heldPowerup).toBe('overdrive')
    })

    it('leaves the pickup on the board when powerups are disabled', () => {
      const state = stateWithPickup({ x: 3, y: 5 })
      const next = tickGame(state, undefined, 1, [])
      expect(next.players[1].heldPowerup).toBeNull()
      expect(next.pickups).toHaveLength(1)
    })

    it('replaces the currently held powerup when driving over a new one', () => {
      const state = stateWithPickup({ x: 3, y: 5 }, { players: { 1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6', heldPowerup: 'shield' }), 2: ps({ trail: [{ x: 0, y: 0 }], direction: 'down', color: '#EF4444' }) } })
      const next = tickGame(state, undefined, 1, POWERUP_ALL_TYPES)
      expect(next.players[1].heldPowerup).toBe('overdrive')
      // The board dropping to 0 pickups immediately triggers the "always at least one" spawn (see
      // its own describe block below) - asserting the original is gone, not that the board is
      // empty, since a replacement appearing right away is expected, not a bug.
      expect(next.pickups.some((pu) => pu.id === 'pu-test')).toBe(false)
    })

    it('collects a pickup by driving through any cell within its collection radius, not just its exact cell', () => {
      // Player 1 steps to (3,5); the pickup sits one cell further out at (4,5) - outside an exact
      // match, but within POWERUP_COLLECT_RADIUS_CELLS of (3,5).
      const state = stateWithPickup({ x: 4, y: 5 })
      const next = tickGame(state, undefined, 1, POWERUP_ALL_TYPES)
      expect(next.players[1].heldPowerup).toBe('overdrive')
      expect(next.pickups.some((pu) => pu.id === 'pu-test')).toBe(false)
    })

    it('does not collect a pickup outside its collection radius', () => {
      const state = stateWithPickup({ x: 5, y: 5 })
      const next = tickGame(state, undefined, 1, POWERUP_ALL_TYPES)
      expect(next.players[1].heldPowerup).toBeNull()
      expect(next.pickups).toHaveLength(1)
    })

    it('never spawns pickups when powerups are disabled', () => {
      const state = makeState({ tick: 10, pickups: [] })
      const next = tickGame(state, undefined, 1, [], () => 0)
      expect(next.pickups).toEqual([])
    })

    // Like a single apple in Snake - exactly one pickup is ever on the board, and a replacement
    // never has to wait out an interval/cooldown once it's gone.
    describe('always keeps exactly one pickup on the board', () => {
      it("spawns the round's very first pickup on tick 1", () => {
        const state = makeState({ tick: 0, pickups: [] })
        const next = tickGame(state, undefined, 1, POWERUP_ALL_TYPES, () => 0)
        expect(next.tick).toBe(1)
        expect(next.pickups).toHaveLength(1)
        expect(POWERUP_ALL_TYPES).toContain(next.pickups[0].type)
      })

      it('replaces a collected pickup immediately, on the very next tick', () => {
        const state = stateWithPickup({ x: 3, y: 5 }, { tick: 1 })
        const next = tickGame(state, undefined, 1, POWERUP_ALL_TYPES, () => 0)
        expect(next.players[1].heldPowerup).toBe('overdrive')
        expect(next.pickups).toHaveLength(1)
      })

      it('never spawns a second pickup while one is already on the board', () => {
        // (5,5) is off both players' paths this tick (player 1 steps to (3,5), player 2 to (0,1)),
        // so the existing pickup is NOT collected - a second should still never appear alongside it.
        const state = stateWithPickup({ x: 5, y: 5 }, { tick: 1 })
        const next = tickGame(state, undefined, 1, POWERUP_ALL_TYPES, () => 0)
        expect(next.pickups).toHaveLength(1)
        expect(next.pickups[0].cell).toEqual({ x: 5, y: 5 })
      })

      it('never spawns somewhere its own collection radius would overlap a trail, even on an otherwise-empty cell', () => {
        // A wall down column 4 of a grid whose only cells clear of the edge margin are row 2, x 2-5.
        // Both players are frozen (Stasis'd) and contribute nothing to `occupied` themselves - it's
        // passed in explicitly here, as exactly this wall - so there's no interference from anyone's
        // own move this tick. (3,2) and (5,2) are individually empty but sit right beside the wall
        // (within collection radius of it); only (2,2), a full cell away, has a genuinely clear
        // collection footprint.
        const frozen: PlayerEffects = { speed: { type: 'stasis', multiplier: 0, expiresAtTick: 100 }, control: null, shield: null }
        const state = makeState({
          grid: { cols: 8, rows: 5 },
          pickups: [],
          players: {
            1: ps({ trail: [{ x: 0, y: 0 }], direction: 'right', effects: frozen }),
            2: ps({ trail: [{ x: 7, y: 4 }], direction: 'left', effects: frozen })
          }
        })
        const occupied = new Set(['4,0', '4,1', '4,2', '4,3', '4,4'])

        for (const random of [() => 0, () => 0.5, () => 0.99]) {
          const next = tickGame(state, occupied, 1, POWERUP_ALL_TYPES, random)
          expect(next.pickups).toHaveLength(1)
          expect(next.pickups[0].cell).toEqual({ x: 2, y: 2 })
        }
      })

      it('never spawns in the outer POWERUP_EDGE_MARGIN_CELLS along any edge, where the glyph would hang over the wall', () => {
        // Players frozen in two corners, so every cell clear of them is otherwise a candidate.
        const frozen: PlayerEffects = { speed: { type: 'stasis', multiplier: 0, expiresAtTick: 100 }, control: null, shield: null }
        const state = makeState({
          pickups: [],
          players: {
            1: ps({ trail: [{ x: 0, y: 0 }], direction: 'right', effects: frozen }),
            2: ps({ trail: [{ x: 9, y: 9 }], direction: 'left', effects: frozen })
          }
        })
        const m = POWERUP_EDGE_MARGIN_CELLS
        const cells = Array.from({ length: 50 }, (_, i) => tickGame(state, undefined, 1, POWERUP_ALL_TYPES, () => i / 50).pickups[0].cell)
        for (const { x, y } of cells) {
          expect(x).toBeGreaterThanOrEqual(m)
          expect(x).toBeLessThan(10 - m)
          expect(y).toBeGreaterThanOrEqual(m)
          expect(y).toBeLessThan(10 - m)
        }
        // The cells just inside the margin are still used.
        expect(cells.some((c) => c.x === m)).toBe(true)
        expect(cells.some((c) => c.x === 10 - m - 1)).toBe(true)
      })

      it('never spawns a pickup directly on a portal cell, even when it would otherwise be the only clear candidate', () => {
        // Inside the edge margin only row 2, x 2-12, is a candidate, and player 1's trail across
        // x 4-10 leaves exactly two cells there with a clear collection footprint - the two portal
        // cells themselves (x=2 and x=12) - so without the portal exclusion, one of THOSE is exactly
        // where this would spawn. Both frozen (Stasis) so `occupied` stays exactly this fixed layout
        // all tick.
        const frozen: PlayerEffects = { speed: { type: 'stasis', multiplier: 0, expiresAtTick: 100 }, control: null, shield: null }
        const state = makeState({
          grid: { cols: 15, rows: 5 },
          pickups: [],
          players: {
            1: ps({ trail: [4, 5, 6, 7, 8, 9, 10].map((x) => ({ x, y: 2 })), direction: 'right', effects: frozen }),
            2: ps({ trail: [{ x: 14, y: 2 }], direction: 'right', effects: frozen })
          },
          portals: [{ a: { x: 2, y: 2 }, b: { x: 12, y: 2 } }]
        })
        const next = tickGame(state, undefined, 1, POWERUP_ALL_TYPES, () => 0)
        expect(next.pickups).toEqual([])
        // Without the portal, one of its cells is where it lands.
        expect(tickGame({ ...state, portals: [] }, undefined, 1, POWERUP_ALL_TYPES, () => 0).pickups[0].cell).toEqual({ x: 2, y: 2 })
      })

      it('never spawns a pickup on a cell inside state.unsafeCells (the device safe-area margin), even when it would otherwise be the only clear candidates', () => {
        // Same layout as the portal-exclusion test above, where the only trail-clear,
        // collection-radius-clear cells are (2,2) and (12,2) - here both are marked unsafe instead of
        // being portal cells, so without the exclusion one of them is exactly where this would spawn.
        const frozen: PlayerEffects = { speed: { type: 'stasis', multiplier: 0, expiresAtTick: 100 }, control: null, shield: null }
        const state = makeState({
          grid: { cols: 15, rows: 5 },
          pickups: [],
          players: {
            1: ps({ trail: [4, 5, 6, 7, 8, 9, 10].map((x) => ({ x, y: 2 })), direction: 'right', effects: frozen }),
            2: ps({ trail: [{ x: 14, y: 2 }], direction: 'right', effects: frozen })
          },
          unsafeCells: [
            { x: 2, y: 2 },
            { x: 12, y: 2 }
          ]
        })
        const next = tickGame(state, undefined, 1, POWERUP_ALL_TYPES, () => 0)
        expect(next.pickups).toEqual([])
        expect(tickGame({ ...state, unsafeCells: [] }, undefined, 1, POWERUP_ALL_TYPES, () => 0).pickups[0].cell).toEqual({ x: 2, y: 2 })
      })
    })
  })

  describe('wrap edges', () => {
    it('re-enters from the opposite edge instead of crashing when wrapEdges is on', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 9, y: 5 }], direction: 'right', color: '#3B82F6' }),
          2: ps({ trail: [{ x: 0, y: 0 }], direction: 'down', color: '#EF4444' })
        }
      })
      const next = tickGame(state, undefined, undefined, undefined, undefined, undefined, true)
      expect(next.phase).toBe('playing')
      expect(next.players[1].alive).toBe(true)
      expect(next.players[1].trail).toEqual([
        { x: 9, y: 5 },
        { x: 0, y: 5 }
      ])
    })

    it('wraps off the left/top edges to the opposite edge too', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 0, y: 5 }], direction: 'left', color: '#3B82F6' }),
          2: ps({ trail: [{ x: 5, y: 9 }], direction: 'down', color: '#EF4444' })
        }
      })
      const next = tickGame(state, undefined, undefined, undefined, undefined, undefined, true)
      expect(next.phase).toBe('playing')
      expect(next.players[1].trail.at(-1)).toEqual({ x: 9, y: 5 })
      expect(next.players[2].trail.at(-1)).toEqual({ x: 5, y: 0 })
    })

    it('still crashes into whatever occupies the wrapped-onto cell, same as any other blocked move', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 9, y: 5 }], direction: 'right', color: '#3B82F6' }),
          2: ps({
            trail: [
              { x: 1, y: 5 },
              { x: 0, y: 5 }
            ],
            direction: 'up',
            color: '#EF4444'
          })
        }
      })
      const next = tickGame(state, undefined, undefined, undefined, undefined, undefined, true)
      expect(next.outcome).toEqual({ type: 'win', winner: 2 })
      expect(next.players[1].alive).toBe(false)
    })

    it('chains into a portal when the wrapped-onto cell happens to be a portal entrance', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 9, y: 5 }], direction: 'right', color: '#3B82F6' }),
          2: ps({ trail: [{ x: 5, y: 0 }], direction: 'right', color: '#EF4444' })
        },
        portals: [{ a: { x: 0, y: 5 }, b: { x: 5, y: 8 } }]
      })
      const next = tickGame(state, undefined, undefined, undefined, undefined, undefined, true)
      expect(next.phase).toBe('playing')
      expect(next.players[1].trail).toEqual([
        { x: 9, y: 5 },
        { x: 5, y: 8 }
      ])
    })
  })

  describe('portals', () => {
    const PORTAL_A = { x: 3, y: 5 }
    const PORTAL_B = { x: 8, y: 2 }
    const PORTALS = [{ a: PORTAL_A, b: PORTAL_B }]

    it("redirects a step onto a portal cell to its paired exit, continuing in the player's own direction - the entrance itself never appears in the trail", () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6' }),
          2: ps({ trail: [{ x: 0, y: 0 }], direction: 'down', color: '#EF4444' })
        },
        portals: PORTALS
      })
      const next = tickGame(state)
      expect(next.phase).toBe('playing')
      expect(next.players[1].trail).toEqual([{ x: 2, y: 5 }, PORTAL_B])
    })

    it('crashes into an already-occupied exit cell, exactly like driving into any other blocked cell', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6' }),
          2: ps({ trail: [PORTAL_B, { x: 7, y: 2 }], direction: 'left', color: '#EF4444' })
        },
        portals: PORTALS
      })
      const next = tickGame(state)
      expect(next.outcome).toEqual({ type: 'win', winner: 2 })
      expect(next.players[1].alive).toBe(false)
    })

    it('calls it an ordinary head-on when both players step onto the same portal entrance in the same sub-step', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6' }), // steps onto PORTAL_A from the west
          2: ps({ trail: [{ x: 3, y: 6 }], direction: 'up', color: '#EF4444' }) // steps onto PORTAL_A from the south
        },
        portals: PORTALS
      })
      const next = tickGame(state)
      expect(next.outcome).toEqual({ type: 'draw' })
      expect(next.players[1].alive).toBe(false)
      expect(next.players[2].alive).toBe(false)
    })

    it('lets two players simultaneously enter opposite ends of the same portal without a head-on - they swap sides, not collide', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6' }), // -> PORTAL_A -> redirected to PORTAL_B
          2: ps({ trail: [{ x: 8, y: 1 }], direction: 'down', color: '#EF4444' }) // -> PORTAL_B -> redirected to PORTAL_A
        },
        portals: PORTALS
      })
      const next = tickGame(state)
      expect(next.phase).toBe('playing')
      expect(next.players[1].alive).toBe(true)
      expect(next.players[2].alive).toBe(true)
      expect(next.players[1].trail.at(-1)).toEqual(PORTAL_B)
      expect(next.players[2].trail.at(-1)).toEqual(PORTAL_A)
    })

    it('a shielded player breaks through a trail sitting on the exit cell, same as breaking through any other wall', () => {
      // Same shape as the plain (non-portal) Shield test above: the break point is deliberately
      // player 2's own CURRENT head (their trail's last/newest cell), so trimTrailAtCell's clamp
      // (never remove the head itself) keeps exactly that one cell, onto which player 2's own
      // unrelated 'right' step this tick then appends normally.
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6', effects: { speed: null, control: null, shield: { expiresAtTick: 100 } } }),
          2: ps({
            trail: [{ x: 6, y: 2 }, { x: 7, y: 2 }, PORTAL_B],
            direction: 'right',
            color: '#EF4444'
          })
        },
        portals: PORTALS
      })
      const next = tickGame(state)
      expect(next.phase).toBe('playing')
      expect(next.players[1].alive).toBe(true)
      expect(next.players[1].effects.shield).toEqual({ expiresAtTick: 100 })
      expect(next.players[1].trail).toEqual([{ x: 2, y: 5 }, PORTAL_B])
      expect(next.players[2].trail).toEqual([PORTAL_B, { x: 9, y: 2 }])
    })

    it('continues correctly on the second sub-step of a boosted player after a first-sub-step portal crossing', () => {
      const state = makeState({
        players: {
          1: ps({ trail: [{ x: 2, y: 5 }], direction: 'right', color: '#3B82F6', effects: { speed: { type: 'overdrive', multiplier: 2, expiresAtTick: 100 }, control: null, shield: null } }),
          2: ps({ trail: [{ x: 0, y: 0 }], direction: 'down', color: '#EF4444' })
        },
        portals: PORTALS
      })
      const next = tickGame(state)
      expect(next.phase).toBe('playing')
      expect(next.players[1].trail).toEqual([{ x: 2, y: 5 }, PORTAL_B, { x: 9, y: 2 }])
    })
  })

  describe('the Overpass', () => {
    // A 4 x 4 crossing in the middle of the 10 x 10 board: riding across (along a row) is over the
    // bridge, riding up or down (along a column) is under it. Hand-placed, see arenas.ts's
    // buildOverpass for the real one.
    const OVERPASS: Overpass = { left: 3, top: 3, right: 6, bottom: 6, over: 'h' }
    const OUT_OF_THE_WAY = ps({ trail: [{ x: 0, y: 9 }], direction: 'up', color: '#EF4444' })

    it('lets a rider going up or down cross a trail going across, on the crossing and nowhere else', () => {
      const players = {
        // Rode across row 4, through the crossing.
        1: ps({
          trail: [
            { x: 2, y: 4 },
            { x: 3, y: 4 },
            { x: 4, y: 4 },
            { x: 5, y: 4 }
          ],
          direction: 'right',
          color: '#3B82F6'
        }),
        // About to ride down into (4,4).
        2: ps({
          trail: [
            { x: 4, y: 2 },
            { x: 4, y: 3 }
          ],
          direction: 'down',
          color: '#EF4444'
        })
      }
      const next = tickGame(makeState({ players, overpass: OVERPASS }))
      expect(next.phase).toBe('playing')
      expect(next.players[2].trail.at(-1)).toEqual({ x: 4, y: 4 })
      // The same crossing anywhere else is a crash.
      expect(tickGame(makeState({ players })).outcome).toEqual({ type: 'win', winner: 1 })
    })

    it('blocks a trail on its own level, the rider’s own included', () => {
      // Rode up column 4 through the crossing, round, and back up the same lane.
      const trail = [
        { x: 4, y: 5 },
        { x: 4, y: 4 },
        { x: 4, y: 3 },
        { x: 4, y: 2 },
        { x: 3, y: 2 },
        { x: 2, y: 2 },
        { x: 2, y: 3 },
        { x: 2, y: 4 },
        { x: 2, y: 5 },
        { x: 2, y: 6 },
        { x: 2, y: 7 },
        { x: 3, y: 7 },
        { x: 4, y: 7 },
        { x: 4, y: 6 }
      ]
      const next = tickGame(makeState({ players: { 1: ps({ trail, direction: 'up', color: '#3B82F6' }), 2: OUT_OF_THE_WAY }, overpass: OVERPASS }))
      expect(next.outcome).toEqual({ type: 'win', winner: 2 })
      expect(next.players[1].crashCell).toEqual({ x: 4, y: 5 })
    })

    it('lets a rider cross its own trail on the other level', () => {
      // Rode across row 5, round, and now down column 4, over its own trail at (4,5).
      const trail = [
        { x: 2, y: 5 },
        { x: 3, y: 5 },
        { x: 4, y: 5 },
        { x: 5, y: 5 },
        { x: 6, y: 5 },
        { x: 7, y: 5 },
        { x: 7, y: 4 },
        { x: 7, y: 3 },
        { x: 7, y: 2 },
        { x: 6, y: 2 },
        { x: 5, y: 2 },
        { x: 4, y: 2 },
        { x: 4, y: 3 },
        { x: 4, y: 4 }
      ]
      const next = tickGame(makeState({ players: { 1: ps({ trail, direction: 'down', color: '#3B82F6' }), 2: OUT_OF_THE_WAY }, overpass: OVERPASS }))
      expect(next.phase).toBe('playing')
      expect(next.players[1].trail.at(-1)).toEqual({ x: 4, y: 5 })
    })

    it('passes two riders over and under each other in one cell, but a head-on on one level is still a draw', () => {
      const crossing = tickGame(
        makeState({
          players: {
            1: ps({ trail: [{ x: 2, y: 4 }], direction: 'right', color: '#3B82F6' }),
            2: ps({ trail: [{ x: 3, y: 3 }], direction: 'down', color: '#EF4444' })
          },
          overpass: OVERPASS
        })
      )
      expect(crossing.phase).toBe('playing')
      expect(crossing.players[1].trail.at(-1)).toEqual({ x: 3, y: 4 })
      expect(crossing.players[2].trail.at(-1)).toEqual({ x: 3, y: 4 })

      const headOn = tickGame(
        makeState({
          players: {
            1: ps({ trail: [{ x: 2, y: 4 }], direction: 'right', color: '#3B82F6' }),
            2: ps({ trail: [{ x: 4, y: 4 }], direction: 'left', color: '#EF4444' })
          },
          overpass: OVERPASS
        })
      )
      expect(headOn.outcome).toEqual({ type: 'draw' })
    })

    it('holds a turn pressed on the crossing until the rider is off it', () => {
      let state = makeState({
        players: {
          1: ps({
            trail: [
              { x: 4, y: 7 },
              { x: 4, y: 6 },
              { x: 4, y: 5 }
            ],
            direction: 'up',
            pendingDirection: 'left',
            color: '#3B82F6'
          }),
          2: OUT_OF_THE_WAY
        },
        overpass: OVERPASS
      })
      // (4,5) to (4,4) and (4,4) to (4,3): straight on, the turn still queued.
      state = tickGame(state)
      state = tickGame(state)
      expect(state.players[1].trail.at(-1)).toEqual({ x: 4, y: 3 })
      expect(state.players[1].direction).toBe('up')
      expect(state.players[1].pendingDirection).toBe('left')
      // Off the crossing at (4,2), still going straight.
      state = tickGame(state)
      expect(state.players[1].trail.at(-1)).toEqual({ x: 4, y: 2 })
      expect(state.players[1].pendingDirection).toBe('left')
      // Now the turn.
      state = tickGame(state)
      expect(state.players[1].trail.at(-1)).toEqual({ x: 3, y: 2 })
      expect(state.players[1].direction).toBe('left')
      expect(state.players[1].pendingDirection).toBeNull()
    })

    it('holds both turns of a quick double swipe on the crossing, then takes them in order', () => {
      let state = makeState({
        players: {
          1: ps({
            trail: [
              { x: 4, y: 6 },
              { x: 4, y: 5 }
            ],
            direction: 'up',
            pendingDirection: 'left',
            queuedDirection: 'down',
            color: '#3B82F6'
          }),
          2: OUT_OF_THE_WAY
        },
        overpass: OVERPASS
      })
      // Straight on to (4,2), past the crossing, both turns still queued.
      for (let i = 0; i < 3; i++) state = tickGame(state)
      expect(state.players[1].trail.at(-1)).toEqual({ x: 4, y: 2 })
      expect(state.players[1].pendingDirection).toBe('left')
      expect(state.players[1].queuedDirection).toBe('down')
      state = tickGame(state)
      expect(state.players[1].trail.at(-1)).toEqual({ x: 3, y: 2 })
      state = tickGame(state)
      expect(state.players[1].trail.at(-1)).toEqual({ x: 3, y: 3 })
      expect(state.players[1].direction).toBe('down')
      expect(state.players[1].pendingDirection).toBeNull()
    })

    it('takes a turn pressed just before the crossing, so a rider can ride in from the side', () => {
      const next = tickGame(
        makeState({
          players: {
            1: ps({
              trail: [
                { x: 2, y: 3 },
                { x: 2, y: 4 }
              ],
              direction: 'down',
              pendingDirection: 'right',
              color: '#3B82F6'
            }),
            2: OUT_OF_THE_WAY
          },
          overpass: OVERPASS
        })
      )
      expect(next.players[1].trail.at(-1)).toEqual({ x: 3, y: 4 })
      expect(next.players[1].direction).toBe('right')
    })

    it('lets a Shield break through a trail on its own level, and leaves the other level’s alone', () => {
      const shield = { speed: null, control: null, shield: { expiresAtTick: 100 } }
      // Player 2's trail, trimmed to start on the crossing, running across row 4.
      const across = [
        { x: 3, y: 4 },
        { x: 4, y: 4 },
        { x: 5, y: 4 },
        { x: 6, y: 4 },
        { x: 7, y: 4 },
        { x: 8, y: 4 }
      ]
      const sameLevel = tickGame(
        makeState({
          players: {
            1: ps({
              trail: [
                { x: 1, y: 4 },
                { x: 2, y: 4 }
              ],
              direction: 'right',
              color: '#3B82F6',
              effects: shield
            }),
            2: ps({ trail: across, direction: 'down', color: '#EF4444' })
          },
          overpass: OVERPASS
        })
      )
      expect(sameLevel.players[1].alive).toBe(true)
      expect(sameLevel.players[2].trail[0]).toEqual({ x: 4, y: 4 })

      const otherLevel = tickGame(
        makeState({
          players: {
            1: ps({
              trail: [
                { x: 4, y: 2 },
                { x: 4, y: 3 }
              ],
              direction: 'down',
              color: '#3B82F6',
              effects: shield
            }),
            2: ps({ trail: across, direction: 'down', color: '#EF4444' })
          },
          overpass: OVERPASS
        })
      )
      expect(otherLevel.players[1].trail.at(-1)).toEqual({ x: 4, y: 4 })
      expect(otherLevel.players[2].trail[0]).toEqual({ x: 3, y: 4 })
    })

    it('never puts a powerup box on the crossing or next to it', () => {
      const big: Overpass = { left: 8, top: 8, right: 11, bottom: 11, over: 'h' }
      for (let i = 0; i < 40; i++) {
        const r = i / 40
        const next = tickGame(
          makeState({
            grid: { cols: 20, rows: 20 },
            players: { 1: ps({ trail: [{ x: 2, y: 2 }], direction: 'right', color: '#3B82F6' }), 2: ps({ trail: [{ x: 17, y: 17 }], direction: 'left', color: '#EF4444' }) },
            overpass: big
          }),
          undefined,
          1,
          ['shield'],
          () => r
        )
        const { x, y } = next.pickups[0].cell
        expect(x >= big.left - 1 && x <= big.right + 1 && y >= big.top - 1 && y <= big.bottom + 1).toBe(false)
      }
    })

    it('is built for the underpass variant and no other', () => {
      expect(createInitialGameState(393, 760, 'faceToFace', { 1: '#3B82F6', 2: '#EF4444' }, GRID_CELL_PX.medium, true, 'underpass').overpass).not.toBeNull()
      expect(createInitialGameState(393, 760, 'faceToFace', { 1: '#3B82F6', 2: '#EF4444' }, GRID_CELL_PX.medium, true, 'portals').overpass).toBeNull()
    })
  })
})

describe('buildPortalLookup', () => {
  it('maps each portal cell to its paired partner, symmetrically', () => {
    const lookup = buildPortalLookup([{ a: { x: 3, y: 5 }, b: { x: 8, y: 2 } }])
    expect(lookup.size).toBe(2)
    expect(lookup.get('3,5')).toEqual({ x: 8, y: 2 })
    expect(lookup.get('8,2')).toEqual({ x: 3, y: 5 })
  })

  it('is empty with no portals', () => {
    expect(buildPortalLookup([]).size).toBe(0)
  })
})

describe('applyActivation', () => {
  function activationState(heldPowerup: PlayerState['heldPowerup'], overrides: Partial<GameState> = {}): GameState {
    return makeState({
      players: {
        1: ps({ trail: Array.from({ length: 20 }, (_, i) => ({ x: i, y: 5 })), direction: 'right', color: '#3B82F6', heldPowerup }),
        2: ps({ trail: Array.from({ length: 20 }, (_, i) => ({ x: i, y: 9 })), direction: 'right', color: '#EF4444' })
      },
      ...overrides
    })
  }

  it('is a no-op outside the playing phase', () => {
    const state = activationState('overdrive', { phase: 'onboarding' })
    expect(applyActivation(state, 1)).toBe(state)
  })

  it('is a no-op with nothing held', () => {
    const state = activationState(null)
    expect(applyActivation(state, 1)).toBe(state)
  })

  it('Overdrive sets a self speed effect and clears the inventory slot', () => {
    const state = activationState('overdrive', { tick: 10 })
    const next = applyActivation(state, 1)
    expect(next.players[1].heldPowerup).toBeNull()
    expect(next.players[1].effects.speed).toEqual({ type: 'overdrive', multiplier: 2, expiresAtTick: 10 + POWERUP_EFFECT_DURATION_TICKS.overdrive })
    expect(next.players[2].effects.speed).toBeNull()
  })

  it('Stasis sets a speed effect with a 0 multiplier on the OPPONENT, not the activator', () => {
    const state = activationState('stasis')
    const next = applyActivation(state, 1)
    expect(next.players[1].effects.speed).toBeNull()
    expect(next.players[2].effects.speed?.multiplier).toBe(0)
  })

  it('Shield sets a self shield effect', () => {
    const state = activationState('shield', { tick: 3 })
    const next = applyActivation(state, 1)
    expect(next.players[1].effects.shield).toEqual({ expiresAtTick: 3 + POWERUP_EFFECT_DURATION_TICKS.shield })
  })

  it('Hack sets a control effect on the OPPONENT, not the activator', () => {
    const state = activationState('hack', { tick: 2 })
    const next = applyActivation(state, 1)
    expect(next.players[1].effects.control).toBeNull()
    expect(next.players[1].heldPowerup).toBeNull()
    expect(next.players[2].effects.control).toEqual({ type: 'hack', expiresAtTick: 2 + POWERUP_EFFECT_DURATION_TICKS.hack })
  })

  it('Overclock sets a speed effect on the OPPONENT, not the activator', () => {
    const state = activationState('overclock', { tick: 2 })
    const next = applyActivation(state, 1)
    expect(next.players[1].effects.speed).toBeNull()
    expect(next.players[2].effects.speed).toEqual({ type: 'overclock', multiplier: 2, expiresAtTick: 2 + POWERUP_EFFECT_DURATION_TICKS.overclock })
  })

  it("Prune trims the OPPONENT's trail proportionally to its own length, leaving the activator's own trail untouched", () => {
    const state = activationState('prune', { players: { 1: { ...activationState('prune').players[1], heldPowerup: 'prune' }, 2: { ...activationState('prune').players[2], heldPowerup: 'overdrive' } } })
    const next = applyActivation(state, 1)
    expect(next.players[1].trail).toHaveLength(20)
    expect(next.players[2].trail).toHaveLength(20 - Math.floor(20 * POWERUP_PRUNE_FRACTION))
    expect(next.players[1].heldPowerup).toBeNull()
    expect(next.players[2].heldPowerup).toBe('overdrive')
  })

  it('a same-axis activation replaces (does not stack with) an existing effect on the target, with a fresh timer', () => {
    // Player 2 is already under a long-lived Overclock (as if just hit earlier), and player 1 now
    // lands a Stasis on them - both are opponent-targeted speed effects, so the fresh one wins.
    const state = activationState('stasis', {
      tick: 20,
      players: {
        1: { ...activationState('stasis').players[1] },
        2: { ...activationState('stasis').players[2], effects: { speed: { type: 'overclock', multiplier: 2, expiresAtTick: 200 }, control: null, shield: null } }
      }
    })
    const next = applyActivation(state, 1)
    expect(next.players[2].effects.speed).toEqual({ type: 'stasis', multiplier: 0, expiresAtTick: 20 + POWERUP_EFFECT_DURATION_TICKS.stasis })
  })
})

describe('computeTickIntervalMs', () => {
  it('returns the base interval when ramping is disabled', () => {
    expect(computeTickIntervalMs(110, 60_000, false)).toBe(110)
  })

  it('shrinks the interval in steps as elapsed time grows', () => {
    expect(computeTickIntervalMs(110, 0, true)).toBe(110)
    expect(computeTickIntervalMs(110, SPEED_RAMP_INTERVAL_MS, true)).toBe(110 - SPEED_RAMP_DECREMENT_MS)
    expect(computeTickIntervalMs(110, SPEED_RAMP_INTERVAL_MS * 2, true)).toBe(110 - SPEED_RAMP_DECREMENT_MS * 2)
  })

  it('never goes below the configured floor', () => {
    expect(computeTickIntervalMs(110, SPEED_RAMP_INTERVAL_MS * 1000, true)).toBe(SPEED_RAMP_MIN_INTERVAL_MS)
  })

  it('honors explicit decrement/floor overrides instead of the reference constants', () => {
    expect(computeTickIntervalMs(110, SPEED_RAMP_INTERVAL_MS, true, 20, 5)).toBe(90)
    expect(computeTickIntervalMs(110, SPEED_RAMP_INTERVAL_MS * 1000, true, 20, 5)).toBe(5)
  })
})

describe('buildOccupiedSet', () => {
  it('includes both players trails plus every obstacle cell', () => {
    const state = makeState({
      obstacles: [
        { x: 0, y: 0 },
        { x: 9, y: 9 }
      ]
    })
    const occupied = buildOccupiedSet(state.players, state.obstacles)
    expect(occupied.has('0,0')).toBe(true)
    expect(occupied.has('9,9')).toBe(true)
    expect(occupied.has('2,5')).toBe(true) // player 1's head
    expect(occupied.has('7,5')).toBe(true) // player 2's head
  })

  it('defaults obstacles to none, matching every pre-existing call site that only ever passed players', () => {
    const state = makeState()
    const occupied = buildOccupiedSet(state.players)
    expect(occupied).toEqual(new Set(['2,5', '7,5']))
  })

  it('keys a trail cell on the Overpass by the level it’s on', () => {
    const players = {
      1: ps({
        trail: [
          { x: 2, y: 4 },
          { x: 3, y: 4 }
        ],
        direction: 'right',
        color: '#3B82F6'
      }),
      2: ps({
        trail: [
          { x: 7, y: 2 },
          { x: 7, y: 3 }
        ],
        direction: 'down',
        color: '#EF4444'
      })
    }
    const occupied = buildOccupiedSet(players, [], { left: 3, top: 3, right: 7, bottom: 7, over: 'h' })
    expect(occupied).toEqual(new Set(['2,4', '3,4|h', '7,2', '7,3|v']))
  })
})
