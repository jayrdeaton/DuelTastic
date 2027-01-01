import { lazySkia } from '@rific/skia'

import type { GameBoardProps } from './GameBoard'

// Skia's web target renders through CanvasKit, a WASM build of Skia, and GameBoard.tsx's own `Skia` import
// binds to `global.CanvasKit` once, as the module is evaluated. A plain import here would be evaluated
// before CanvasKit has loaded, since Metro evaluates the whole static import graph up front; lazySkia
// imports the board once it has (@rific/skia's README).
export default lazySkia<GameBoardProps>(() => import('./GameBoard').then((m) => ({ default: m.GameBoard })))
