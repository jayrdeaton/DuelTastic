import { useAutoPaperTheme } from '@rific/auto-paper'
import { drawAsPicture, FilterMode, Group, Image, MipmapMode, Skia, type SkImage } from '@shopify/react-native-skia'
import { cellToPixel, type GridCell } from '@tastic/grid'
import { Portal, portalSpin, usePortalProgress } from '@tastic/sprites/portal'
import { useEffect, useMemo, useState } from 'react'
import { PixelRatio } from 'react-native'
import { type SharedValue, useDerivedValue, useSharedValue } from 'react-native-reanimated'

import { type GateColors, gateColors } from '@/shared/match/gateColors'
import type { PlayerMap } from '@/shared/match/types'
import { usePickedColors } from '@/shared/playerColors'
import { pickupRadiusPx } from '@/shared/powerups'

// The gates of the linked-gates arena (Portals, in every game),
// drawn the same in every game: @tastic/sprites' vortex Portal, three arms spinning into a dark core.
// Import it only from a board file: it pulls in Skia, which on web has to wait for CanvasKit (see the
// boards' host pairs).

// The pair colors for the board's theme and the round's seats (gateColors.ts), clear of `accent` where a board
// draws in one of its own rather than the theme's tertiary (Snake's in a party). Call it in the board,
// outside its Canvas: the theme is React context, which doesn't reach inside a Skia Canvas (Skia draws with
// its own renderer).
export function useGateColors(seatColors: PlayerMap<string>, accent?: string): GateColors {
  const { colors, dark } = useAutoPaperTheme()
  const { background } = colors
  const { primary, secondary, tertiary: own } = usePickedColors()
  const tertiary = accent ?? own
  const { 3: third, 4: fourth } = seatColors
  return useMemo(
    () =>
      gateColors(
        { primary, secondary, tertiary, background },
        dark,
        [third, fourth].filter((color) => color !== undefined)
      ),
    [primary, secondary, tertiary, background, dark, third, fourth]
  )
}

// A vortex's picture, drawn once and turned (see useVortexImage).
interface Vortex {
  r: number
  color: string
  core: string
  // The mirror image, turning the other way.
  mirrored: boolean
}

// The vortex as @tastic/sprites draws it, turning with its clock. Portal takes everything as shared
// values.
function LiveVortex({ vortex: { r, color, core, mirrored }, cx, cy, progress }: { vortex: Vortex; cx: number; cy: number; progress: SharedValue<number> }) {
  const sx = useDerivedValue(() => cx, [cx])
  const sy = useDerivedValue(() => cy, [cy])
  const sr = useDerivedValue(() => r, [r])
  const sColor = useDerivedValue(() => color, [color])
  const sCore = useDerivedValue(() => core, [core])
  return <Portal variant='vortex' x={sx} y={sy} radius={sr} color={sColor} coreColor={sCore} mirrored={mirrored} progress={progress} />
}

// The vortex at the start of its turn, for its picture.
function StillVortex({ vortex, at }: { vortex: Vortex; at: number }) {
  const progress = useSharedValue(0)
  return <LiveVortex vortex={vortex} cx={at} cy={at} progress={progress} />
}

// How far a vortex's picture reaches from its middle, as a share of its radius and in px: the glow
// round its arms' tips runs a little past the radius.
const IMAGE_REACH = 1.2
const IMAGE_MARGIN = 1
// Pixels to a screen pixel in a vortex's picture, so it's as sharp turned as drawn.
const IMAGE_SCALE = 2

// A vortex's picture: from its middle to its edge and its size across, in px, and in pixels.
function imageSize(r: number) {
  const scale = PixelRatio.get() * IMAGE_SCALE
  const half = r * IMAGE_REACH + IMAGE_MARGIN
  const pixels = Math.ceil(half * 2 * scale)
  return { scale, half, pixels, across: pixels / scale }
}

// The vortex as a raster image: undefined until it's made, null if it can't be. On a CPU surface, not
// a GPU one: a GPU surface is freed on the garbage collector's thread, which corrupts Skia's GPU cache
// (HexFleet's shipImages.tsx).
async function rasterizeVortex(vortex: Vortex): Promise<SkImage | null> {
  const { scale, half, pixels } = imageSize(vortex.r)
  const picture = await drawAsPicture(
    <Group transform={[{ scale }]}>
      <StillVortex vortex={vortex} at={half} />
    </Group>
  )
  const surface = Skia.Surface.Make(pixels, pixels)
  if (!surface) return null
  surface.getCanvas().drawPicture(picture)
  surface.flush()
  return surface.makeImageSnapshot()
}

// A vortex only ever turns, so it's drawn once, into an image, and the image turned. Drawn live, its
// curved arms are stroked paths, which a GPU that can't anti-alias those itself (the LG Stylo 6's) has
// Skia rasterize on the CPU every frame: four gates took 40% of the main thread. And a gate was fifteen
// animated values on its board, each read back from the UI thread whenever the board was recorded
// again (CLAUDE.md, "Android performance on the LG Stylo 6").
function useVortexImage(vortex: Vortex): SkImage | null | undefined {
  const { r, color, core, mirrored } = vortex
  const [made, setMade] = useState<{ image: SkImage | null; key: string } | null>(null)
  const key = `${r} ${color} ${core} ${mirrored}`
  useEffect(() => {
    let wanted = true
    rasterizeVortex({ r, color, core, mirrored })
      .catch(() => null)
      .then((image) => {
        if (wanted) setMade({ image, key })
      })
    return () => {
      wanted = false
    }
  }, [r, color, core, mirrored, key])
  return made?.key === key ? made.image : undefined
}

// One gate: a vortex in its pair's color.
function Gate({ cell, cellPx, vortex, image, progress }: { cell: GridCell; cellPx: number; vortex: Vortex; image: SkImage | null | undefined; progress: SharedValue<number> }) {
  const { x, y } = cellToPixel(cell, cellPx)
  const cx = x + cellPx / 2
  const cy = y + cellPx / 2
  // The vortex turns once in a loop of its clock, its mirror image the other way.
  const turns = vortex.mirrored ? -1 : 1
  const transform = useDerivedValue(() => [{ translateX: cx }, { translateY: cy }, { rotate: portalSpin(progress.value, turns) }], [cx, cy, turns])
  if (image === null) return <LiveVortex vortex={vortex} cx={cx} cy={cy} progress={progress} />
  const { half, across } = imageSize(vortex.r)
  return (
    <Group transform={transform}>
      <Image image={image ?? null} x={-half} y={-half} width={across} height={across} sampling={{ filter: FilterMode.Linear, mipmap: MipmapMode.None }} />
    </Group>
  )
}

// One linked pair of gates.
function GatePair({ portal, cellPx, vortex, progress }: { portal: { a: GridCell; b: GridCell }; cellPx: number; vortex: Vortex; progress: SharedValue<number> }) {
  const image = useVortexImage(vortex)
  return (
    <>
      <Gate cell={portal.a} cellPx={cellPx} vortex={vortex} image={image} progress={progress} />
      <Gate cell={portal.b} cellPx={cellPx} vortex={vortex} image={image} progress={progress} />
    </>
  )
}

// Every pair's two ends look alike (either one is the way in), and the pairs differ twice over, so a
// rider can see where a gate comes out, the far corner that matches: each pair has its own color, and
// the second pair turns the other way, which a red-green colorblind player can still see (teal and
// pink, the pairs with the default seats, come out the same gray for them). All gates run on one
// clock, so both ends of a pair turn in step.
//
// A gate is the size of the game's powerup box, `radius`: a landmark, not a one-cell blip, though the
// real hitbox is still its own cell. That's pickupRadiusPx unless the game sizes its boxes its own
// way (Snake's, which a snake only takes from their own cell).
export function Gates({ portals, cellPx, colors, radius = pickupRadiusPx(cellPx) }: { portals: readonly { a: GridCell; b: GridCell }[]; cellPx: number; colors: GateColors; radius?: number }) {
  const progress = usePortalProgress()
  return (
    <>
      {portals.map((portal, pair) => (
        <GatePair key={pair} portal={portal} cellPx={cellPx} vortex={{ r: radius, color: colors.pairs[pair % 2], core: colors.core, mirrored: pair % 2 === 1 }} progress={progress} />
      ))}
    </>
  )
}
