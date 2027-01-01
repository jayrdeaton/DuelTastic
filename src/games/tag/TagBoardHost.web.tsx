import { lazySkia } from '@rific/skia'

import type { TagBoardProps } from './TagBoard'

// TagBoard.tsx imports Skia, which binds to CanvasKit the moment the module is evaluated, so it's only imported once CanvasKit
// has loaded (trap/components/GameBoardHost.web.tsx says why).
export default lazySkia<TagBoardProps>(() => import('./TagBoard').then((m) => ({ default: m.TagBoard })))
