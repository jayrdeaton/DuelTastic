import { finishRound, ordinal, outPlace, rankBy } from '@/shared/match/places'

describe('places', () => {
  it('puts a seat that goes out just behind everyone still in, seats that go out together sharing it', () => {
    expect(outPlace(3)).toBe(4)
    // Two of four at once
    expect(outPlace(2)).toBe(3)
  })

  it('is a win for the last seat in', () => {
    expect(finishRound([[2]], { 1: 3, 3: 4, 4: 2 })).toEqual({ type: 'win', winner: 2, places: { 1: 3, 2: 1, 3: 4, 4: 2 } })
  })

  it('is a draw between the last seats, out on the same tick', () => {
    expect(finishRound([[1, 4]], { 2: 4, 3: 3 })).toEqual({ type: 'draw', places: { 1: 1, 2: 4, 3: 3, 4: 1 } })
  })

  it('ranks everyone left when a clock runs out, ties sharing a place', () => {
    const score = { 1: 10, 2: 40, 3: 10, 4: 0 }
    expect(
      finishRound(
        rankBy([1, 2, 3], (seat) => score[seat]),
        { 4: 4 }
      )
    ).toEqual({ type: 'win', winner: 2, places: { 1: 2, 2: 1, 3: 2, 4: 4 } })
    expect(
      finishRound(
        rankBy([1, 3], (seat) => score[seat]),
        { 2: 4, 4: 3 }
      )
    ).toEqual({ type: 'draw', places: { 1: 1, 2: 4, 3: 1, 4: 3 } })
  })

  it('reads as 1ST to 4TH', () => {
    expect([1, 2, 3, 4].map(ordinal)).toEqual(['1ST', '2ND', '3RD', '4TH'])
  })
})
