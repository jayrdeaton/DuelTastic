import { getContrastRatio } from '@rific/auto-paper'
import { act, fireEvent, render, screen, within } from '@testing-library/react-native'

import type { BoardFit } from '@/shared/match/boardFit'
import { clockText, coveredSeats, headAt, READOUT_COVERED_OPACITY, readoutCorner, Readouts, type ReadoutsProps } from '@/shared/match/Readout'

// Every game's readouts, in every mode, are this one component (Jay, 2026-12-09): a pill in each player's corner
// with what they hold first, then how they're doing, faded while a rider's head is under it.

let mockAtComputer = false
jest.mock('@tastic/shell', () => ({ MATCH_CHIPS_FADE_MS: 150, useAtComputer: () => mockAtComputer }))
jest.mock('@tastic/hud', () => ({ MONO_FONT: 'mono' }))
jest.mock('@/shared/HeldPowerup', () => {
  const { Text } = jest.requireActual('react-native')
  return { HeldPowerup: ({ icon }: { icon: string | null }) => <Text>{icon ?? 'empty'}</Text> }
})

const COLORS = { 1: '#2196f3', 2: '#f44336', 3: '#4caf50', 4: '#fdd835' }
const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean))
// A phone's board, as big as its room.
const FIT: BoardFit = { size: { width: 400, height: 800 }, room: { width: 400, height: 800 }, grid: { cols: 50, rows: 100 }, cellPx: 8, fills: false }
const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 }

describe('readoutCorner', () => {
  it("puts a round for two's seat 1 at the near end and seat 2 at the far one, on their halves' sides", () => {
    expect([readoutCorner(1, 2, 'faceToFace', true), readoutCorner(2, 2, 'faceToFace', true)]).toEqual(['bottomLeft', 'topRight'])
    expect([readoutCorner(1, 2, 'sideBySide', false), readoutCorner(2, 2, 'sideBySide', false)]).toEqual(['bottomLeft', 'topRight'])
    expect([readoutCorner(1, 2, 'sideBySide', true), readoutCorner(2, 2, 'sideBySide', true)]).toEqual(['bottomRight', 'topLeft'])
  })

  it("puts a party's seats in the corners of the quarters they start in, seat 2 of three in the far right one", () => {
    expect(([1, 2, 3, 4] as const).map((seat) => readoutCorner(seat, 4, 'faceToFace', true))).toEqual(['bottomLeft', 'topRight', 'bottomRight', 'topLeft'])
    expect(([1, 2, 3] as const).map((seat) => readoutCorner(seat, 3, 'faceToFace', true))).toEqual(['bottomLeft', 'topRight', 'bottomRight'])
  })
})

describe('coveredSeats', () => {
  const rects = { 1: { x: 8, y: 764, width: 120, height: 28 }, 2: { x: 272, y: 8, width: 120, height: 28 } }

  it('is the readouts a head is under or beside, by where the head is drawn on the screen', () => {
    expect(coveredSeats(FIT, { width: 400, height: 800 }, rects, [headAt({ x: 5, y: 97 }, 8)])).toEqual([1])
    expect(coveredSeats(FIT, { width: 400, height: 800 }, rects, [headAt({ x: 45, y: 2 }, 8), headAt({ x: 5, y: 97 }, 8)])).toEqual([1, 2])
    // Clear of both, in the middle of the board.
    expect(coveredSeats(FIT, { width: 400, height: 800 }, rects, [headAt({ x: 25, y: 50 }, 8)])).toEqual([])
  })

  it('maps a head through the board scale about the middle of the area, as boardStyle draws it', () => {
    // The same board at half the size, in a room twice as tall as it: centered, with margin above and below.
    const fit: BoardFit = { ...FIT, room: { width: 200, height: 800 } }
    const area = { width: 200, height: 800 }
    // The bottom left cell is drawn 200 down from the top of the board, which starts 200 down.
    const nearBottomLeft = { 1: { x: 8, y: 560, width: 60, height: 28 } }
    expect(coveredSeats(fit, area, nearBottomLeft, [headAt({ x: 1, y: 98 }, 8)])).toEqual([1])
    expect(coveredSeats(fit, area, { 1: { x: 8, y: 764, width: 60, height: 28 } }, [headAt({ x: 1, y: 98 }, 8)])).toEqual([])
  })

  it('is nothing before the area is laid out', () => {
    expect(coveredSeats(FIT, null, rects, [headAt({ x: 5, y: 97 }, 8)])).toEqual([])
  })
})

describe('Readouts', () => {
  beforeEach(() => {
    mockAtComputer = false
  })

  const props: ReadoutsProps = {
    shown: true,
    fit: FIT,
    heads: [],
    seats: [1, 2],
    humanPlayers: [1, 2],
    orientationMode: 'faceToFace',
    p1OnRight: false,
    chipsUp: false,
    insets: NO_INSETS,
    colors: COLORS,
    out: {},
    powerupsOn: true,
    heldIcon: (seat) => (seat === 2 ? 'lightning-bolt' : null),
    content: (seat) => ({ score: String(seat * 2) })
  }
  const readout = (seat: number) => screen.getByTestId(`readout-${seat}`)
  const side = (seat: number) => {
    const { left, top, transform } = flat(readout(seat).props.style)
    return [left !== undefined ? 'left' : 'right', top !== undefined ? 'top' : 'bottom', transform?.[0]?.rotate ?? 'upright']
  }

  it('gives each person in a round for two their own score alone, what they hold first, the far one turned (Jay, 2026-12-10)', async () => {
    await render(<Readouts {...props} />)
    expect(side(1)).toEqual(['left', 'bottom', 'upright'])
    expect(side(2)).toEqual(['right', 'top', '180deg'])
    const texts = (seat: number) =>
      within(readout(seat))
        .getAllByText(/.+/)
        .map((node) => node.props.children)
    expect(texts(1)).toEqual(['empty', '2'])
    expect(texts(2)).toEqual(['lightning-bolt', '4'])
  })

  it('gives the CPU of a round for two its own score in its own corner, with or without powerups', async () => {
    const vsCpu = { ...props, humanPlayers: [1] as const, content: (seat: 1 | 2 | 3 | 4) => ({ score: String(seat) }) }
    const texts = (seat: number) =>
      within(readout(seat))
        .getAllByText(/.+/)
        .map((node) => node.props.children)
    const view = await render(<Readouts {...vsCpu} />)
    expect(texts(2)).toEqual(['lightning-bolt', '2'])
    expect(texts(1)).toEqual(['empty', '1'])
    // Nobody's across the table, so it reads upright, below the chips in the top corner.
    expect(side(2)).toEqual(['right', 'top', 'upright'])
    await view.rerender(<Readouts {...vsCpu} powerupsOn={false} />)
    expect(texts(2)).toEqual(['2'])
    expect(texts(1)).toEqual(['1'])
  })

  it("reads every pill from player 1's end when they're the only person, a party's CPUs' too", async () => {
    await render(<Readouts {...props} seats={[1, 2, 3, 4]} humanPlayers={[1]} />)
    expect([1, 2, 3, 4].map((seat) => side(seat)[2])).toEqual(['upright', 'upright', 'upright', 'upright'])
  })

  it("gives everyone in a party theirs, a CPU's included, and dims one that's out, holding nothing", async () => {
    await render(<Readouts {...props} seats={[1, 2, 3, 4]} humanPlayers={[1, 2, 3, 4]} out={{ 2: 4 }} content={(seat) => ({ score: String(seat), place: '1st' })} />)
    expect([1, 2, 3, 4].map(side)).toEqual([
      ['left', 'bottom', 'upright'],
      ['right', 'top', '180deg'],
      ['right', 'bottom', 'upright'],
      ['left', 'top', '180deg']
    ])
    expect(within(readout(2)).getByText('empty')).toBeTruthy()
    const pill = (seat: number) => (readout(seat) as unknown as { props: { children: { props: { style: unknown } } } }).props.children
    expect(flat(pill(2).props.style).opacity).toBe(0.45)
    expect(flat(pill(1).props.style).opacity).toBeUndefined()
  })

  it('is hidden during the countdown', async () => {
    await render(<Readouts {...props} shown={false} />)
    expect(screen.queryByTestId('readout-1')).toBeNull()
  })

  it('lays its pills out on the board as drawn, not the room round it (Jay, 2026-12-10)', async () => {
    // A computer's window three times as wide as the board, which stays in its own shape in the middle.
    await render(<Readouts {...props} fit={{ ...FIT, room: { width: 1200, height: 800 } }} />)
    expect(flat(screen.getByTestId('readouts').props.style)).toMatchObject({ width: 400, height: 800 })
    // Half the size in a room as wide as it and twice as tall: drawn 200 by 400.
    await render(<Readouts {...props} fit={{ ...FIT, room: { width: 200, height: 800 } }} />)
    expect(flat(screen.getByTestId('readouts').props.style)).toMatchObject({ width: 200, height: 400 })
  })

  it('puts a top pill in its corner as far in as a bottom one, in every mode (Jay, 2026-12-15)', async () => {
    const vsCpu = { ...props, humanPlayers: [1] as const }
    const edges = () => [flat(readout(2).props.style).top, flat(readout(1).props.style).bottom]
    const view = await render(<Readouts {...vsCpu} />)
    expect(edges()).toEqual([8, 8])
    await view.rerender(<Readouts {...vsCpu} chipsBeside />)
    expect(edges()).toEqual([8, 8])
    await view.rerender(<Readouts {...props} />)
    expect(edges()).toEqual([8, 8])
    mockAtComputer = true
    await view.rerender(<Readouts {...vsCpu} />)
    expect(edges()).toEqual([8, 8])
  })

  it('fades a top pill out while the back and settings chips are up over it, and back as they go', async () => {
    const vsCpu = { ...props, humanPlayers: [1] as const }
    const opacities = () => [flat(readout(1).props.style).opacity, flat(readout(2).props.style).opacity]
    const view = await render(<Readouts {...vsCpu} />)
    expect(opacities()).toEqual([1, 1])
    // Between rounds: the CPU's pill, in the top corner the settings chip shares, makes way; player 1's stays.
    await view.rerender(<Readouts {...vsCpu} chipsUp />)
    expect(opacities()).toEqual([1, 0])
    await view.rerender(<Readouts {...vsCpu} chipsUp={false} />)
    expect(opacities()).toEqual([1, 1])
    // A party with one person: both top corners have a chip.
    await view.rerender(<Readouts {...vsCpu} seats={[1, 2, 3, 4]} chipsUp />)
    expect([1, 2, 3, 4].map((seat) => flat(readout(seat).props.style).opacity)).toEqual([1, 0, 1, 0])
  })

  it("keeps a top pill up while the chips are up where they aren't over it", async () => {
    const vsCpu = { ...props, humanPlayers: [1] as const }
    const top = () => flat(readout(2).props.style).opacity
    // Face to face the chips sit on the sides, at the middle.
    const view = await render(<Readouts {...props} chipsUp />)
    expect(top()).toBe(1)
    await view.rerender(<Readouts {...vsCpu} chipsBeside chipsUp />)
    expect(top()).toBe(1)
    // At a computer MatchScreen pads the board in clear of them.
    mockAtComputer = true
    await view.rerender(<Readouts {...vsCpu} chipsUp />)
    expect(top()).toBe(1)
  })
})

describe('clockText', () => {
  it('reads minutes and seconds', () => {
    expect([clockText(65), clockText(9), clockText(120)]).toEqual(['1:05', '0:09', '2:00'])
  })
})

describe('a readout under a head', () => {
  const props: ReadoutsProps = {
    shown: true,
    fit: FIT,
    heads: [],
    seats: [1, 2],
    humanPlayers: [1, 2],
    orientationMode: 'faceToFace',
    p1OnRight: false,
    chipsUp: false,
    insets: NO_INSETS,
    colors: COLORS,
    out: {},
    powerupsOn: false,
    heldIcon: () => null,
    content: () => ({ score: '0' })
  }
  const opacity = (seat: number) => flat(screen.getByTestId(`readout-${seat}`).props.style).opacity

  it('fades to faint while the head is there, and back once it leaves', async () => {
    const view = await render(<Readouts {...props} />)
    await act(async () => {
      fireEvent(screen.getByTestId('readouts'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } })
      fireEvent(screen.getByTestId('readout-1'), 'layout', { nativeEvent: { layout: { x: 8, y: 764, width: 120, height: 28 } } })
      fireEvent(screen.getByTestId('readout-2'), 'layout', { nativeEvent: { layout: { x: 272, y: 8, width: 120, height: 28 } } })
    })
    expect([opacity(1), opacity(2)]).toEqual([1, 1])
    await view.rerender(<Readouts {...props} heads={[headAt({ x: 5, y: 97 }, 8)]} />)
    expect([opacity(1), opacity(2)]).toEqual([READOUT_COVERED_OPACITY, 1])
    await view.rerender(<Readouts {...props} heads={[headAt({ x: 25, y: 50 }, 8)]} />)
    expect([opacity(1), opacity(2)]).toEqual([1, 1])
  })
})

// "IT" is written on the player's own color, which a yellow one's near-white text vanished on (1.3:1, 2026-12-31).
it("writes Tag's IT in a color that reads on the player's own", async () => {
  await render(<Readouts shown fit={FIT} heads={[]} seats={[1, 4]} humanPlayers={[1, 4]} orientationMode='faceToFace' p1OnRight chipsUp={false} insets={NO_INSETS} colors={COLORS} out={{}} powerupsOn={false} heldIcon={() => null} content={() => ({ status: 'IT', statusFilled: true })} />)
  for (const seat of [1, 4] as const) expect(getContrastRatio(flat(within(screen.getByTestId(`readout-${seat}`)).getByText('IT').props.style).color, COLORS[seat])).toBeGreaterThanOrEqual(2.5)
})
