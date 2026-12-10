import type { ReactNode } from 'react'
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native'

export interface BoardFrameProps {
  // The board as drawn (drawnSize): the frame's own size.
  width: number
  height: number
  onLayout?: (e: LayoutChangeEvent) => void
  testID?: string
  children?: ReactNode
}

// A box over the board's own outline, for what each player's part of the board shows: the dashed areas of the
// countdown and the result cards, the OUT banners and the corner readouts (Jay, 2026-12-10: on the board, not
// out to the window's edges). Laid out in the area the board is centered in (MatchScreen's and Snake's
// boardArea) and centered the same way, so where the window leaves room beside the board (at a computer, a
// landscape iPad) they keep to the board's edges, where its colored edge is and where swipes count. Lets every
// touch through to the board, but for what's in it.
export function BoardFrame({ width, height, onLayout, testID, children }: BoardFrameProps) {
  return (
    <View pointerEvents='box-none' style={styles.center}>
      <View pointerEvents='box-none' style={{ height, width }} onLayout={onLayout} testID={testID}>
        {children}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' }
})
