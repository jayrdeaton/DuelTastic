import { distanceField, distanceOrder, distanceWays } from '../distanceField'

// Small deterministic PRNG so a failure reproduces.
function seededRandom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

// The fill as plainly as it can be put, to hold the others to.
function plainly(grid: { cols: number; rows: number }, sources: number[], blocked: Uint8Array): number[] {
  const { cols, rows } = grid
  const steps = new Array<number>(cols * rows).fill(-1)
  const queue = [...new Set(sources)]
  for (const i of queue) steps[i] = 0
  for (const i of queue) {
    const x = i % cols
    const y = Math.floor(i / cols)
    for (const [nx, ny] of [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1]
    ]) {
      const n = ny * cols + nx
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || steps[n] !== -1 || blocked[n]) continue
      steps[n] = steps[i] + 1
      queue.push(n)
    }
  }
  return steps
}

function randomBoard(random: () => number) {
  const pick = (n: number) => Math.floor(random() * n)
  const grid = { cols: 2 + pick(20), rows: 2 + pick(20) }
  const size = grid.cols * grid.rows
  const blocked = new Uint8Array(size)
  for (let i = 0; i < size * random() * 0.5; i++) blocked[pick(size)] = 1
  return { grid, size, blocked, pick }
}

describe('distanceField', () => {
  const grid = { cols: 5, rows: 3 }
  const at = (x: number, y: number) => y * grid.cols + x

  it('counts steps from the nearest source, up, down, left and right', () => {
    const field = distanceField(grid, [at(0, 0), at(4, 2)], new Uint8Array(15))
    expect(field[at(0, 0)]).toBe(0)
    expect(field[at(2, 1)]).toBe(3)
    expect(field[at(4, 0)]).toBe(2)
  })

  it('goes round blocked cells, and marks cells it can’t reach -1', () => {
    // A wall down column 2 with a gap at the bottom; (4, 0) is walled in on its own.
    const blocked = new Uint8Array(15)
    blocked[at(2, 0)] = blocked[at(2, 1)] = 1
    blocked[at(3, 0)] = blocked[at(4, 1)] = 1
    const field = distanceField(grid, [at(0, 0)], blocked)
    expect(field[at(3, 1)]).toBe(6)
    expect(field[at(2, 0)]).toBe(-1)
    expect(field[at(4, 0)]).toBe(-1)
  })

  it('agrees with a plain fill on random boards, sources on blocked cells and all', () => {
    const random = seededRandom(5)
    for (let board = 0; board < 300; board++) {
      const { grid: g, size, blocked, pick } = randomBoard(random)
      const sources = Array.from({ length: 1 + pick(4) }, () => pick(size))
      const plain = plainly(g, sources, blocked)
      expect(Array.from(distanceField(g, sources, blocked))).toEqual(plain)
      // Stopping early: every cell waited for is exact, and nothing else is wrong.
      const until = Array.from({ length: 1 + pick(6) }, () => pick(size))
      const short = distanceField(g, sources, blocked, until)
      for (const i of until) expect(short[i]).toBe(plain[i])
      short.forEach((steps, i) => expect(steps === -1 || steps === plain[i]).toBe(true))
      // And it does stop: nothing is further out than the furthest cell waited for.
      const furthest = Math.max(...until.map((i) => plain[i]))
      if (until.every((i) => plain[i] >= 0)) expect(Math.max(...short)).toBeLessThanOrEqual(furthest)
    }
  })

  it('lists the cells it reached nearest first', () => {
    const random = seededRandom(6)
    for (let board = 0; board < 100; board++) {
      const { grid: g, size, blocked, pick } = randomBoard(random)
      const source = pick(size)
      const { field, reached, cellAt } = distanceOrder(g, source, blocked)
      expect(Array.from(field)).toEqual(plainly(g, [source], blocked))
      const order = Array.from({ length: reached }, (_, k) => cellAt(k))
      expect(new Set(order).size).toBe(field.filter((steps) => steps >= 0).length)
      order.forEach((i, k) => expect(k === 0 ? field[i] === 0 : field[i] >= field[order[k - 1]]).toBe(true))
    }
  })
})

// What a running CPU in Tag asks of each heading: how far is every cell if I go that way first?
describe('distanceWays', () => {
  it('gives the steps from the cell next door each way, from one fill', () => {
    const random = seededRandom(7)
    for (let board = 0; board < 300; board++) {
      const { grid: g, size, blocked, pick } = randomBoard(random)
      const source = pick(size)
      blocked[source] = 0
      const { steps, ways } = distanceWays(g, source, blocked)
      const plain = plainly(g, [source], blocked)
      plain.forEach((s, i) => expect(s < 0 ? steps[i] < 0 : steps[i] === s).toBe(true))
      const x = source % g.cols
      const y = Math.floor(source / g.cols)
      // Up, down, left, right: ALL_DIRECTIONS' order.
      const doors = [y > 0 ? source - g.cols : -1, y < g.rows - 1 ? source + g.cols : -1, x > 0 ? source - 1 : -1, x < g.cols - 1 ? source + 1 : -1]
      doors.forEach((door, way) => {
        if (door < 0 || blocked[door]) return
        const fromDoor = plainly(g, [door], blocked)
        fromDoor.forEach((s, i) => {
          if (s >= 0) expect(steps[i] + (ways[i] & (1 << way) ? -1 : 1)).toBe(s)
        })
      })
    }
  })
})
