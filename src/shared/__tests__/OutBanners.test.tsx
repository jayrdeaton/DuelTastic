import { render, screen, within } from '@testing-library/react-native'

import { OutBanners } from '@/shared/match/OutBanners'
import { seatToastSpots } from '@/shared/match/seatToastSpots'

const COLORS = { 1: '#2196f3', 2: '#f44336', 3: '#4caf50', 4: '#fdd835' }
const flatStyle = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean))
const turned = (seat: number) => flatStyle((screen.getByTestId(`out-${seat}`).children[0] as unknown as { props: { style: unknown } }).props.style).transform !== undefined

describe('OutBanners', () => {
  it('says who is out and their place, in their own quarter and turned to face them', async () => {
    await render(<OutBanners out={{ 3: 4, 4: 3 }} seatSpots={seatToastSpots(false, 'faceToFace', true, [1, 2, 3, 4])} colors={COLORS} />)

    expect(screen.queryByTestId('out-1')).toBeNull()
    expect(within(screen.getByTestId('out-3')).getByText('4TH')).toBeTruthy()
    expect(within(screen.getByTestId('out-4')).getByText('3RD')).toBeTruthy()
    // White on the dark box, whatever the player's color: that's the box's edge.
    expect(flatStyle(within(screen.getByTestId('out-4')).getByText('3RD').props.style).color).toBe('#FFFFFF')
    expect([turned(3), turned(4)]).toEqual([false, true])
    expect(flatStyle(screen.getByTestId('out-4').props.style)).toMatchObject({ top: 0, left: 0, right: '50%', bottom: '50%' })
  })

  it('reads upright for everyone at a computer', async () => {
    await render(<OutBanners out={{ 4: 4 }} seatSpots={seatToastSpots(true, 'faceToFace', true, [1, 2, 3, 4])} colors={COLORS} />)
    expect(turned(4)).toBe(false)
  })
})
