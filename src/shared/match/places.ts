import type { Places, Player, RoundOutcome } from '@/shared/match/types'

// A party round's places (first, second...), worked out as seats go out. Standard competition ranking,
// so seats that go out together share the place the last of them would have had: of four, the first out
// is 4th, and two out at once while two ride on are both 3rd.

// The place of every seat that goes out together, `left` being how many are still in after them.
export function outPlace(left: number): number {
  return left + 1
}

// How a party round ends between the seats still in, `ranked` best first with ties side by side (one seat,
// the ones that went out together at the end, or everyone left on the clock), given the places already
// taken by the seats that went out before. One seat first wins; more than one is a draw between them.
export function finishRound(ranked: readonly (readonly Player[])[], out: Places): RoundOutcome {
  const places: Places = { ...out }
  let place = 1
  for (const group of ranked) {
    for (const seat of group) places[seat] = place
    place += group.length
  }
  const first = ranked[0]
  return first.length === 1 ? { type: 'win', winner: first[0], places } : { type: 'draw', places }
}

// Seats in order of a score, best first, the ones on the same score side by side (finishRound's `ranked`).
export function rankBy(seats: readonly Player[], score: (seat: Player) => number): Player[][] {
  const groups = new Map<number, Player[]>()
  for (const seat of seats) {
    const value = score(seat)
    const group = groups.get(value)
    if (group) group.push(seat)
    else groups.set(value, [seat])
  }
  return [...groups.entries()].sort(([a], [b]) => b - a).map(([, group]) => group)
}

// How a place reads on a card: 1ST, 2ND, 3RD, 4TH.
export function ordinal(place: number): string {
  return ['1ST', '2ND', '3RD'][place - 1] ?? `${place}TH`
}
