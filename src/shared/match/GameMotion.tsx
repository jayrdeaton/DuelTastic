import { ReducedMotionConfig, ReduceMotion } from 'react-native-reanimated'

// The board's animations (the daze stars, It's glow, a crash's burst, the boxes' pulse, the gates' spin)
// say what's happening in a round rather than decorate it, so they run whatever the phone's Reduce
// Motion says (Jay, 2026-12-09). Under Reduce Motion, Reanimated finishes a timed animation at once,
// which left the daze stars and It's ring standing still. Reanimated's setting is app-wide, so it's
// overridden only while a play screen is up (put back as it goes), and Home and the loadouts, with
// Settings opened there, still follow the phone. How to Play, over the board or not, reads the phone's own setting
// (useReducedMotion) and keeps following it.
export function GameMotion() {
  return <ReducedMotionConfig mode={ReduceMotion.Never} />
}
