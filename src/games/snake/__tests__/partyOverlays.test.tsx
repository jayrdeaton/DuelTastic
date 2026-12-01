import { render, screen, within } from '@testing-library/react-native'

import OnboardingOverlay from '@/games/snake/components/OnboardingOverlay'
import { SnakePartyHud } from '@/games/snake/components/SnakePartyHud'
import { zoneStyles } from '@/shared/match/playerZones'

jest.mock('@/shared/HeldPowerup', () => {
  const { Text } = jest.requireActual('react-native')
  return { HeldPowerup: ({ icon }: { icon: string | null }) => <Text>{icon ?? 'empty'}</Text> }
})
jest.mock('@/shared/useGameSound', () => ({ useGameSound: () => jest.fn() }))
jest.mock('@rific/auto-paper', () => ({ useAutoPaperTheme: () => ({ dark: true, colors: {}, fonts: { displayLarge: { fontFamily: 'mono' } } }) }))
// A touch screen: the far side reads turned 180.
jest.mock('@tastic/core', () => ({ useOrientationState: () => ({ orientationMode: 'sideBySide', p1OnRight: true, upsideDown: false }), useIsTouchPrimaryDevice: () => true }))

const COLORS = { 1: '#2196f3', 2: '#f44336', 3: '#4caf50', 4: '#fdd835' }
const SPOTS = { 1: { rotation: 0, zone: 'bottomLeft' }, 2: { rotation: 180, zone: 'topRight' }, 3: { rotation: 0, zone: 'bottomRight' }, 4: { rotation: 180, zone: 'topLeft' } } as const
const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean))

describe("a party's countdown", () => {
  it("is in each seat's quarter, in its color, the far ones turned, whatever the window's shape", async () => {
    await render(<OnboardingOverlay onComplete={jest.fn()} humanPlayers={[1, 2, 3, 4]} colors={COLORS} seatSpots={SPOTS} />)
    for (const seat of [1, 2, 3, 4] as const) {
      const zone = screen.getByTestId(`countdown-${seat}`)
      expect(flat(zone.props.style)).toMatchObject({ ...zoneStyles[SPOTS[seat].zone], borderColor: COLORS[seat] })
      expect(flat(within(zone).getByText('3').props.style).transform?.[0]?.rotate).toBe(SPOTS[seat].rotation === 180 ? '180deg' : undefined)
    }
  })

  it('gives the second of three the whole far side', async () => {
    await render(<OnboardingOverlay onComplete={jest.fn()} humanPlayers={[1, 2, 3]} colors={COLORS} />)
    expect(flat(screen.getByTestId('countdown-2').props.style)).toMatchObject(zoneStyles.top)
    expect(screen.getAllByText('3')).toHaveLength(3)
  })

  it("is only the people's, a half each for two whoever else is in the round", async () => {
    await render(<OnboardingOverlay onComplete={jest.fn()} humanPlayers={[1, 2]} colors={COLORS} />)
    // The window here is a wide one.
    expect(flat(screen.getByTestId('countdown-1').props.style)).toMatchObject(zoneStyles.right)
    expect(flat(screen.getByTestId('countdown-2').props.style)).toMatchObject(zoneStyles.left)
    expect(screen.getAllByText('3')).toHaveLength(2)
  })

  it('is one over the whole board, upright and in their color, for one person among CPUs', async () => {
    await render(<OnboardingOverlay onComplete={jest.fn()} humanPlayers={[1]} colors={COLORS} seatSpots={{ 1: SPOTS[1] } as React.ComponentProps<typeof OnboardingOverlay>['seatSpots']} />)
    expect(screen.queryByTestId('countdown-1')).toBeNull()
    const digit = screen.getByText('3')
    expect(flat(digit.props.style).transform).toBeUndefined()
    expect(flat((digit.parent as unknown as { props: { style: unknown } }).props.style)).toMatchObject({ top: 0, left: 0, right: 0, bottom: 0, borderColor: COLORS[1] })
  })
})

describe("a party's badges", () => {
  const props = { seats: [1, 2, 3, 4] as const, humanPlayers: [1, 2, 3, 4] as const, faceToFace: true, scores: { 1: 5, 2: 6, 3: 7, 4: 8 }, held: { 1: null, 2: 'frenzy', 3: 'scales', 4: null } as const, colors: COLORS, out: {}, powerupsOn: true, insets: { top: 0, right: 0, bottom: 0, left: 0 } }
  const corner = (seat: number) => screen.getByTestId(`corner-${seat}`)
  const holds = (seat: number, icon: string) => within(corner(seat)).queryByText(icon) !== null

  it("are at each seat's own corner with its score, the far ones turned", async () => {
    await render(<SnakePartyHud {...props} />)
    for (const seat of [1, 2, 3, 4] as const) expect(within(corner(seat)).getByText(String(4 + seat))).toBeTruthy()
    const sides = [1, 2, 3, 4].map((seat) => {
      const { left, right, top, bottom, transform } = flat(corner(seat).props.style)
      return [left !== undefined, right !== undefined, top !== undefined, bottom !== undefined, transform?.[0]?.rotate]
    })
    expect(sides).toEqual([
      [true, false, false, true, undefined],
      [false, true, true, false, '180deg'],
      [false, true, false, true, undefined],
      [true, false, true, false, '180deg']
    ])
  })

  it("show a CPU's score and powerup too, the right way up for player 1", async () => {
    await render(<SnakePartyHud {...props} humanPlayers={[1, 4]} />)
    for (const seat of [1, 2, 3, 4] as const) expect(within(corner(seat)).getByText(String(4 + seat))).toBeTruthy()
    expect(holds(2, 'lightning-bolt')).toBe(true)
    expect([1, 2, 3, 4].map((seat) => flat(corner(seat).props.style).transform?.[0]?.rotate)).toEqual([undefined, undefined, undefined, '180deg'])
  })

  it('show what each is holding while powerups are on, and nothing in the hands of a snake that is out', async () => {
    const { rerender } = await render(<SnakePartyHud {...props} />)
    expect(holds(1, 'empty')).toBe(true)
    expect(holds(2, 'lightning-bolt')).toBe(true)
    expect(holds(3, 'shield-outline')).toBe(true)
    await rerender(<SnakePartyHud {...props} out={{ 3: 4 }} />)
    expect(holds(3, 'empty')).toBe(true)
    expect(within(corner(3)).getByText('7')).toBeTruthy()
    await rerender(<SnakePartyHud {...props} powerupsOn={false} />)
    expect(holds(2, 'lightning-bolt') || holds(1, 'empty')).toBe(false)
  })
})
