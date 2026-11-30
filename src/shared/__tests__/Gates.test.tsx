import { act, render } from '@testing-library/react-native'
import type { ReactElement } from 'react'

import { Gates } from '@/shared/match/Gates'
import { pickupRadiusPx } from '@/shared/powerups'

// Each gate is @tastic/sprites' vortex Portal (its own tests cover the drawing), drawn once into an
// image and turned. Drawn live, four gates' curved arms took 40% of an LG Stylo 6's main thread.
const mockPortalProps: Record<string, unknown>[] = []
const mockClock = { value: 0.25 }
jest.mock('@tastic/sprites/portal', () => ({
  Portal: (props: Record<string, unknown>) => {
    mockPortalProps.push(props)
    return null
  },
  portalSpin: (progress: number, turns: number) => progress * turns * Math.PI * 2,
  usePortalProgress: () => mockClock
}))

interface Vortex {
  r: number
  color: string
  core: string
  mirrored: boolean
}
interface DrawnGate {
  transform: { value: [{ translateX: number }, { translateY: number }, { rotate: number }] }
  image: { props: Record<string, unknown> }
}
let mockGates: DrawnGate[] = []
const mockDrawn: { scale: number; vortex: Vortex; at: number; pixels: number }[] = []
let mockSurfaces = true
jest.mock('@shopify/react-native-skia', () => ({
  __esModule: true,
  FilterMode: { Linear: 1 },
  MipmapMode: { None: 0 },
  Group: ({ transform, children }: { transform: DrawnGate['transform']; children: DrawnGate['image'] }) => {
    mockGates.push({ transform, image: children })
    return null
  },
  Image: () => null,
  // A picture here is the element it's of; its image names the vortex.
  drawAsPicture: async (element: ReactElement<{ transform: [{ scale: number }]; children: ReactElement<{ vortex: Vortex; at: number }> }>) => ({ scale: element.props.transform[0].scale, ...element.props.children.props }),
  Skia: {
    Surface: {
      Make: (width: number, height: number) => {
        if (!mockSurfaces) return null
        expect(height).toBe(width)
        const made = { image: null as unknown }
        return {
          getCanvas: () => ({
            drawPicture: (picture: { scale: number; vortex: Vortex; at: number }) => {
              mockDrawn.push({ ...picture, pixels: width })
              made.image = { of: picture.vortex }
            }
          }),
          flush: () => undefined,
          makeImageSnapshot: () => made.image
        }
      }
    }
  }
}))

const COLORS = { pairs: ['#00d5b0', '#ff8dbe'] as const, core: '#0F0F0F' }
const PORTALS = [
  { a: { x: 2, y: 3 }, b: { x: 40, y: 70 } },
  { a: { x: 40, y: 3 }, b: { x: 2, y: 70 } }
]

const value = (prop: unknown) => (prop as { value: unknown }).value

// The gates as they're drawn once their pictures are made.
async function gates(props: Partial<Parameters<typeof Gates>[0]> = {}) {
  const view = await render(<Gates portals={PORTALS} cellPx={8} colors={COLORS} {...props} />)
  await act(async () => undefined)
  mockGates = []
  await view.rerender(<Gates portals={PORTALS} cellPx={8} colors={COLORS} {...props} />)
  return mockGates
}

beforeEach(() => {
  mockPortalProps.length = 0
  mockDrawn.length = 0
  mockSurfaces = true
})

describe('Gates', () => {
  it('draws a vortex at the middle of every gate cell, the size of a powerup box', async () => {
    const drawn = await gates()
    expect(drawn.map(({ transform }) => [transform.value[0].translateX, transform.value[1].translateY])).toEqual([
      [20, 28],
      [324, 564],
      [324, 28],
      [20, 564]
    ])
    for (const { image } of drawn) {
      const { x, y, width, height, image: picture } = image.props as { x: number; y: number; width: number; height: number; image: { of: Vortex } }
      expect(picture.of.r).toBe(pickupRadiusPx(8))
      // Round its middle, with room for the glow past the radius.
      expect(x).toBe(y)
      expect(-x).toBeGreaterThan(pickupRadiusPx(8) * 1.15)
      expect(width).toBe(height)
      expect(width).toBeCloseTo(-2 * x, 0)
    }
  })

  it('draws each picture once, finer than the screen, and as large on the board as it was drawn', async () => {
    const drawn = await gates()
    expect(mockDrawn).toHaveLength(2)
    for (const { scale, at, pixels } of mockDrawn) {
      expect(scale).toBeGreaterThanOrEqual(2)
      const { x, width } = drawn[0].image.props as { x: number; width: number }
      expect(at).toBe(-x)
      expect(pixels / scale).toBeCloseTo(width)
      expect(pixels).toBeGreaterThanOrEqual(2 * at * scale)
    }
  })

  it("gives each pair its own color, the second pair the mirror image, and every gate the board's core", async () => {
    const drawn = await gates()
    const looks = drawn.map(({ image }) => (image.props.image as { of: Vortex }).of)
    expect(looks.map(({ color, mirrored, core }) => [color, mirrored, core])).toEqual([
      ['#00d5b0', false, '#0F0F0F'],
      ['#00d5b0', false, '#0F0F0F'],
      ['#ff8dbe', true, '#0F0F0F'],
      ['#ff8dbe', true, '#0F0F0F']
    ])
  })

  it('turns every gate on one clock, the mirror image the other way', async () => {
    const drawn = await gates()
    // A quarter of the way through the clock's loop: a quarter turn.
    expect(drawn.map(({ transform }) => transform.value[2].rotate)).toEqual([Math.PI / 2, Math.PI / 2, -Math.PI / 2, -Math.PI / 2])
  })

  it("takes a game's own gate size", async () => {
    const drawn = await gates({ cellPx: 18, radius: 7.5 })
    for (const { image } of drawn) expect((image.props.image as { of: Vortex }).of.r).toBe(7.5)
  })

  it('draws new pictures when the theme’s colors change', async () => {
    const view = await render(<Gates portals={PORTALS} cellPx={8} colors={COLORS} />)
    await act(async () => undefined)
    mockGates = []
    const light = { pairs: ['#008f75', '#c64082'] as const, core: '#FAFAFA' }
    await view.rerender(<Gates portals={PORTALS} cellPx={8} colors={light} />)
    await act(async () => undefined)
    expect(mockDrawn.slice(2).map(({ vortex }) => [vortex.color, vortex.core])).toEqual([
      ['#008f75', '#FAFAFA'],
      ['#c64082', '#FAFAFA']
    ])
    expect((mockGates[mockGates.length - 1].image.props.image as { of: Vortex }).of.color).toBe('#c64082')
    // Never the old colors' picture on the new board.
    for (const { image } of mockGates) expect([undefined, null, '#008f75', '#c64082']).toContain((image.props.image as { of: Vortex } | null)?.of.color)
  })

  it('draws them live, on the one clock, where a picture can’t be made', async () => {
    mockSurfaces = false
    await gates()
    const last = mockPortalProps.slice(-4)
    expect(last.map((props) => [props.variant, value(props.x), value(props.y), value(props.radius), value(props.color), props.mirrored])).toEqual([
      ['vortex', 20, 28, pickupRadiusPx(8), '#00d5b0', false],
      ['vortex', 324, 564, pickupRadiusPx(8), '#00d5b0', false],
      ['vortex', 324, 28, pickupRadiusPx(8), '#ff8dbe', true],
      ['vortex', 20, 564, pickupRadiusPx(8), '#ff8dbe', true]
    ])
    for (const props of last) expect(props.progress).toBe(mockClock)
  })
})
