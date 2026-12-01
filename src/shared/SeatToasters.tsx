import { Toaster } from '@rific/toaster'
import { type ReactNode, useCallback } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import { type EdgeInsets, SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context'

import { type Zone, ZONE_RECTS } from '@/shared/match/playerZones'
import type { Player, PlayerMap } from '@/shared/match/types'
import { SEAT_TOAST_STACKS } from '@/shared/useUnlockToasts'

/** Where one person's toasts go: the zone of the window that's theirs (a half for two, a quarter for four), and the angle they read it
 * at (180 on the far side face to face, 0 otherwise). */
export interface SeatToastSpot {
  rotation: 0 | 180
  zone: Zone
}

/** 2 Player's unlock toasts: one @rific/toaster Toaster per seat (its `stack`, SEAT_TOAST_STACKS), each laid in that seat's half of the
 * screen and turned to face them, so each player reads their own toasts the right way up, on their own side: at their end of the table face
 * to face, and on their own half side by side (Jay, 2026-10-20: three toasts for one player and one for the other are two stacks, one on each
 * side). The app's main Toaster keeps every other toast. Mounted on the game screen in 2 Player; each Toaster draws nothing until its stack
 * has a toast. */
export function SeatToasters({ spots }: { spots: PlayerMap<SeatToastSpot> }) {
  return (
    <>
      {(Object.keys(spots).map(Number) as Player[]).map((player) => (
        <SeatToaster key={player} spot={spots[player]!} stack={SEAT_TOAST_STACKS[player]} />
      ))}
    </>
  )
}

function SeatToaster({ spot: { rotation, zone }, stack }: { spot: SeatToastSpot; stack: string }) {
  // Inside the Toaster's own Portal, so the frame is drawn over the screen only while the stack has toasts.
  const renderFrame = useCallback(
    (toasts: ReactNode) => (
      <SeatFrame rotation={rotation} stack={stack} zone={zone}>
        {toasts}
      </SeatFrame>
    ),
    [rotation, stack, zone]
  )
  // The main Toaster's settings (_layout.tsx), plus keyboardAware off: the keyboard rises from the screen's own bottom, not a turned frame's.
  return <Toaster clearButton={null} historyButton={null} keyboardAware={false} limit={1} renderFrame={renderFrame} stack={stack} />
}

// A frame turned 180 has its own top at the window's bottom and its own left at the window's right, so the window's insets swap edges.
function frameInsetsFor(insets: EdgeInsets, rotation: SeatToastSpot['rotation']): EdgeInsets {
  return rotation === 180 ? { bottom: insets.top, left: insets.right, right: insets.left, top: insets.bottom } : insets
}

// One half of the window, turned to `rotation` about its own center, with the safe-area insets of the window edges it touches moved onto its
// own edges, so the stack sits at its seat's edge clear of the notch or home indicator there. Lets touches through, so only the toasts take
// them.
function SeatFrame({ children, rotation, stack, zone }: SeatToastSpot & { children: ReactNode; stack: string }) {
  const window = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const { left, top, right, bottom } = ZONE_RECTS[zone]
  const rect = { height: (bottom - top) * window.height, left: left * window.width, top: top * window.height, width: (right - left) * window.width }
  // Only the edges the zone shares with the window have an inset: the ones it shares with another zone don't.
  const zoneInsets = { top: top === 0 ? insets.top : 0, left: left === 0 ? insets.left : 0, right: right === 1 ? insets.right : 0, bottom: bottom === 1 ? insets.bottom : 0 }
  const frameInsets = frameInsetsFor(zoneInsets, rotation)
  return (
    <View pointerEvents='box-none' style={[styles.frame, { ...rect, transform: [{ rotate: `${rotation}deg` }] }]} testID={`${stack}-frame`}>
      <SafeAreaInsetsContext.Provider value={frameInsets}>{children}</SafeAreaInsetsContext.Provider>
    </View>
  )
}

const styles = StyleSheet.create({
  frame: { position: 'absolute' }
})
