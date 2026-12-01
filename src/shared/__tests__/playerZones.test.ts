import { isFarZone, seatAt, ZONE_RECTS, zoneFor, zoneSideFor } from '@/shared/match/playerZones'

describe('zoneSideFor', () => {
  it('gives player 1 the near/bottom zone and player 2 the far/top zone in face-to-face, regardless of p1OnRight', () => {
    expect(zoneSideFor(1, 'faceToFace', true)).toBe('bottom')
    expect(zoneSideFor(2, 'faceToFace', true)).toBe('top')
    expect(zoneSideFor(1, 'faceToFace', false)).toBe('bottom')
    expect(zoneSideFor(2, 'faceToFace', false)).toBe('top')
  })

  it('gives whichever player p1OnRight names the right zone in side-by-side, and the other the left', () => {
    expect(zoneSideFor(1, 'sideBySide', true)).toBe('right')
    expect(zoneSideFor(2, 'sideBySide', true)).toBe('left')
    expect(zoneSideFor(1, 'sideBySide', false)).toBe('left')
    expect(zoneSideFor(2, 'sideBySide', false)).toBe('right')
  })

  it('never gives both players the same zone', () => {
    for (const mode of ['faceToFace', 'sideBySide'] as const) {
      for (const p1OnRight of [true, false]) {
        expect(zoneSideFor(1, mode, p1OnRight)).not.toBe(zoneSideFor(2, mode, p1OnRight))
      }
    }
  })
})

describe('zoneFor', () => {
  const zones = (count: number) => ([1, 2, 3, 4] as const).slice(0, count).map((seat) => zoneFor(seat, count, 'faceToFace', true))

  it("is 2 Player's own split for two", () => {
    expect(zones(2)).toEqual(['bottom', 'top'])
    expect(zoneFor(1, 2, 'sideBySide', true)).toBe('right')
  })

  it('gives three people two quarters on the near side and seat 2 the far half', () => {
    expect(zones(3)).toEqual(['bottomLeft', 'top', 'bottomRight'])
  })

  it('gives four a quarter each, seats 1 and 2 still across from each other', () => {
    expect(zones(4)).toEqual(['bottomLeft', 'topRight', 'bottomRight', 'topLeft'])
  })

  it.each([3, 4])('covers the whole screen once with %d', (count) => {
    const area = zones(count).reduce((sum, zone) => sum + (ZONE_RECTS[zone].right - ZONE_RECTS[zone].left) * (ZONE_RECTS[zone].bottom - ZONE_RECTS[zone].top), 0)
    expect(area).toBe(1)
  })

  it('turns only the far side', () => {
    expect(zones(4).map(isFarZone)).toEqual([false, true, false, true])
    expect(zones(3).map(isFarZone)).toEqual([false, true, false])
  })
})

describe('seatAt', () => {
  it.each([2, 3, 4])('is the seat whose zone the point is in, with %d, edges included', (count) => {
    const seats = ([1, 2, 3, 4] as const).slice(0, count)
    for (const seat of seats) {
      const { left, top, right, bottom } = ZONE_RECTS[zoneFor(seat, count, 'faceToFace', true)]
      expect(seatAt((left + right) / 2, (top + bottom) / 2, count, 'faceToFace', true)).toBe(seat)
    }
    expect(seatAt(1, 1, count, 'faceToFace', true)).toBe(count === 2 ? 1 : 3)
    expect(seatAt(0, 0, count, 'faceToFace', true)).toBe(count === 4 ? 4 : 2)
  })
})
