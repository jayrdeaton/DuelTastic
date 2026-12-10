import { readFileSync } from 'fs'
import { join } from 'path'

import { TWO_PLAYER_TOTALS_NOTE } from '@/shared/duelStats/createDuelStats'

// With no player picked, the Stats tab's OVERALL Wins and Losses count both sides of a 2 Player round, so
// they add up to more than Played (51 and 30 from 61), which reads as a mistake without a word under
// them (Jay, 2026-12-09).

describe("the Everyone totals' note", () => {
  it('says why Wins and Losses run past Played, in plain words', () => {
    expect(TWO_PLAYER_TOTALS_NOTE).toBe('A 2 Player round is a win for one player and a loss for the other.')
    expect(TWO_PLAYER_TOTALS_NOTE).not.toMatch(/[–—]/)
  })

  it("shows under Everyone's OVERALL once a 2 Player round has a winner, never under a profile", () => {
    const source = readFileSync(join(__dirname, '..', 'shared', 'duelStats', 'createDuelStats.tsx'), 'utf8')
    const overall = source.slice(source.indexOf("<StatSection label='OVERALL'>"), source.indexOf("<StatSection label='VS CPU'>"))
    expect(overall).toMatch(/!profileBucket && stats\.twoPlayer\.p1Wins \+ stats\.twoPlayer\.p2Wins > 0 &&/)
    expect(overall).toMatch(/\{TWO_PLAYER_TOTALS_NOTE\}/)
  })
})
