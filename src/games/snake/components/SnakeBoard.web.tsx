// Web loads Skia's CanvasKit before it imports the board (see @rific/skia's README for why);
// SnakeBoard.tsx is the native entry point, which needs none of that.
import { lazySkia } from '@rific/skia'

import type { SnakeBoardProps } from './SnakeBoardCanvas'

export const SnakeBoard = lazySkia<SnakeBoardProps>(() => import('./SnakeBoardCanvas').then((m) => ({ default: m.SnakeBoard })))
