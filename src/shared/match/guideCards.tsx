import { type DirectionKeyLabels, DirectionKeysHint, type GuideStep, type SeatDevice, SeatDevicesHint, SeatDiagram, SwipeHint } from '@tastic/hud/guide'
import type { GameGuideContext } from '@tastic/shell'

import { PARTY_SEAT_COLORS } from '@/shared/match/constants'
import type { KeyboardScheme, KeyScheme, Player, PlayerMap } from '@/shared/match/types'

// The How to Play cards every game in the pack shares: how to steer, and how two players share
// one device. Each game adds its own rules card between them (see each game's guideSteps.tsx).
// Copy rules (Jay, 2026-09-24): Title Case titles, bodies of 90 characters or less, no em dashes,
// and only say what's true in every mode - "your half" is only true in two-player, so it lives on
// the two-player card, not the steering one.

// How each scheme reads in a sentence, and on DirectionKeysHint's caps (undefined = draw the arrow
// keys as arrows; 'mouse' has no caps, a mouse seat drags rather than pressing anything).
// Deliberately not the loadout's own picker labels ('Arrows+Space'), which aren't prose.
const KEY_PHRASE: Record<KeyScheme, string> = { mouse: 'the mouse', wasd: 'WASD', arrows: 'the arrow keys', ijkl: 'IJKL', numpad: 'the numpad' }
const KEY_CAPS: Record<KeyboardScheme, DirectionKeyLabels | undefined> = {
  wasd: { up: 'W', left: 'A', down: 'S', right: 'D' },
  arrows: undefined,
  ijkl: { up: 'I', left: 'J', down: 'K', right: 'L' },
  numpad: { up: '8', left: '4', down: '2', right: '6' }
}

// SeatDevicesHint's device for a seat's scheme: every key scheme is the keyboard.
function seatDevice(scheme: KeyScheme): SeatDevice {
  return scheme === 'mouse' ? 'mouse' : 'keyboard'
}

// The fleet's desktop two-player sentence (the same template in every game with this card, Snake's
// included). A mouse seat's drags only steer inside its own half of the board in two-player
// (TouchInputLayer.web.tsx's resolvePlayer), so that's said here and nowhere else. With no mouse
// seat the tail says where the schemes are changed instead.
function twoPlayerBody(keys: PlayerMap<KeyScheme>): string {
  const p1Mouse = keys[1] === 'mouse'
  const p2Mouse = keys[2] === 'mouse'
  if (p1Mouse && p2Mouse) return 'Both players use the mouse. Drag in your own half.'
  const tail = p1Mouse || p2Mouse ? ' Drag in your own half.' : ' Change them before a match.'
  return `Player 1 uses ${KEY_PHRASE[keys[1]]}, player 2 uses ${KEY_PHRASE[keys[2]]}.${tail}`
}

// Steering is absolute, not relative: a swipe, drag or key turns you that way on the board. `noun`
// is what the game calls the thing you steer (every game's 'rider'; Trap's said 'cycle' until LightCycles was renamed Trap). A touch screen steers by swiping, a
// desktop by seat 1's scheme (the mouse or a key cluster).
export function steeringStep(touch: boolean, p1: KeyScheme, noun: string): GuideStep {
  return {
    title: `Steer Your ${noun[0].toUpperCase()}${noun.slice(1)}`,
    body: touch ? `Swipe up, down, left or right. Your ${noun} turns the way you swipe.` : p1 === 'mouse' ? `Drag the mouse up, down, left or right. Your ${noun} turns the way you drag.` : `Press a direction key and your ${noun} turns that way.`,
    art: touch ? <SwipeHint direction='up' /> : p1 === 'mouse' ? <SwipeHint pointer='mouse' direction='up' /> : <DirectionKeysHint labels={KEY_CAPS[p1]} />
  }
}

// Two players on one phone sit face to face, each steering in their own half; on a computer each
// uses their own scheme (any of them the mouse), named here so a replay after a loadout change is
// still right.
export function twoPlayerStep(touch: boolean, keys: PlayerMap<KeyScheme>): GuideStep {
  if (touch) return { title: 'Two Players, One Phone', body: 'Sit across from each other and swipe in your own half.', art: <SeatDiagram /> }
  const usesMouse = keys[1] === 'mouse' || keys[2] === 'mouse'
  return {
    // "One Keyboard" is only true when neither seat is on the mouse.
    title: usesMouse ? 'Two Players, One Computer' : 'Two Players, One Keyboard',
    body: twoPlayerBody(keys),
    art: <SeatDevicesHint devices={[seatDevice(keys[1]), seatDevice(keys[2])]} />
  }
}

const COUNT_WORDS = { 1: 'a', 2: 'Two', 3: 'Three', 4: 'Four' } as const
const countWord = (count: number) => COUNT_WORDS[count as keyof typeof COUNT_WORDS]
const cpusPhrase = (count: number) => `${countWord(count)} CPU${count === 1 ? '' : 's'}`

// "WASD, the arrow keys, IJKL and the numpad", in seat order.
function keyList(keys: PlayerMap<KeyScheme>, seats: readonly Player[]): string {
  const phrases = seats.map((seat) => KEY_PHRASE[keys[seat]!])
  const list = `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1]}`
  return list[0].toUpperCase() + list.slice(1)
}

// Who's in a party round: every seat, and the ones the CPU has.
export interface PartySeats {
  seats: readonly Player[]
  cpuSeats: readonly Player[]
}

// A game's party from the round the cards describe (the shell's GameGuideContext), or undefined for any other.
export function partyOf({ partySeats, cpuSeats = [] }: GameGuideContext): PartySeats | undefined {
  return partySeats && { seats: partySeats, cpuSeats }
}

// How people sit round a tablet (or, two of them, a phone), each with an area of their own however many they
// are (zoneFor): CPUs need none.
const SITTING: Record<number, string> = {
  2: 'Sit across from each other and swipe in your own area.',
  3: 'Sit two on one side and one on the other. Swipe in your own area.',
  4: 'Sit two to a side and swipe in your own area.'
}

// A party's three or four riders, in place of twoPlayerStep: who they are, and how its people share the
// screen; at a computer, whose keys are whose. One person among CPUs has all of it, as against the CPU.
export function partyStep(touch: boolean, { seats, cpuSeats }: PartySeats, keys: PlayerMap<KeyScheme>): GuideStep {
  const people = seats.filter((seat) => !cpuSeats.includes(seat))
  if (people.length === 1) {
    const { art } = steeringStep(touch, keys[1], 'rider')
    return { title: `You Against ${cpusPhrase(cpuSeats.length)}`, body: touch ? 'Swipe anywhere on the board.' : `Steer with ${KEY_PHRASE[keys[1]]}.`, art }
  }
  const players = `${countWord(people.length)} Players`
  const title = cpuSeats.length > 0 ? `${players} and ${cpusPhrase(cpuSeats.length)}` : `${players}, One ${touch ? 'Tablet' : 'Computer'}`
  const body = touch ? SITTING[people.length] : `${keyList(keys, people)}, in player order.`
  if (people.length === 2) return { title, body, art: twoPlayerStep(touch, keys).art }
  return { title, body, art: <SeatDiagram playerCount={people.length === 3 ? 3 : 4} seatColors={PARTY_SEAT_COLORS} rotateFarPlayers={touch} /> }
}
