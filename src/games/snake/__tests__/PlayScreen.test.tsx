import { act, fireEvent, render, screen, within } from '@testing-library/react-native'
import { StyleSheet, type ViewStyle } from 'react-native'

import { SNAKE_CELL_PX } from '@/games/snake/constants/snake'
import PlayScreen from '@/games/snake/PlayScreen'
import { DEFAULT_SETTINGS } from '@/games/snake/settings'
import type { SnakeGameState, SnakeId } from '@/games/snake/types'
import { createInitialSnakeState } from '@/games/snake/utils/snakeEngine'
import { DEFAULT_STATS } from '@/games/snake/utils/statsValidation'

// Snake's play screen around a game: what it does as snakes go out and as a game ends, for a party and (so
// that nothing of it changed) a round for two. The game itself is handed to it.

type Round = { mode: string; settings: typeof DEFAULT_SETTINGS; seats?: readonly SnakeId[]; cpuSeats?: readonly SnakeId[] }
let mockRound: Round
let mockGame: SnakeGameState
let mockAtComputer = false
let mockRoom = false
let mockWindow = { width: 1180, height: 820 }
const mockProps: Record<string, Record<string, unknown>> = {}
const mockRetry = jest.fn()
// The game hook's callbacks never change (useSnakeState).
const mockTurn = jest.fn()
const mockActivate = jest.fn()
const mockHook = { turn: mockTurn, activate: mockActivate, beginPlaying: jest.fn(), retry: mockRetry, tickIntervalMs: 117 }
const mockSound = jest.fn()
const mockBuzz = jest.fn()
const mockRecordRound = jest.fn(() => ({ device: [], profiles: {} }))
const mockFinishParty = jest.fn()
const mockSeatColors = jest.fn()
const mockToasts = jest.fn()
const mockBoardSize = jest.fn()
let mockAsksBeforeLeaving: () => boolean
let mockHeld: boolean

const mockCapture =
  (name: string) =>
  (props: Record<string, unknown>): null => {
    mockProps[name] = props
    return null
  }

jest.mock('@tastic/shell', () => ({
  ...jest.requireActual('@tastic/shell'),
  liveplayActions: { setActivelyPlaying: (value: boolean) => ({ type: 'liveplay', payload: value }) },
  MatchChips: (props: Record<string, unknown>) => mockCapture('chips')(props),
  SEAT_TOAST_STACKS: {},
  SettingsDialog: () => null,
  safeBack: jest.fn(),
  useActiveRound: () => mockRound,
  useAtComputer: () => mockAtComputer,
  useUnlockToasts: () => mockToasts,
  useBackBlock: (held: boolean) => {
    mockHeld = held
    return jest.fn()
  },
  useGuideCovering: () => false,
  usePartySeatColors: (seats: readonly number[], cpuSeats: readonly number[]) => {
    mockSeatColors(seats, cpuSeats)
    return { colors: Object.fromEntries(seats.map((seat) => [seat, ['', '#2196f3', '#f44336', '#4caf50', '#fdd835'][seat]])) }
  },
  useRoomForParty: () => mockRoom,
  useProfiles: () => ({ lastSelected: { 1: 'maya', 2: null, 3: 'leo', 4: null }, profiles: [{ id: 'maya', name: 'Maya' }] })
}))
jest.mock('@rific/auto-paper', () => ({
  ...jest.requireActual('@rific/auto-paper'),
  useAutoPaperTheme: () => ({ dark: true, colors: { primary: '#2196f3', secondary: '#f44336', surface: '#1c1b1f' } }),
  useThemeSettings: () => ({ settings: { color: { primary: '#2196f3', secondary: '#f44336', tertiary: '#9c27b0' } } })
}))
jest.mock('@rific/core', () => ({ ...jest.requireActual('@rific/core'), useSettledWindowDimensions: () => mockWindow }))
jest.mock('@rific/dialogs', () => ({ ...jest.requireActual('@rific/dialogs'), ConfirmDialog: () => null }))
jest.mock('@rific/feedback-press', () => ({ ...jest.requireActual('@rific/feedback-press'), useVibration: () => ({ notification: mockBuzz, selection: jest.fn() }) }))
jest.mock('@rific/toaster', () => ({ ...jest.requireActual('@rific/toaster'), useToast: () => ({ clear: jest.fn() }) }))
jest.mock('@tastic/core', () => ({
  ...jest.requireActual('@tastic/core'),
  useBackgroundPause: () => ({ backgroundPaused: false, resume: jest.fn() }),
  useOrientationState: () => ({ orientationMode: mockWindow.width > mockWindow.height ? 'sideBySide' : 'faceToFace', p1OnRight: false })
}))
jest.mock('@tastic/hud', () => ({
  ...jest.requireActual('@tastic/hud'),
  useQuitConfirmation: (asks: () => boolean) => {
    mockAsksBeforeLeaving = asks
    return { confirmVisible: false, requestBack: jest.fn(), cancelBack: jest.fn() }
  }
}))
jest.mock('react-redux', () => ({ ...jest.requireActual('react-redux'), useDispatch: () => jest.fn() }))
jest.mock('@/games/snake/stats', () => ({ snakeStats: { useSnakeStats: () => ({ recordRoundOutcome: mockRecordRound, stats: mockDefaultStats }) } }))
jest.mock('@/shared/partyStats', () => ({ useFinishPartyRound: () => mockFinishParty }))
// The real score pills, with what they're handed kept.
jest.mock('@/shared/match/Readout', () => {
  const actual = jest.requireActual('@/shared/match/Readout')
  return {
    ...actual,
    Readouts: (props: Record<string, unknown>) => {
      mockCapture('readouts')(props)
      return <actual.Readouts {...props} />
    }
  }
})
jest.mock('@/shared/useGameSound', () => ({ useGameSound: (source: unknown) => () => mockSound(source) }))
jest.mock('@/shared/SeatToasters', () => ({ SeatToasters: (props: Record<string, unknown>) => mockCapture('toasters')(props) }))
jest.mock('@/shared/HeldPowerup', () => ({ HeldPowerup: () => null }))
jest.mock('@/games/snake/components/SnakeBoard', () => ({ SnakeBoard: (props: Record<string, unknown>) => mockCapture('board')(props) }))
jest.mock('@/games/snake/components/GameOverDialog', () => ({ GameOverDialog: (props: Record<string, unknown>) => mockCapture('over')(props) }))
jest.mock('@/games/snake/components/KeyboardInputLayer', () => ({ __esModule: true, default: (props: Record<string, unknown>) => mockCapture('keys')(props) }))
jest.mock('@/games/snake/components/TouchInputLayer', () => ({ __esModule: true, default: (props: Record<string, unknown>) => mockCapture('touch')(props) }))
jest.mock('@/games/snake/components/OnboardingOverlay', () => ({ __esModule: true, default: (props: Record<string, unknown>) => mockCapture('countdown')(props) }))
jest.mock('@/games/snake/hooks/useSnakeState', () => ({
  useSnakeState: (grid: unknown, mode: unknown, _settings: unknown, cpu: unknown, colors: unknown, _cellPx: unknown, _insets: unknown, _paused: unknown, count: unknown, cpuSeats: unknown) => {
    mockBoardSize({ grid, mode, cpu, colors, count, cpuSeats })
    return { ...mockHook, state: mockGame }
  }
}))
const mockDefaultStats = DEFAULT_STATS
const COLORS = { 1: '#2196f3', 2: '#f44336', 3: '#4caf50', 4: '#fdd835' }
const GAME_OVER_SOUND = require('@/games/snake/sounds/retroLaser.wav')

const PARTY: Round = { mode: 'party', settings: { ...DEFAULT_SETTINGS, enabledPowerups: ['frenzy'] }, seats: [1, 2, 3, 4] }
const newGame = (count: 2 | 3 | 4) => createInitialSnakeState({ cols: 60, rows: 40 }, count, { wrapEdges: false, speedTier: 'normal', arenaVariant: 'open', enabledPowerups: [] }, COLORS, () => 0.5)

// The game with some of its snakes dead and scores changed.
function withSnakes(game: SnakeGameState, dead: SnakeId[], scores: Partial<Record<SnakeId, number>> = {}): SnakeGameState {
  return { ...game, snakes: game.snakes.map((s) => ({ ...s, alive: s.alive && !dead.includes(s.id), score: scores[s.id] ?? s.score })) }
}
const ended = (game: SnakeGameState, outcome: SnakeGameState['outcome']): SnakeGameState => ({ ...game, phase: 'roundOver', outcome })

async function start(round: Round, game: SnakeGameState) {
  mockRound = round
  mockGame = game
  const view = await render(<PlayScreen />)
  // The countdown finishing.
  await act(async () => (mockProps.countdown.onComplete as () => void)())
  return async (next: SnakeGameState) => {
    mockGame = next
    await view.rerender(<PlayScreen />)
  }
}
const showResult = () => act(async () => jest.advanceTimersByTime(3000))
const soundsOf = (source: unknown) => mockSound.mock.calls.filter(([each]) => each === source).length

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  for (const name of Object.keys(mockProps)) delete mockProps[name]
  mockAtComputer = false
  mockRoom = false
  mockWindow = { width: 1180, height: 820 }
})
afterEach(() => jest.useRealTimers())

describe('a party', () => {
  it('fills the screen on a tablet unless its Full Screen is off, and no round for two does', async () => {
    const turns = () => (StyleSheet.flatten((screen.getByTestId('board-area').children[0] as unknown as { props: { style: ViewStyle } }).props.style)?.transform as object[]).map((turn) => Object.keys(turn)[0])
    // A game on the grid the window gives.
    const cell = SNAKE_CELL_PX[DEFAULT_SETTINGS.gridSizeTier]
    const onWindow = { ...newGame(4), grid: { cols: Math.floor(mockWindow.width / cell), rows: Math.floor(mockWindow.height / cell) } }
    mockRoom = true
    await start(PARTY, onWindow)
    expect(turns()).toEqual(['scaleX', 'scaleY'])
    await screen.unmount()
    await start({ ...PARTY, settings: { ...PARTY.settings, partyFullScreen: false } }, onWindow)
    expect(turns()).toEqual(['scale'])
    await screen.unmount()
    mockRoom = false
    await start(PARTY, onWindow)
    expect(turns()).toEqual(['scale'])
    await screen.unmount()
    mockRoom = true
    await start({ mode: 'twoPlayer', settings: DEFAULT_SETTINGS }, { ...newGame(2), grid: onWindow.grid })
    expect(turns()).toEqual(['scale'])
  })

  it('lays its countdown, zones and chips out round the screen, whatever its shape', async () => {
    await start(PARTY, newGame(4))
    expect(mockBoardSize).toHaveBeenCalledWith(expect.objectContaining({ mode: 'party', count: 4, colors: COLORS, cpuSeats: [] }))
    const quarters = { 1: { rotation: 0, zone: 'bottomLeft' }, 2: { rotation: 180, zone: 'topRight' }, 3: { rotation: 0, zone: 'bottomRight' }, 4: { rotation: 180, zone: 'topLeft' } }
    expect(mockProps.countdown).toMatchObject({ humanPlayers: [1, 2, 3, 4], seatSpots: quarters, colors: COLORS })
    expect(mockProps.touch).toMatchObject({ humanPlayers: [1, 2, 3, 4], enabled: true, out: {}, currentDirections: { 1: 'up', 2: 'down', 3: 'left', 4: 'right' }, controlInverted: { 1: false, 2: false, 3: false, 4: false } })
    expect(mockProps.keys).toMatchObject({ humanPlayers: [1, 2, 3, 4], controlScheme: DEFAULT_SETTINGS.controlScheme })
    expect(mockProps.board.colors).toEqual(COLORS)
    expect(mockProps.chips).toMatchObject({ faceToFace: true, playing: true })
    for (const seat of [1, 2, 3, 4]) expect(screen.getByTestId(`readout-${seat}`)).toBeTruthy()
  })

  // A pill fades under a rider's head, and a snake's head is the last cell of its body.
  it("fades the score pills by each living snake's head, not its tail", async () => {
    const next = await start(PARTY, newGame(4))
    const body = [
      { x: 3, y: 5 },
      { x: 4, y: 5 },
      { x: 5, y: 5 }
    ]
    const game = withSnakes(mockGame, [2, 3, 4])
    await next({ ...game, snakes: game.snakes.map((s) => (s.id === 1 ? { ...s, body } : s)) })
    const cellPx = (mockProps.readouts.fit as { cellPx: number }).cellPx
    expect(mockProps.readouts.heads).toEqual([{ x: 5.5 * cellPx, y: 5.5 * cellPx }])
  })

  it('fills the window, but for the chips’ band down each side at a computer', async () => {
    mockWindow = { width: 1800, height: 1000 }
    await start(PARTY, newGame(4))
    expect(mockBoardSize.mock.calls[0][0].grid).toEqual({ cols: 100, rows: 55 })
    mockBoardSize.mockClear()
    mockAtComputer = true
    await start(PARTY, newGame(4))
    expect(mockBoardSize.mock.calls[0][0].grid.cols).toBe(Math.floor((1800 - 112) / 18))
    expect(mockProps.chips.faceToFace).toBe(false)
    expect(Object.values(mockProps.countdown.seatSpots as Record<string, { rotation: number }>).map(({ rotation }) => rotation)).toEqual([0, 0, 0, 0])
  })

  it('is laid out again on the size the screen settles at, until it begins', async () => {
    mockRound = PARTY
    mockGame = newGame(4)
    const { cols, rows } = { cols: Math.floor(mockWindow.width / 18), rows: Math.floor(mockWindow.height / 18) }
    const view = await render(<PlayScreen />)
    const layout = () => act(async () => fireEvent(screen.getByTestId('board-area'), 'layout'))
    await layout()
    expect(mockRetry).toHaveBeenCalledTimes(1)

    mockGame = { ...mockGame, grid: { cols, rows } }
    await view.rerender(<PlayScreen />)
    await layout()
    expect(mockRetry).toHaveBeenCalledTimes(1)

    await act(async () => (mockProps.countdown.onComplete as () => void)())
    mockWindow = { width: 1000, height: 700 }
    await view.rerender(<PlayScreen />)
    await layout()
    expect(mockRetry).toHaveBeenCalledTimes(1)
  })

  it('keeps what it hands the input layers and badges the same through a tick', async () => {
    const next = await start(PARTY, newGame(4))
    const before = { ...mockProps.touch }
    await next({ ...mockGame, tick: 1, snakes: mockGame.snakes.map((s) => ({ ...s, body: [...s.body.slice(1), s.body[0]] })) })
    for (const [name, value] of Object.entries(before)) expect(mockProps.touch[name]).toBe(value)
    // A turn is a new heading for one seat and nobody else's.
    await next({ ...mockGame, tick: 2, snakes: mockGame.snakes.map((s) => (s.id === 4 ? { ...s, direction: 'up' as const } : s)) })
    expect(mockProps.touch.currentDirections).toEqual({ 1: 'up', 2: 'down', 3: 'left', 4: 'up' })
    expect(mockProps.touch.controlInverted).toBe(before.controlInverted)
  })

  it('sounds and buzzes for each snake going out, with its place in its own quarter while the rest play on', async () => {
    const next = await start(PARTY, newGame(4))
    expect(screen.queryByText('OUT')).toBeNull()
    await next({ ...withSnakes(mockGame, [3]), out: { 3: 4 } })
    expect(soundsOf(GAME_OVER_SOUND)).toBe(1)
    expect(mockBuzz).toHaveBeenCalledTimes(1)
    expect(within(screen.getByTestId('out-3')).getByText('4TH')).toBeTruthy()
    expect(mockProps.touch).toMatchObject({ enabled: true, out: { 3: 4 } })
    // Nothing more until another does.
    await next({ ...mockGame, tick: 9 })
    expect(soundsOf(GAME_OVER_SOUND)).toBe(1)
    await next({ ...withSnakes(mockGame, [1]), out: { 3: 4, 1: 3 } })
    expect(soundsOf(GAME_OVER_SOUND)).toBe(2)
    expect(within(screen.getByTestId('out-1')).getByText('3RD')).toBeTruthy()
    // The last out ends it, with one crash, and the banners give way to the cards.
    await next(ended({ ...withSnakes(mockGame, [4]), out: { 3: 4, 1: 3, 4: 2 } }, { type: 'win', winner: 2, places: { 1: 3, 2: 1, 3: 4, 4: 2 } }))
    expect(soundsOf(GAME_OVER_SOUND)).toBe(3)
    expect(mockBuzz).toHaveBeenCalledTimes(3)
    expect(screen.queryByText('OUT')).toBeNull()
  })

  it("gives everyone a card with their place and score, in their snake's color", async () => {
    const next = await start(PARTY, newGame(4))
    await next(ended(withSnakes(mockGame, [1, 3, 4], { 1: 2, 2: 5, 3: 0, 4: 9 }), { type: 'win', winner: 2, places: { 1: 3, 2: 1, 3: 4, 4: 2 } }))
    expect(mockProps.over).toBeUndefined()
    await showResult()
    expect(mockProps.over).toMatchObject({
      partyResults: {
        1: { place: 3, shared: false, score: 2, color: COLORS[1] },
        2: { place: 1, shared: false, score: 5, color: COLORS[2] },
        3: { place: 4, shared: false, score: 0, color: COLORS[3] },
        4: { place: 2, shared: false, score: 9, color: COLORS[4] }
      },
      seatResults: undefined
    })
    expect(mockProps.chips.playing).toBe(false)
  })

  it('never touches Snake’s own stats, and counts once in the pack’s, whose toasts have a place for everyone', async () => {
    const next = await start(PARTY, newGame(4))
    const outcome = { type: 'win', winner: 2, places: { 1: 3, 2: 1, 3: 4, 4: 2 } } as const
    await next(ended(withSnakes(mockGame, [1, 3, 4]), outcome))
    await showResult()
    await next({ ...mockGame })
    expect(mockFinishParty.mock.calls).toEqual([[{ gameId: 'snake', outcome, seatCount: 4, humanPlayers: [1, 2, 3, 4], profileIds: { 1: 'maya', 3: 'leo' }, profileNames: { 1: 'Maya' } }]])
    expect(mockRecordRound).not.toHaveBeenCalled()
    expect(mockToasts).not.toHaveBeenCalled()
    expect(mockProps.toasters.spots).toBe(mockProps.countdown.seatSpots)
    // The next game counts again.
    await next(newGame(4))
    await next(ended(withSnakes(mockGame, [1, 2, 4]), { type: 'win', winner: 3, places: { 1: 2, 2: 4, 3: 1, 4: 3 } }))
    expect(mockFinishParty).toHaveBeenCalledTimes(2)
    expect(mockRecordRound).not.toHaveBeenCalled()
  })

  it('plays again once everyone has asked to, two of them in one go', async () => {
    const next = await start({ ...PARTY, seats: [1, 2, 3] }, newGame(3))
    await next(ended(withSnakes(mockGame, [1, 3]), { type: 'win', winner: 2, places: { 1: 3, 2: 1, 3: 2 } }))
    await showResult()
    const ask = (seat: SnakeId) => (mockProps.over.onRequestRetry as (seat: SnakeId) => void)(seat)
    await act(async () => ask(2))
    expect(mockProps.over.retryReady).toEqual({ 2: true })
    expect(mockRetry).not.toHaveBeenCalled()
    await act(async () => {
      ask(1)
      ask(3)
    })
    expect(mockRetry).toHaveBeenCalledTimes(1)
    // The next game's cards start with nobody waiting.
    await next(newGame(3))
    await next(ended(withSnakes(mockGame, [1, 2]), { type: 'win', winner: 3, places: { 1: 3, 2: 2, 3: 1 } }))
    await showResult()
    expect(mockProps.over.retryReady).toEqual({})
  })

  it('asks before leaving once there is a score, or somebody is out', async () => {
    const next = await start(PARTY, newGame(4))
    expect([mockAsksBeforeLeaving(), mockHeld]).toEqual([false, false])
    await next({ ...withSnakes(mockGame, [3]), out: { 3: 4 } })
    expect([mockAsksBeforeLeaving(), mockHeld]).toEqual([true, true])
    await next(withSnakes(newGame(4), [], { 4: 1 }))
    expect([mockAsksBeforeLeaving(), mockHeld]).toEqual([true, true])
    await next(ended(mockGame, { type: 'draw', places: { 1: 1, 2: 1, 3: 1, 4: 1 } }))
    expect([mockAsksBeforeLeaving(), mockHeld]).toEqual([false, false])
  })
})

describe('a party with CPUs in it', () => {
  const MIXED: Round = { ...PARTY, cpuSeats: [3, 4] }

  it.each([
    ['across from each other in a tall window', { width: 390, height: 844 }, { 1: { rotation: 0, zone: 'bottom' }, 2: { rotation: 180, zone: 'top' } }, true],
    ['side by side in a wide one', { width: 1180, height: 820 }, { 1: { rotation: 0, zone: 'left' }, 2: { rotation: 0, zone: 'right' } }, false]
  ] as const)("gives two people a half each, %s, as 2 Player's, and the hook the CPUs'", async (_where, window, spots, faceToFace) => {
    mockWindow = window
    await start(MIXED, newGame(4))
    expect(mockBoardSize).toHaveBeenCalledWith(expect.objectContaining({ mode: 'party', count: 4, cpu: 'normal', cpuSeats: [3, 4], colors: COLORS }))
    expect(mockSeatColors).toHaveBeenCalledWith([1, 2, 3, 4], [3, 4])
    expect(mockProps.countdown).toMatchObject({ humanPlayers: [1, 2], seatSpots: spots })
    expect(mockProps.touch).toMatchObject({ humanPlayers: [1, 2] })
    expect(mockProps.keys).toMatchObject({ humanPlayers: [1, 2] })
    expect(mockProps.toasters.spots).toEqual(spots)
    expect(mockProps.chips.faceToFace).toBe(faceToFace)
    // A CPU's corner still has its score.
    for (const seat of [1, 2, 3, 4]) expect(screen.getByTestId(`readout-${seat}`)).toBeTruthy()
  })

  it('keeps its seats the same arrays through a tick, so the input layers and the tick loop do', async () => {
    const next = await start(MIXED, newGame(4))
    const before = { ...mockProps.touch }
    const { cpuSeats } = mockBoardSize.mock.calls[0][0]
    await next({ ...mockGame, tick: 1, snakes: mockGame.snakes.map((s) => ({ ...s })) })
    for (const [name, value] of Object.entries(before)) expect(mockProps.touch[name]).toBe(value)
    for (const [{ cpuSeats: each }] of mockBoardSize.mock.calls) expect(each).toBe(cpuSeats)
  })

  it("lets nobody steer a CPU's snake or use its powerup", async () => {
    await start(MIXED, newGame(4))
    const { onTurn, onActivate } = mockProps.touch as { onTurn: (seat: SnakeId, direction: string) => void; onActivate: (seat: SnakeId) => void }
    for (const seat of [1, 2, 3, 4] as const) {
      onTurn(seat, 'left')
      onActivate(seat)
    }
    expect(mockTurn.mock.calls).toEqual([
      [1, 'left'],
      [2, 'left']
    ])
    expect(mockActivate.mock.calls).toEqual([[1], [2]])
  })

  it('gives its people a card and a banner, and its CPUs neither', async () => {
    const next = await start(MIXED, newGame(4))
    await next({ ...withSnakes(mockGame, [2, 3]), out: { 2: 3, 3: 3 } })
    expect(within(screen.getByTestId('out-2')).getByText('3RD')).toBeTruthy()
    expect(screen.queryByTestId('out-3')).toBeNull()
    await next(ended(withSnakes(mockGame, [1], { 1: 4, 2: 1, 3: 2, 4: 7 }), { type: 'win', winner: 4, places: { 1: 2, 2: 3, 3: 3, 4: 1 } }))
    await showResult()
    expect(mockProps.over).toMatchObject({ seatSpots: { 1: {}, 2: {} } })
    expect(mockProps.over.partyResults).toEqual({ 1: { place: 2, shared: false, score: 4, color: COLORS[1] }, 2: { place: 3, shared: false, score: 1, color: COLORS[2] } })
  })

  it("counts once, for its people alone, whatever profile was last in a CPU's seat", async () => {
    const next = await start(MIXED, newGame(4))
    const outcome = { type: 'win', winner: 4, places: { 1: 3, 2: 2, 3: 4, 4: 1 } } as const
    await next(ended(withSnakes(mockGame, [1, 2, 3]), outcome))
    await showResult()
    await next({ ...mockGame })
    expect(mockFinishParty.mock.calls).toEqual([[{ gameId: 'snake', outcome, seatCount: 4, humanPlayers: [1, 2], profileIds: { 1: 'maya' }, profileNames: { 1: 'Maya' } }]])
    expect(mockRecordRound).not.toHaveBeenCalled()
  })

  it('plays again once its people have asked to', async () => {
    const next = await start(MIXED, newGame(4))
    await next(ended(withSnakes(mockGame, [1, 2, 3]), { type: 'win', winner: 4, places: { 1: 2, 2: 4, 3: 3, 4: 1 } }))
    await showResult()
    const ask = (seat: SnakeId) => act(async () => (mockProps.over.onRequestRetry as (seat: SnakeId) => void)(seat))
    await ask(2)
    expect(mockRetry).not.toHaveBeenCalled()
    await ask(1)
    expect(mockRetry).toHaveBeenCalledTimes(1)
  })
})

describe('one person among CPUs', () => {
  const ALONE: Round = { ...PARTY, seats: [1, 2, 3], cpuSeats: [2, 3] }

  it('has the whole board to steer with and the chips in the corners, as against the CPU, and a spot for their toasts', async () => {
    await start(ALONE, newGame(3))
    expect(mockBoardSize).toHaveBeenCalledWith(expect.objectContaining({ mode: 'party', count: 3, cpuSeats: [2, 3] }))
    expect(mockProps.countdown).toMatchObject({ humanPlayers: [1] })
    expect(mockProps.touch).toMatchObject({ humanPlayers: [1] })
    expect(mockProps.chips.faceToFace).toBe(false)
    expect(mockProps.toasters.spots).toEqual({ 1: { rotation: 0, zone: 'bottom' } })
  })

  it('has one card, which plays again at their word, and one count', async () => {
    const next = await start(ALONE, newGame(3))
    const outcome = { type: 'draw', places: { 1: 3, 2: 1, 3: 1 } } as const
    await next(ended({ ...withSnakes(mockGame, [1], { 1: 6, 2: 2, 3: 2 }), out: { 1: 3 } }, outcome))
    expect(soundsOf(GAME_OVER_SOUND)).toBe(1)
    await showResult()
    expect(mockProps.over.partyResults).toEqual({ 1: { place: 3, shared: true, score: 6, color: COLORS[1] } })
    expect(mockFinishParty.mock.calls).toEqual([[{ gameId: 'snake', outcome, seatCount: 3, humanPlayers: [1], profileIds: { 1: 'maya' }, profileNames: { 1: 'Maya' } }]])
    await act(async () => (mockProps.over.onRequestRetry as (seat: SnakeId) => void)(1))
    expect(mockRetry).toHaveBeenCalledTimes(1)
  })
})

describe('a round against the CPU', () => {
  it('plays snake 2 by the CPU, and records, toasts and shows its one card as ever', async () => {
    const next = await start({ mode: 'vsCpu', settings: DEFAULT_SETTINGS }, newGame(2))
    expect(mockBoardSize.mock.calls[0][0]).toMatchObject({ mode: 'vsCpu', count: 2, cpuSeats: [2] })
    expect(mockProps.countdown).toMatchObject({ humanPlayers: [1], seatSpots: undefined })
    ;(mockProps.touch.onTurn as (seat: SnakeId, direction: string) => void)(2, 'left')
    expect(mockTurn).not.toHaveBeenCalled()
    await next(ended(withSnakes(mockGame, [1], { 1: 3, 2: 5 }), { type: 'win', winner: 2 }))
    expect(mockRecordRound.mock.calls).toEqual([
      [
        { mode: 'vsCpu', seats: { 1: { score: 3, snakeLength: 3 } }, winner: 2 },
        { cpuDifficulty: 'normal', profileIds: { 1: 'maya' } }
      ]
    ])
    expect(mockToasts.mock.calls[0].slice(1)).toEqual([[1], { 1: 'Maya' }])
    expect(mockFinishParty).not.toHaveBeenCalled()
    expect(mockProps.toasters).toBeUndefined()
    await showResult()
    expect(mockProps.over).toMatchObject({ partyResults: undefined, seatResults: undefined, outcome: 'loss', score: 3, opponentScore: 5, seatSpots: undefined })
    await act(async () => (mockProps.over.onRetry as () => void)())
    expect(mockRetry).toHaveBeenCalledTimes(1)
  })
})

describe('a round for two', () => {
  const TWO: Round = { mode: 'twoPlayer', settings: DEFAULT_SETTINGS }

  it('records its stats and toasts its unlocks as ever, and nothing of a party', async () => {
    const next = await start(TWO, newGame(2))
    expect(mockBoardSize.mock.calls[0][0]).toMatchObject({ mode: 'twoPlayer', count: 2, cpuSeats: [], colors: { 1: COLORS[1], 2: COLORS[2] } })
    expect(mockProps.countdown).toMatchObject({ humanPlayers: [1, 2], seatSpots: { 1: { rotation: 0, zone: 'left' }, 2: { rotation: 0, zone: 'right' } }, colors: { 1: COLORS[1], 2: COLORS[2] } })
    expect(mockProps.touch).toMatchObject({ currentDirections: { 1: 'up', 2: 'down' } })
    // Each person's readout, as in every round (Readout.tsx), and nothing of a party's.
    for (const seat of [1, 2]) expect(screen.getByTestId(`readout-${seat}`)).toBeTruthy()
    expect(screen.queryByTestId('readout-3')).toBeNull()
    await next(ended(withSnakes(mockGame, [2], { 1: 3, 2: 1 }), { type: 'win', winner: 1 }))
    expect(soundsOf(GAME_OVER_SOUND)).toBe(1)
    expect(mockRecordRound.mock.calls).toEqual([
      [
        { mode: 'twoPlayer', seats: { 1: { score: 3, snakeLength: 3 }, 2: { score: 1, snakeLength: 3 } }, winner: 1 },
        { cpuDifficulty: 'normal', profileIds: { 1: 'maya' } }
      ]
    ])
    expect(mockToasts).toHaveBeenCalledTimes(1)
    expect(mockFinishParty).not.toHaveBeenCalled()
    await showResult()
    expect(mockProps.over).toMatchObject({ partyResults: undefined, seatResults: { 1: { outcome: 'win', score: 3, opponentScore: 1, color: COLORS[1] }, 2: { outcome: 'loss', score: 1, opponentScore: 3, color: COLORS[2] } } })
    expect(mockProps.toasters).toBeDefined()
    // Play Again waits for both.
    const ask = (seat: SnakeId) => act(async () => (mockProps.over.onRequestRetry as (seat: SnakeId) => void)(seat))
    await ask(1)
    expect(mockProps.over.retryReady).toEqual({ 1: true })
    expect(mockRetry).not.toHaveBeenCalled()
    await ask(2)
    expect(mockRetry).toHaveBeenCalledTimes(1)
  })

  it('fills the window at a computer too, but for the chips’ band down each side', async () => {
    mockWindow = { width: 1800, height: 1000 }
    mockAtComputer = true
    await start(TWO, newGame(2))
    expect(mockBoardSize.mock.calls[0][0].grid.cols).toBe(Math.floor((1800 - 112) / 18))
    expect(mockProps.readouts.chipsBeside).toBe(true)
  })

  it('keeps its width cap on a tablet, and its halves by the window’s shape', async () => {
    mockWindow = { width: 1800, height: 1000 }
    await start(TWO, newGame(2))
    expect(mockBoardSize.mock.calls[0][0].grid.cols).toBe(Math.floor(1000 / 18))
    expect(mockProps.chips.faceToFace).toBe(false)
    mockWindow = { width: 820, height: 1180 }
    await start(TWO, newGame(2))
    expect(mockProps.chips.faceToFace).toBe(true)
    expect(mockProps.countdown.seatSpots).toEqual({ 1: { rotation: 0, zone: 'bottom' }, 2: { rotation: 180, zone: 'top' } })
  })
})
