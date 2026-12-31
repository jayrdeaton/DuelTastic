import { act, render } from '@testing-library/react-native'

import { GameOverDialog, type GameOverDialogProps } from '@/games/snake/components/GameOverDialog'
import { reviewPrompt } from '@/shared/reviewPrompt'

const goodMoment = jest.mocked(reviewPrompt.goodMoment)

beforeEach(() => {
  goodMoment.mockClear()
  jest.useFakeTimers()
})
afterEach(() => jest.useRealTimers())

// One person among CPUs: only people have a card, so only their seat is in it.
const alone = (place: number) => ({ 1: { color: '#E53935', place, score: 5, shared: false } }) as GameOverDialogProps['partyResults']

// Which game overs count toward asking for a rating (shared/reviewPrompt.ts).
it.each<[string, Partial<GameOverDialogProps>, number]>([
  ['alone, a new high score', { isNewHighScore: true }, 1],
  ['alone, no high score', {}, 0],
  ['against the CPU, won', { opponentScore: 1, outcome: 'win' }, 1],
  ['against the CPU, lost with a new high score', { isNewHighScore: true, opponentScore: 9, outcome: 'loss' }, 0],
  ['a party a person won', { partyResults: alone(1) }, 1],
  ['a party a CPU won', { partyResults: alone(2) }, 0]
])('%s', async (_name, props, times) => {
  await render(<GameOverDialog score={5} highScore={9} isNewHighScore={false} onRetry={jest.fn()} onHome={jest.fn()} {...props} />)
  await act(async () => void jest.advanceTimersByTime(5000))
  expect(goodMoment).toHaveBeenCalledTimes(times)
})
