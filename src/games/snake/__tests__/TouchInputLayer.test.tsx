import { render, screen } from '@testing-library/react-native'
import { StyleSheet } from 'react-native'

import TouchInputLayer from '@/games/snake/components/TouchInputLayer'
import type { SnakeId } from '@/games/snake/types'
import { MIN_SWIPE_DISTANCE, TAP_MAX_DISTANCE } from '@/games/snake/utils/turnIntent'
import { zoneStyles } from '@/shared/match/playerZones'

// A recording stand-in for RNGH's gesture builders: every chained call is kept, so the test can
// read how TouchInputLayer configured its Tap and call the Tap's own onEnd the way RNGH would.
interface MockGesture {
  kind: string
  calls: Record<string, unknown[]>
}
const mockGestures: MockGesture[] = []
function mockBuilder(kind: string) {
  const gesture: MockGesture & Record<string, unknown> = { kind, calls: {} }
  for (const method of ['maxPointers', 'minDistance', 'maxDistance', 'hitSlop', 'enabled', 'onStart', 'onUpdate', 'onEnd']) {
    gesture[method] = (...args: unknown[]) => {
      gesture.calls[method] = args
      return gesture
    }
  }
  mockGestures.push(gesture)
  return gesture
}

jest.mock('react-native-gesture-handler', () => ({
  Gesture: { Pan: () => mockBuilder('pan'), Tap: () => mockBuilder('tap'), Simultaneous: (...gestures: unknown[]) => ({ gestures }) },
  GestureDetector: ({ children }: { children?: React.ReactNode }) => children
}))

const mockPlayTurn = jest.fn()
const mockSelection = jest.fn()
jest.mock('@/shared/useGameSound', () => ({ useGameSound: () => mockPlayTurn }))

jest.mock('@rific/feedback-press', () => ({ useVibration: () => ({ selection: mockSelection }) }))

// A touch screen, so the split is the window's face to face, not a computer's side by side (the shell's useAtComputer).
jest.mock('@tastic/core', () => ({ useOrientationState: () => ({ orientationMode: 'faceToFace', p1OnRight: false, upsideDown: false }), useIsTouchPrimaryDevice: () => true }))

function latestTap(): MockGesture {
  const taps = mockGestures.filter((g) => g.kind === 'tap')
  return taps[taps.length - 1]
}

// Regression coverage for F063: the Tap had no maxDistance, so RNGH never failed it on movement, and
// a quick swipe released inside the Tap's time limit spent the held powerup mid-turn.
describe('TouchInputLayer tap-to-activate', () => {
  beforeEach(() => {
    mockGestures.length = 0
  })

  async function renderLayer(onActivate: jest.Mock) {
    await render(<TouchInputLayer humanPlayers={[1]} enabled onTurn={jest.fn()} onActivate={onActivate} controlInverted={{ 1: false, 2: false }} currentDirections={{ 1: 'up', 2: 'up' }} />)
  }

  it('fails the tap once a finger drifts past TAP_MAX_DISTANCE, with hitSlop like the pan', async () => {
    await renderLayer(jest.fn())
    expect(latestTap().calls.maxDistance).toEqual([TAP_MAX_DISTANCE])
    expect(latestTap().calls.hitSlop).toEqual([{}])
  })

  it('activates only for a tap RNGH reports as successful', async () => {
    const onActivate = jest.fn()
    await renderLayer(onActivate)
    const onEnd = latestTap().calls.onEnd[0] as (event: unknown, success: boolean) => void

    onEnd({}, false)
    expect(onActivate).not.toHaveBeenCalled()

    onEnd({}, true)
    expect(onActivate).toHaveBeenCalledWith(1)
  })

  it('keeps TAP_MAX_DISTANCE below the swipe threshold, so a tap and a swipe never overlap', () => {
    expect(TAP_MAX_DISTANCE).toBeLessThan(MIN_SWIPE_DISTANCE)
  })
})

// A touchscreen browser (a Surface in 2 Player) read two players' touches as a pinch and zoomed the
// page, pushing the board's bottom wall off screen while the snake kept going toward it. The tests
// run without a DOM, so a stand-in document.body.style is enough to read what the layer sets.
describe('TouchInputLayer browser touch gestures', () => {
  const { Platform } = jest.requireActual<typeof import('react-native')>('react-native')
  const originalOS = Platform.OS
  const globals = globalThis as unknown as { document?: { body: { style: Record<string, string> } } }
  let style: Record<string, string>

  beforeEach(() => {
    style = { touchAction: 'pan-y', overscrollBehavior: '' }
    globals.document = { body: { style } }
  })

  afterEach(() => {
    Platform.OS = originalOS
    delete globals.document
  })

  async function renderLayer() {
    return render(<TouchInputLayer humanPlayers={[1, 2]} enabled={false} onTurn={jest.fn()} onActivate={jest.fn()} controlInverted={{ 1: false, 2: false }} currentDirections={{ 1: 'up', 2: 'up' }} />)
  }

  it('turns off pinch-zoom and pan on web while mounted, even between rounds, and restores them on unmount', async () => {
    Platform.OS = 'web'
    const { unmount } = await renderLayer()
    expect(style.touchAction).toBe('none')
    expect(style.overscrollBehavior).toBe('none')
    await unmount()
    expect(style.touchAction).toBe('pan-y')
    expect(style.overscrollBehavior).toBe('')
  })

  it('leaves the page alone on native', async () => {
    await renderLayer()
    expect(style.touchAction).toBe('pan-y')
  })
})

// Each person's zone is its own native view with its own recognizers, so fingers landing in one touch
// batch have nothing to race for.
describe("TouchInputLayer's zones", () => {
  const FOUR = [1, 2, 3, 4] as const
  const zoneOf = (id: SnakeId) => screen.getByTestId(`touch-${id}`).props.style
  const pans = () => mockGestures.filter((g) => g.kind === 'pan')

  beforeEach(() => {
    mockGestures.length = 0
    mockPlayTurn.mockClear()
    mockSelection.mockClear()
  })

  async function renderParty(props: Partial<React.ComponentProps<typeof TouchInputLayer>> = {}) {
    const onTurn = jest.fn()
    const onActivate = jest.fn()
    await render(<TouchInputLayer humanPlayers={FOUR} enabled onTurn={onTurn} onActivate={onActivate} controlInverted={{ 1: false, 2: false, 3: true, 4: false }} currentDirections={{ 1: 'up', 2: 'down', 3: 'left', 4: 'right' }} {...props} />)
    return { onTurn, onActivate }
  }

  // A fresh drag in a seat's zone, far enough to turn.
  function swipe(index: number, translationX: number, translationY: number) {
    const { onStart, onUpdate } = pans()[index].calls
    ;(onStart[0] as () => void)()
    ;(onUpdate[0] as (e: object) => void)({ translationX, translationY })
  }

  it('are a quarter for each of four, and the far half for the second of three', async () => {
    const { rerender } = await render(<TouchInputLayer humanPlayers={FOUR} enabled onTurn={jest.fn()} onActivate={jest.fn()} controlInverted={{ 1: false, 2: false }} currentDirections={{ 1: 'up', 2: 'down' }} />)
    expect(FOUR.map(zoneOf)).toEqual([zoneStyles.bottomLeft, zoneStyles.topRight, zoneStyles.bottomRight, zoneStyles.topLeft])
    await rerender(<TouchInputLayer humanPlayers={[1, 2, 3]} enabled onTurn={jest.fn()} onActivate={jest.fn()} controlInverted={{ 1: false, 2: false }} currentDirections={{ 1: 'up', 2: 'down' }} />)
    expect(([1, 2, 3] as const).map(zoneOf)).toEqual([zoneStyles.bottomLeft, zoneStyles.top, zoneStyles.bottomRight])
    await rerender(<TouchInputLayer humanPlayers={[1, 2]} enabled onTurn={jest.fn()} onActivate={jest.fn()} controlInverted={{ 1: false, 2: false }} currentDirections={{ 1: 'up', 2: 'down' }} />)
    expect(([1, 2] as const).map(zoneOf)).toEqual([zoneStyles.bottom, zoneStyles.top])
  })

  it("are the people's alone, whoever else is in the round: a half each for two, and the whole board for one", async () => {
    const props = { enabled: true, onTurn: jest.fn(), onActivate: jest.fn(), controlInverted: { 1: false, 2: false }, currentDirections: { 1: 'up', 2: 'down' } } as const
    const { rerender } = await render(<TouchInputLayer {...props} humanPlayers={[1, 2]} />)
    expect(([1, 2] as const).map(zoneOf)).toEqual([zoneStyles.bottom, zoneStyles.top])
    expect(screen.queryByTestId('touch-3')).toBeNull()
    expect(screen.queryByTestId('touch-4')).toBeNull()
    await rerender(<TouchInputLayer {...props} humanPlayers={[1]} />)
    expect(zoneOf(1)).toEqual(StyleSheet.absoluteFill)
  })

  it("steer only their own person's snake, the mesmerized one's the other way", async () => {
    const { onTurn } = await renderParty()
    expect(pans()).toHaveLength(4)
    swipe(0, 40, 0)
    swipe(1, 0, 40)
    swipe(2, 0, 40)
    swipe(3, 0, -40)
    expect(onTurn.mock.calls).toEqual([
      [1, 'right'],
      [2, 'down'],
      [3, 'up'],
      [4, 'up']
    ])
    // Seat 2 was already going down, so nothing turned for it to hear.
    expect(mockPlayTurn).toHaveBeenCalledTimes(3)
    expect(mockSelection).toHaveBeenCalledTimes(3)
  })

  it('steer nothing once their snake is out, without a sound or a buzz, and the rest go on', async () => {
    const { onTurn, onActivate } = await renderParty({ out: { 1: 4 } })
    const taps = mockGestures.filter((g) => g.kind === 'tap')
    swipe(0, 40, 0)
    ;(taps[0].calls.onEnd[0] as (event: unknown, success: boolean) => void)({}, true)
    expect(onTurn).not.toHaveBeenCalled()
    expect(onActivate).not.toHaveBeenCalled()
    expect(mockPlayTurn).not.toHaveBeenCalled()
    expect(mockSelection).not.toHaveBeenCalled()
    swipe(3, 0, 40)
    ;(taps[3].calls.onEnd[0] as (event: unknown, success: boolean) => void)({}, true)
    expect(onTurn).toHaveBeenCalledWith(4, 'down')
    expect(onActivate).toHaveBeenCalledWith(4)
  })
})
