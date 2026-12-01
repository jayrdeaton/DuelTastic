import { boardStyle } from '@/shared/match/boardFit'

// How a board is drawn in the room it has (boardStyle). A party's on a tablet runs to every edge of the screen.

const IPAD_13 = { width: 1376, height: 1032 }
const IPAD_11 = { width: 1210, height: 834 }
const gridFor = ({ width, height }: { width: number; height: number }, cellPx: number) => ({ cols: Math.floor(width / cellPx), rows: Math.floor(height / cellPx) })

// Where the board's own edges end up on the screen.
function drawn(style: ReturnType<typeof boardStyle>) {
  const turns = style.transform as { scale?: number; scaleX?: number; scaleY?: number }[]
  const x = turns.reduce((by, t) => by * (t.scale ?? t.scaleX ?? 1), 1)
  const y = turns.reduce((by, t) => by * (t.scale ?? t.scaleY ?? 1), 1)
  return { width: (style.width as number) * x, height: (style.height as number) * y, x, y }
}

describe('a board that fills its room', () => {
  it.each([5, 8, 14, 15, 18, 25])('reaches every edge of a tablet at %ipx cells, less than a cell of it stretched', (cellPx) => {
    for (const room of [IPAD_13, IPAD_11, { width: 834, height: 1210 }, { width: 744, height: 1133 }]) {
      const grid = gridFor(room, cellPx)
      const { width, height, x, y } = drawn(boardStyle({ size: room, room, grid, cellPx, fills: true }))
      expect(width).toBeCloseTo(room.width, 6)
      expect(height).toBeCloseTo(room.height, 6)
      // Too little to see a circle turn oval.
      expect(Math.max(x, y) / Math.min(x, y)).toBeLessThan(1.04)
    }
  })

  it('keeps its proportions in a room of another shape, an iPad turned mid-round', () => {
    const grid = gridFor(IPAD_13, 8)
    const turned = { width: 1032, height: 1376 }
    const { width, height, x, y } = drawn(boardStyle({ size: IPAD_13, room: turned, grid, cellPx: 8, fills: true }))
    expect(x).toBe(y)
    expect(width).toBeLessThanOrEqual(turned.width + 1e-6)
    expect(height).toBeLessThanOrEqual(turned.height + 1e-6)
  })
})

describe('any other board', () => {
  it('is drawn at the size it was cut from, as big as fits in its own proportions', () => {
    const size = { width: 402, height: 780 }
    const grid = gridFor(size, 8)
    expect(boardStyle({ size, room: size, grid, cellPx: 8, fills: false })).toEqual({ ...size, transform: [{ scale: 1 }] })
    expect(boardStyle({ size, room: { width: 300, height: 780 }, grid, cellPx: 8, fills: false })).toEqual({ ...size, transform: [{ scale: 300 / 402 }] })
  })
})
