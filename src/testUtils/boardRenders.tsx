import type { ReactNode } from 'react'
import { useRef } from 'react'

// For the tests that a board's steps don't render its Skia tree again: a Canvas that counts how often
// it's rendered without drawing what it's handed, and shared values that last, as they do for real,
// with every change made to them counted. A test hands `mockSkia` and `mockReanimated` to jest.mock.
export const boardRenders = { canvas: 0, changes: 0 }

const inert: object = new Proxy(function () {}, { get: (_target, prop) => (prop === 'then' ? undefined : inert), apply: () => inert, construct: () => inert })

const skia: Record<string, unknown> = {
  __esModule: true,
  Canvas: (_props: { children: ReactNode }) => {
    boardRenders.canvas++
    return null
  }
}
export const mockSkia = new Proxy(skia, { get: (target, prop: string) => (prop in target ? target[prop] : inert) })

function makeShared(initial: unknown) {
  return {
    current: initial,
    get value() {
      return this.current
    },
    set value(next: unknown) {
      boardRenders.changes++
      this.current = next
    },
    get() {
      return this.current
    },
    set(next: unknown) {
      this.value = next
    },
    modify(change: (value: unknown) => unknown) {
      boardRenders.changes++
      this.current = change(this.current)
    }
  }
}

export const mockReanimated = {
  ...(jest.requireActual('@/__mocks__/react-native-reanimated') as object),
  useSharedValue: function useSharedValue(initial: unknown) {
    const ref = useRef<ReturnType<typeof makeShared> | null>(null)
    ref.current ??= makeShared(initial)
    return ref.current
  },
  useFrameCallback: () => undefined
}
