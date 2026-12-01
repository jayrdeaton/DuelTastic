import { type AchievementDefinition, progressToward } from '@tastic/achievements'

import type { PartyStats, PartyTally } from '@/shared/partyStatsEngine'

// What party rounds unlock, one list for the pack's games together.

// Every game takes a party (pinned by loadoutSeating.test.ts).
const GAMES = 4
const STREAK = 3
const ROUNDS = 25

const total = ({ everyone }: PartyStats, of: keyof PartyTally) => Object.values(everyone.games).reduce((sum, tally) => sum + tally[of], 0)
const gamesPlayed = ({ everyone }: PartyStats) => Object.keys(everyone.games).length

export const PARTY_ACHIEVEMENTS: AchievementDefinition<PartyStats>[] = [
  { id: 'party_four', title: 'Full Table', description: 'Play a round with four players.', tier: 'bronze', icon: 'account-group', isUnlocked: ({ everyone }) => everyone.fours >= 1 },
  { id: 'party_win', title: 'Last One In', description: 'Win a round with three or four players.', tier: 'bronze', icon: 'trophy', isUnlocked: (stats) => total(stats, 'wins') >= 1 },
  { id: 'party_games', title: 'Party Circuit', description: 'Play a party round of all four games.', tier: 'silver', icon: 'view-grid', isUnlocked: (stats) => gamesPlayed(stats) >= GAMES, progress: (stats) => progressToward(gamesPlayed(stats), GAMES) },
  { id: 'party_played', title: 'Life of the Party', description: `Play ${ROUNDS} party rounds.`, tier: 'silver', icon: 'party-popper', isUnlocked: (stats) => total(stats, 'played') >= ROUNDS, progress: (stats) => progressToward(total(stats, 'played'), ROUNDS) },
  { id: 'party_streak', title: 'Hat Trick', description: 'Win three party rounds in a row.', tier: 'gold', icon: 'fire', isUnlocked: ({ everyone }) => everyone.bestStreak >= STREAK, progress: ({ everyone }) => progressToward(everyone.bestStreak, STREAK) }
]
