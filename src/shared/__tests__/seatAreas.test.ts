import { readFileSync } from 'fs'
import { join } from 'path'

import { seatAreasShown } from '@/shared/match/seatAreas'

// The board's colored edge fades out while the players' dashed areas are up, so the two outlines never
// show together (Jay, 2026-12-09), and back in as they go.

describe('seatAreasShown', () => {
  it('is the countdown, alone or not', () => {
    expect(seatAreasShown(true, false, 1)).toBe(true)
    expect(seatAreasShown(true, false, 2)).toBe(true)
    expect(seatAreasShown(true, false, 4)).toBe(true)
  })

  it("is the result cards when more than one person shares the screen, never one person's plain card", () => {
    expect(seatAreasShown(false, true, 1)).toBe(false)
    expect(seatAreasShown(false, true, 2)).toBe(true)
    expect(seatAreasShown(false, true, 3)).toBe(true)
  })

  it('is nothing in play', () => {
    expect(seatAreasShown(false, false, 1)).toBe(false)
    expect(seatAreasShown(false, false, 4)).toBe(false)
  })
})

const read = (...path: string[]) => readFileSync(join(__dirname, '..', '..', ...path), 'utf8')

describe('every board fades its edge', () => {
  it.each([
    ['trap', read('games', 'trap', 'components', 'GameBoard.tsx'), read('games', 'trap', 'PlayScreen.tsx')],
    ['turf', read('games', 'turf', 'TurfBoard.tsx'), read('games', 'turf', 'PlayScreen.tsx')],
    ['tag', read('games', 'tag', 'TagBoard.tsx'), read('games', 'tag', 'PlayScreen.tsx')],
    ['snake', read('games', 'snake', 'components', 'SnakeBoardCanvas.tsx'), read('games', 'snake', 'PlayScreen.tsx')]
  ])('%s draws its edge in EdgeFade, hidden while the dashed areas are up', (_game, board, screen) => {
    // Every edge it draws is inside an EdgeFade, never popped off by a phase check.
    const edges = board.match(/<SplitWalls\b|<Rect\b[^\n]*strokeWidth=\{WALL_STROKE_WIDTH\}/g) ?? []
    expect(edges.length).toBeGreaterThan(0)
    expect(board.match(/<EdgeFade hidden=/g)?.length).toBe(edges.length)
    expect(board).not.toMatch(/onboarding\s*&&\s*<SplitWalls|phase !== 'onboarding' && <SplitWalls/)
    expect(screen).toMatch(/edgeHidden=\{(flow\.)?edgeHidden\}/)
  })
})
