import { readFileSync } from 'fs'
import { join } from 'path'
import { ReducedMotionConfig } from 'react-native-reanimated'

import { GameMotion } from '@/shared/match/GameMotion'

// The board's animations run whatever the phone's Reduce Motion says (Jay, 2026-12-09): every play
// screen overrides Reanimated's setting while it's up, and only then.
describe('game motion', () => {
  it('turns Reduce Motion off for Reanimated', () => {
    const drawn = GameMotion()
    expect(drawn.type).toBe(ReducedMotionConfig)
    expect(drawn.props.mode).toBe('never')
  })

  it.each(['src/shared/match/MatchScreen.tsx', 'src/games/snake/PlayScreen.tsx'])('is drawn by %s', (file) => {
    expect(readFileSync(join(__dirname, '..', '..', file), 'utf8')).toMatch(/<GameMotion \/>/)
  })

  it('is drawn by nothing but the play screens', () => {
    const { execSync } = require('child_process') as typeof import('child_process')
    const users = execSync("grep -rl '<GameMotion' src --include='*.tsx'", { cwd: join(__dirname, '..', '..') })
      .toString()
      .trim()
      .split('\n')
      .filter((f) => !f.includes('__tests__'))
      .sort()
    expect(users).toEqual(['src/games/snake/PlayScreen.tsx', 'src/shared/match/MatchScreen.tsx'])
  })
})
