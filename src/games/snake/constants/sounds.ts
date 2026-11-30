// Snake's own clips (../sounds), since no other game in the pack plays them. Relative requires, not
// the @/ alias: static require() calls are what Metro's asset plugin resolves at bundle time.
//
// A component opens only the clips it plays, one useGameSound call each, as the other games do.
// Every call is a pool of its own with at least one native player, about 60 ms of the JS thread on a
// slow Android phone. One useSnakeSounds hook used to open all six, and four components called it:
// 96 players a match, 4.3 to 7.3 s of a frozen countdown on the LG Stylo 6 (CLAUDE.md, "Android
// performance on the LG Stylo 6", finding 4).
export const SNAKE_SOUNDS = {
  // Short, cheap enough to fire every swipe.
  turn: require('../sounds/retroBlip.wav'),
  // A bigger one-shot for the round actually ending.
  gameOver: require('../sounds/retroLaser.wav'),
  countdownTick: require('../sounds/retroTick.wav'),
  // A more energetic cue than the tick, distinct for "GO!".
  countdownGo: require('../sounds/retroJump.wav'),
  // Reads as a deliberate "use item" beat rather than an ordinary turn's plain blip.
  activate: require('../sounds/retroBlipReverse.wav'),
  // countdownGo's clip again, an upbeat "got it!". The two never sound at once.
  pickup: require('../sounds/retroJump.wav')
}
