import { readFileSync } from 'fs'
import { join } from 'path'

// Every dialog in the fleet opens with @rific/dialogs' DialogHeader, the compact header (a 32pt icon beside the title) since
// hud 0.44, and Jay said yes to it on the result cards too. The pack's own result cards draw it rather than a big icon over
// a large title of their own, which a hud release can't reach.
const CARDS = ['src/shared/match/RoundOverDialog.tsx', 'src/shared/match/MatchOverDialog.tsx', 'src/games/snake/components/GameOverDialog.tsx']

const source = (file: string) => readFileSync(join(__dirname, '..', '..', file), 'utf8')

describe('result card headers', () => {
  it.each(CARDS)('%s opens its cards with DialogHeader', (file) => {
    expect(source(file)).toMatch(/<DialogHeader icon=\{icon\} title=\{(text|title)\}/)
  })

  it.each(CARDS)('%s draws no header of its own', (file) => {
    const text = source(file)
    expect(text).not.toMatch(/variant='headlineLarge'/)
    expect(text).not.toMatch(/<Icon source=\{icon\}/)
  })
})
