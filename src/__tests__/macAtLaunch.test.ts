const mockTold = jest.fn()
jest.mock('@rific/core', () => ({ ...jest.requireActual('@rific/core'), setTouchPrimaryDevice: mockTold }))

// Only @tastic/input's native module can tell an iOS app on a Mac from one on an iPad, and it says so as its keys module loads
// (@tastic/input/keys). Home and the setup screens already ask, for their layout and the key pickers, so it has to load with the
// app: here through each game's play screen, which src/pack.ts imports.
it('has the iOS app on a Mac read as a computer as the pack loads, before any match', () => {
  const { modules } = (globalThis as unknown as { expo: { modules: Record<string, unknown> } }).expo
  modules.TasticInput = { isMac: true, addListener: jest.fn() }
  require('@/pack')
  expect(mockTold).toHaveBeenCalledWith(false)
})
