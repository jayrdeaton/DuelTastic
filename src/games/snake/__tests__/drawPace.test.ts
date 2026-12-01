import { drawsSlowly, timeFrame, TIMING, UNTIMED } from '@/games/snake/utils/drawPace'

const played = (...frames: number[]) => frames.reduce(timeFrame, TIMING)
const of = (count: number, ms: number) => Array<number>(count).fill(ms)
// The half second that isn't timed, to the frame.
const settled = of(5, 100)

describe('how smoothly a countdown is drawn', () => {
  // Countdowns on the LG Stylo 6 at 35 segments a snake, as frames of 17, 33, 50 and 67 ms.
  it.each([
    ['four snakes', [0, 31, 20, 3], true],
    ['four snakes', [0, 15, 29, 5], true],
    ['four snakes', [0, 13, 30, 6], true],
    ['three snakes', [5, 50, 10, 1], true],
    ['three snakes', [3, 41, 13, 3], true],
    ['three snakes', [1, 43, 14, 2], true],
    ['two snakes', [38, 48, 2, 1], false],
    ['two snakes', [44, 45, 4, 0], false],
    ['two snakes', [43, 41, 5, 0], false]
  ])('knows the Stylo with %s: %j', (_, counts, slow) => {
    expect(drawsSlowly(played(...settled, ...counts.flatMap((count, i) => of(count, (1000 / 60) * (i + 1)))))).toBe(slow)
  })

  // An iPhone in Low Power Mode draws 30, steadily.
  it.each([30, 60, 90, 120])('is not slow at a steady %i frames a second', (fps) => {
    expect(drawsSlowly(played(...settled, ...of(Math.round(2.4 * fps), 1000 / fps)))).toBe(false)
  })

  it('is not slow for a few hitches, at 60 or at 30', () => {
    expect(drawsSlowly(played(...settled, ...of(60, 1000 / 60), 200, 150, 200, ...of(60, 1000 / 60)))).toBe(false)
    expect(drawsSlowly(played(...settled, ...of(60, 1000 / 30), ...of(6, 1000 / 15)))).toBe(false)
  })

  it('leaves out its first half second, while the screen is arriving', () => {
    expect(drawsSlowly(played(...settled, ...of(100, 1000 / 60)))).toBe(false)
    expect(played(...settled, ...of(7, 20)).frames).toBe(7)
    expect(played(...settled, ...of(7, 20)).slowFrames).toBe(0)
  })

  it('is not slow for the app having been away, or a hidden tab', () => {
    expect(drawsSlowly(played(...settled, ...of(60, 1000 / 60), 8000, ...of(60, 1000 / 60)))).toBe(false)
    expect(drawsSlowly(played(...of(100, 1000)))).toBe(false)
  })

  it('needs enough frames to say', () => {
    expect(drawsSlowly(played(...settled, ...of(9, 100)))).toBe(false)
    expect(drawsSlowly(played(...settled, ...of(10, 100)))).toBe(true)
    expect(drawsSlowly(UNTIMED)).toBe(false)
  })

  it('counts nothing when no countdown is timed', () => {
    expect(timeFrame(UNTIMED, 100)).toEqual(UNTIMED)
  })
})
