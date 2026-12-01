import { seatToastSpots } from '@/shared/match/seatToastSpots'

// Where each 2 Player seat's countdown, round card and unlock toasts go: on a device, the seat's own half of the always face-to-face board
// (player 1 the bottom, player 2 the top), turned the way they read it; at a computer, side by side, left and right, both upright. Which of
// the two is useAtComputer's (useAtComputer.test.ts).
describe('seatToastSpots', () => {
  it('turns player 2 across the table face to face', () => {
    expect(seatToastSpots(false, 'faceToFace', true, [1, 2])).toEqual({ 1: { rotation: 0, zone: 'bottom' }, 2: { rotation: 180, zone: 'top' } })
  })

  it('splits side by side left and right, both upright, player 1 on the left at WASD', () => {
    expect(seatToastSpots(true, 'faceToFace', true, [1, 2])).toEqual({ 1: { rotation: 0, zone: 'left' }, 2: { rotation: 0, zone: 'right' } })
  })

  it('places four seats in their corners, turning the far pair only on a device', () => {
    expect(seatToastSpots(false, 'faceToFace', true, [1, 2, 3, 4])).toEqual({
      1: { rotation: 0, zone: 'bottomLeft' },
      2: { rotation: 180, zone: 'topRight' },
      3: { rotation: 0, zone: 'bottomRight' },
      4: { rotation: 180, zone: 'topLeft' }
    })
    expect(seatToastSpots(true, 'faceToFace', true, [1, 2, 3, 4])[4]).toEqual({ rotation: 0, zone: 'topLeft' })
  })

  it('gives one person among CPUs the bottom of the screen, upright, and two a half each', () => {
    for (const atComputer of [false, true]) expect(seatToastSpots(atComputer, 'sideBySide', false, [1])).toEqual({ 1: { rotation: 0, zone: 'bottom' } })
    expect(seatToastSpots(false, 'faceToFace', true, [1, 2])).toEqual({ 1: { rotation: 0, zone: 'bottom' }, 2: { rotation: 180, zone: 'top' } })
  })

  it('gives seat 2 the full far half in a three-player round', () => {
    expect(seatToastSpots(false, 'faceToFace', false, [1, 2, 3])).toEqual({
      1: { rotation: 0, zone: 'bottomLeft' },
      2: { rotation: 180, zone: 'top' },
      3: { rotation: 0, zone: 'bottomRight' }
    })
  })
})
