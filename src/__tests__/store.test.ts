import { selectGuideVersionSeen as selectSnakeGuide } from '@/games/snake/guide'
import { selectGuideVersionSeen as selectTagGuide } from '@/games/tag/guide'
import { selectGuideVersionSeen as selectTrapGuide } from '@/games/trap/redux/guideSlice'
import { selectGuideVersionSeen as selectTurfGuide } from '@/games/turf/guide'

type StoreModule = typeof import('@/pack')
type AsyncStorageModule = typeof import('@react-native-async-storage/async-storage')
type AsyncStorage = AsyncStorageModule['default']

// redux-persist keeps each slice as its own JSON string inside the root blob.
const rootBlob = (slices: Record<string, unknown>) => JSON.stringify(Object.fromEntries([...Object.entries(slices), ['_persist', { version: -1, rehydrated: true }]].map(([key, value]) => [key, JSON.stringify(value)])))

// The real pack store (pack.ts), loaded fresh against the in-memory AsyncStorage mock, so this
// checks the key the actual persistConfig reads and writes, not a copy of the config.
async function launch(items: Record<string, string>) {
  let loaded: StoreModule | undefined
  let storage: AsyncStorage | undefined
  jest.isolateModules(() => {
    // The official mock is a plain CommonJS object (module.exports = the mock), with no `default`.
    storage = require('@react-native-async-storage/async-storage') as AsyncStorage
    // Its multiSet writes before its first await, so storage is seeded before the store reads it.
    void storage.multiSet(Object.entries(items))
    loaded = require('@/pack') as StoreModule
  })
  const { persistor, store } = loaded as StoreModule
  await new Promise<void>((resolve) => {
    if (persistor.getState().bootstrapped) resolve()
    else persistor.subscribe(() => persistor.getState().bootstrapped && resolve())
  })
  // Drains redux-persist's write queue, so the root blob is written and no timer outlives the test.
  await persistor.flush()
  return { store, storage: storage as AsyncStorage }
}

const root = (state: unknown) => state as Record<string, unknown>

// On the web every Tastic game shares games.infinitetoken.com's localStorage, where redux-persist's
// default prefix would make this pack's state the same persist:root every game writes.
describe("the pack store's storage key", () => {
  it('writes its state under its own prefix, dueltastic:root, and nothing else', async () => {
    const { storage } = await launch({})

    expect(await storage.getAllKeys()).toEqual(['dueltastic:root'])
  })

  // Solo is kept from launch to launch (Snake's), as the CPU is; a person isn't (the next test).
  it('reads its state back from dueltastic:root on the next launch', async () => {
    const { store } = await launch({ 'dueltastic:root': rootBlob({ turfGuide: { versionSeen: 1 }, opponent: { seatTwo: 'nobody' } }) })

    expect(selectTurfGuide(store.getState())).toBe(1)
    expect(store.getState().opponent).toEqual({ seatTwo: 'nobody' })
  })

  // A person in seat 2 lasts until the app closes (@tastic/shell 0.29, Jay 2026-12-05): a launch opens on the CPU.
  it('opens on the CPU when a person was in seat 2', async () => {
    const { store } = await launch({ 'dueltastic:root': rootBlob({ opponent: { seatTwo: 'person' } }) })

    expect(store.getState().opponent).toEqual({ seatTwo: 'cpu' })
  })

  it('starts a fresh install with the CPU in seat 2 and every game unseen', async () => {
    const { store } = await launch({})
    const state = store.getState()

    expect(state.opponent).toEqual({ seatTwo: 'cpu' })
    expect([selectTrapGuide(state), selectTurfGuide(state), selectTagGuide(state), selectSnakeGuide(state)]).toEqual([0, 0, 0, 0])
  })

  it("mounts each game's own keys beside the shell's", async () => {
    const { store } = await launch({})
    const keys = Object.keys(root(store.getState()))

    for (const id of ['trap', 'turf', 'tag', 'snake']) expect(keys).toEqual(expect.arrayContaining([`${id}Settings`, `${id}Controls`, `${id}Achievements`, `${id}Guide`]))
    expect(keys).toEqual(expect.arrayContaining(['theme', 'haptic', 'sound', 'keepAwake', 'profiles', 'profileSelection', 'seatColors', 'appSettings', 'opponent', 'liveplay']))
    // Every game takes four (maxPlayers), and party rounds have stats of their own (shared/partyStats.tsx).
    expect(keys).toEqual(expect.arrayContaining(['party', 'partyAchievements']))
  })

  // Seats 3's and 4's guest colors are the pack's own until someone picks one (the shell's usePartySeatColors).
  it('reads a save from before seats 3 and 4 as it is, with nobody picked for them', async () => {
    const seatColors = { lastGuestColor: { 1: '#9c27b0', 2: '#ff9800' }, lastCpuColor: '#ff9800', profileColors: {} }
    const { store } = await launch({ 'dueltastic:root': rootBlob({ profileSelection: { 1: null, 2: null }, seatColors }) })
    const state = store.getState()

    expect(state.profileSelection).toEqual({ 1: null, 2: null, 3: null, 4: null })
    expect(state.seatColors).toEqual(seatColors)
    expect(root(state).party).toEqual({ players: 2, cpusAlone: 1, cpusTogether: 0 })
  })
})
