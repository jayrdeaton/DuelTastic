import { defaultColors, getColorRoles, getTriadicPalette, readableTone, type TriadicPalette, useAutoPaperTheme, useThemeSettings } from '@rific/auto-paper'
import { usePartySeatColors } from '@tastic/shell'
import { useMemo } from 'react'

import type { Player, PlayerMap } from '@/shared/match/types'

// The players' colors as they picked them: seat 1's, seat 2's and the third the theme makes from both. The theme's own
// `primary`, `secondary` and `tertiary` are for text: src/pack.ts's `paletteTone` darkens a pale one in light mode so it reads,
// which turns yellow brown. Whatever's filled or drawn with a player's color (a rider, a trail, a button) takes it from here.
export function usePickedColors(): TriadicPalette {
  const { color } = useThemeSettings().settings
  return useMemo(() => (typeof color === 'string' ? getTriadicPalette(color) : color), [color])
}

// What the color picker calls a color ("Blue"), or its code for one that isn't on the picker.
export function colorName(hex: string): string {
  return defaultColors.find(({ value }) => value === hex.toLowerCase())?.label ?? hex.toUpperCase()
}

// Every seat's color in a round, as picked: seats 1's and 2's from the theme's settings, a party's other seats their own. The
// same object until one of them changes.
export function useRoundColors(seats: readonly Player[], cpuSeats: readonly Player[]): PlayerMap<string> {
  const { primary, secondary } = usePickedColors()
  const { colors } = usePartySeatColors(seats, cpuSeats)
  const { 3: third, 4: fourth } = colors
  return useMemo(() => ({ 1: primary, 2: secondary, ...(third !== undefined && { 3: third }), ...(fourth !== undefined && { 4: fourth }) }), [primary, secondary, third, fourth])
}

export interface ColorShades {
  // What's written on a fill of a player's color.
  onFill: (color: string) => string
  // The player's color for words, scores and line icons on a card or the page: the theme's own shade of it, which reads there.
  text: (color: string) => string
  // A result card's header (@rific/dialogs' DialogHeader) in a player's color, as the dialogs draw theirs: the title in the shade
  // that reads, and the icon as picked with a thin line of that shade round it where the two differ.
  header: (color: string) => { color: string; iconColor?: string; iconLine?: string }
}

// The shades that go with any player's color, a party's third and fourth included, which the theme has none of
// (2026-12-31: a yellow player's score was 1.4:1 on a white card).
export function useColorShades(): ColorShades {
  const { colors, dark } = useAutoPaperTheme()
  const { surface } = colors
  return useMemo(() => {
    const text = (color: string) => readableTone(color, dark)
    return {
      onFill: (color) => getColorRoles(color, surface).onColor,
      text,
      header: (color) => {
        const shade = text(color)
        return shade.toLowerCase() === color.toLowerCase() ? { color } : { color: shade, iconColor: color, iconLine: shade }
      }
    }
  }, [surface, dark])
}
