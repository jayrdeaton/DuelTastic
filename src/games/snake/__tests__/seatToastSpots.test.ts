import { seatToastSpots } from '@/shared/match/seatToastSpots'

// Where each 2 Player seat's unlock toasts go: the half of the screen that's theirs (useSeatSplit's, the window's shape), turned the way they
// read it. The shared spots, which Snake's board alone gives both splits.
describe('seatToastSpots', () => {
  it('puts each player at their own end in a tall window, snake 2 turned across the table', () => {
    expect(seatToastSpots(false, 'faceToFace', false, [1, 2])).toEqual({ 1: { rotation: 0, zone: 'bottom' }, 2: { rotation: 180, zone: 'top' } })
  })

  it('splits a wide window left and right, both upright, by p1OnRight', () => {
    expect(seatToastSpots(false, 'sideBySide', false, [1, 2])).toEqual({ 1: { rotation: 0, zone: 'left' }, 2: { rotation: 0, zone: 'right' } })
    expect(seatToastSpots(false, 'sideBySide', true, [1, 2])).toEqual({ 1: { rotation: 0, zone: 'right' }, 2: { rotation: 0, zone: 'left' } })
  })

  it('sits them left and right at a computer, where useSeatSplit does', () => {
    expect(seatToastSpots(true, 'sideBySide', false, [1, 2])).toEqual({ 1: { rotation: 0, zone: 'left' }, 2: { rotation: 0, zone: 'right' } })
  })

  it("puts a party's in their quarters whatever the window's shape, the far pair turned, and all upright at a computer", () => {
    const quarters = { 1: { rotation: 0, zone: 'bottomLeft' }, 2: { rotation: 180, zone: 'topRight' }, 3: { rotation: 0, zone: 'bottomRight' }, 4: { rotation: 180, zone: 'topLeft' } }
    expect(seatToastSpots(false, 'sideBySide', true, [1, 2, 3, 4])).toEqual(quarters)
    expect(seatToastSpots(false, 'faceToFace', false, [1, 2, 3])).toEqual({ 1: quarters[1], 2: { rotation: 180, zone: 'top' }, 3: quarters[3] })
    expect(Object.values(seatToastSpots(true, 'sideBySide', false, [1, 2, 3, 4])).map(({ rotation }) => rotation)).toEqual([0, 0, 0, 0])
  })
})
