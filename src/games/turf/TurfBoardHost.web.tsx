import { lazySkia } from '@rific/skia'

import type { TurfBoardProps } from './TurfBoard'

// TurfBoard.tsx imports Skia, which binds to CanvasKit the moment the module is evaluated, so it's only imported once CanvasKit
// has loaded (trap/components/GameBoardHost.web.tsx says why).
export default lazySkia<TurfBoardProps>(() => import('./TurfBoard').then((m) => ({ default: m.TurfBoard })))
