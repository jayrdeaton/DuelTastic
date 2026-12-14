import { createElement, type ReactNode } from 'react'
import { View } from 'react-native'

// @tastic/shell 0.31's pass and play table page (TableSeats) drags its seats with react-native-sortables, and
// GameRoute imports that page for every pack, so the library loads in this app's tests too. Its real build calls
// Reanimated's makeMutable at import, which the Reanimated mock here doesn't have, and no game here is pass and
// play, so the drag is never shown: a plain View stands in, as in the shell's own tests.
const Flex = ({ children, ...props }: { children?: ReactNode }) => createElement(View, { testID: 'sortable-flex', ...props }, children)
const Handle = ({ children, style }: { children?: ReactNode; style?: unknown }) => createElement(View, { style } as object, children)

export default { Flex, Handle }
