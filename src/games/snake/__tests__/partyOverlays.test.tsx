import { render, screen, within } from '@testing-library/react-native'

import OnboardingOverlay from '@/games/snake/components/OnboardingOverlay'
import { zoneStyles } from '@/shared/match/playerZones'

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
