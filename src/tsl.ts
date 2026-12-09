import { unhandledOption } from './util.js'

/**
 * Packet building for TSL UMD 3.1, 4.0 and 5.0.
 * Nothing here sends anything, or knows about the module instance.
 */

/** 3.1 and 4.0 put 0x80 + address in the header byte, so 0x80 to 0xFE: addresses 0 to 126 */
export const MAX_V3_ADDRESS = 126
/** 5.0 carries screen and index as unsigned 16 bit fields */
export const MAX_V5_FIELD = 0xffff
export const MAX_V5_BRIGHTNESS = 3

/** The 3.1 display data field: 16 characters after the header and control bytes */
const V3_PACKET_LENGTH = 18
const V3_HEADER = 0x80
/** The 3.1 control byte: bits 4 and 5 set for full brightness, with the four tallies in bits 0 to 3 to add */
const V3_CONTROL = 0x30

/** Tallies 1 to 4 of a 3.1 display, in order */
export type Tallies = readonly [boolean, boolean, boolean, boolean]
export const ALL_OFF: Tallies = [false, false, false, false]

/** The 3.1 tally an action sets, or none */
export const TallyNumber = ['1', '2', '3', '4', 'off'] as const
export type TallyNumber = (typeof TallyNumber)[number]

/** The colours a 4.0 or 5.0 tally can show */
export const TallyColour = ['red', 'green', 'amber', 'off'] as const
export type TallyColour = (typeof TallyColour)[number]

/** Whether a 5.0 packet is wrapped in DLE/STX, or the transport's default */
export const Sequence = ['on', 'off', 'default'] as const
export type Sequence = (typeof Sequence)[number]

/** The index of the tally a {@link TallyNumber} sets, or undefined for 'off' */
export function tallyIndex(tally: TallyNumber): 0 | 1 | 2 | 3 | undefined {
	switch (tally) {
		case '1':
			return 0
		case '2':
			return 1
		case '3':
			return 2
		case '4':
			return 3
		case 'off':
			return undefined
		default:
			return unhandledOption(tally, undefined)
	}
}

/** Only the one tally lit, or none for 'off' */
export function singleTally(tally: TallyNumber): Tallies {
	const index = tallyIndex(tally)
	return [index === 0, index === 1, index === 2, index === 3]
}

/** Copies tallies with the one {@link TallyNumber} names set to state. 'off' changes nothing */
export function withTally(tallies: Tallies, tally: TallyNumber, state: boolean): Tallies {
	const index = tallyIndex(tally)
	if (index === undefined) return tallies
	const next: [boolean, boolean, boolean, boolean] = [...tallies]
	next[index] = state
	return next
}

/** The 2 bit colour code TSL 4.0 and 5.0 use */
export function colourToBits(colour: TallyColour): number {
	switch (colour) {
		case 'off':
			return 0
		case 'red':
			return 1
		case 'green':
			return 2
		case 'amber':
			return 3
		default:
			return unhandledOption(colour, 0)
	}
}

/** 3.1 and 4.0 allow only the displayable ASCII characters, 0x20 to 0x7E */
const FIRST_DISPLAYABLE = 0x20
const LAST_DISPLAYABLE = 0x7e
const REPLACEMENT = 0x3f // ?
const V3_TEXT_LENGTH = 16

/**
 * The message as 3.1 and 4.0 send it: at most 16 displayable ASCII characters, with ? for any other. A byte of 0x80
 * or more would read as a header, and UTF-8 makes one of every character past ASCII.
 */
export function v3Message(message: string): string {
	let text = ''
	let count = 0
	// for...of walks code points, so a character outside the BMP is one ?, not two
	for (const char of message) {
		if (count === V3_TEXT_LENGTH) break
		const code = char.codePointAt(0) ?? REPLACEMENT
		text += String.fromCharCode(code >= FIRST_DISPLAYABLE && code <= LAST_DISPLAYABLE ? code : REPLACEMENT)
		count++
	}
	return text
}

/**
 * The 18 bytes 3.1 and 4.0 share: header, control, and the message. The text is padded with zeros rather than the
 * spaces the spec asks for, which lines it up better on a Decimator and similar.
 */
function displayData(address: number, control: number, message: string): Buffer {
	const buf = Buffer.alloc(V3_PACKET_LENGTH, 0)
	buf[0] = V3_HEADER + address
	buf[1] = control
	buf.write(v3Message(message), 2, 'latin1')
	return buf
}

/** A TSL 3.1 packet setting tallies 1 to 4 and the message on one address */
export function v31Packet(address: number, tallies: Tallies, message: string): Buffer {
	let control = V3_CONTROL
	tallies.forEach((on, index) => {
		if (on) control |= 1 << index
	})
	return displayData(address, control, message)
}

export type V4Colours = {
	tally1: TallyColour
	tally2: TallyColour
	tally3: TallyColour
	tally4: TallyColour
	text: TallyColour
}

/**
 * A TSL 4.0 packet: the 3.1 display data, then checksum, VBC (minor version 0, 2 bytes of
 * XDATA), and the two XDATA bytes. The first XDATA byte is display L, the second display R. Each holds the LH tally
 * in bits 4 and 5, the text colour in 2 and 3, and the RH tally in 0 and 1. So tally 1 is display L's RH lamp and
 * tally 2 its LH lamp; tallies 3 and 4 are the same for display R.
 *
 * 4.0 keeps the 3.1 control byte, which drives brightness and the display's four parallel tally outputs. This sends
 * full brightness with those outputs off. 1.x sent 0 there, which a display that honours it reads as brightness 0.
 */
export function v4Packet(address: number, colours: V4Colours, message: string): Buffer {
	const data = displayData(address, V3_CONTROL, message)
	const text = colourToBits(colours.text) << 2
	const xdata1 = (colourToBits(colours.tally2) << 4) | text | colourToBits(colours.tally1)
	const xdata2 = (colourToBits(colours.tally4) << 4) | text | colourToBits(colours.tally3)
	// The 2's complement of the sum of the display data, modulo 128
	const checksum = -data.reduce((sum, byte) => sum + byte, 0) & 0x7f
	return Buffer.concat([data, Buffer.from([checksum, 2, xdata1, xdata2])])
}

export type V5Display = {
	screen: number
	index: number
	textTally: TallyColour
	rightTally: TallyColour
	leftTally: TallyColour
	brightness: number
	message: string
}

/*
 * The 5.0 packet building below is ported from tsl-umd-v5 1.0.6 (https://github.com/NoahCallaway/tsl-umd-v5),
 * copyright Noah Callaway, under the ISC licence:
 *
 * Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby
 * granted, provided that the above copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
 * INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN
 * AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
 * PERFORMANCE OF THIS SOFTWARE.
 */

/** The DLE/STX pair that opens a wrapped 5.0 packet. A DLE in the packet is sent twice */
const DLE = 0xfe
const STX = 0x02
/** PBC, VER, FLAGS, SCREEN, INDEX, CONTROL and LENGTH, before the text */
const V5_HEADER_LENGTH = 12
/** The most a 5.0 packet may hold, before any DLE/STX wrapping */
const V5_MAX_PACKET = 2048
const V5_MAX_TEXT = V5_MAX_PACKET - V5_HEADER_LENGTH
/** FLAGS bit 0: the text is UTF-16LE, not ASCII */
const V5_FLAG_UTF16 = 0x01

/** The text as ASCII where it is all ASCII, and as UTF-16LE otherwise, cut to fit in one packet */
function v5Text(message: string): { text: Buffer; flags: number } {
	// Every character past ASCII takes more than one byte in UTF-8, a lone surrogate included
	if (Buffer.byteLength(message, 'utf8') === message.length) {
		return { text: Buffer.from(message.slice(0, V5_MAX_TEXT), 'latin1'), flags: 0 }
	}
	let fitted = ''
	let bytes = 0
	// for...of walks code points, so a surrogate pair is kept or dropped whole
	for (const char of message) {
		bytes += char.length * 2
		if (bytes > V5_MAX_TEXT) break
		fitted += char
	}
	return { text: Buffer.from(fitted, 'utf16le'), flags: V5_FLAG_UTF16 }
}

/**
 * A TSL 5.0 packet with one display message: little-endian 16 bit fields, version 0. CONTROL holds the RH
 * tally in bits 0 and 1, the text tally in 2 and 3, the LH tally in 4 and 5, and brightness (0 to 3) in 6 and 7.
 * PBC counts the bytes after itself. Text that isn't all ASCII goes as UTF-16LE, with FLAGS bit 0 set, and text is
 * cut so the packet stays within 2048 bytes. tsl-umd-v5 1.0.6 differed in all three: it sent brightness 0 as 3,
 * sent any text as UTF-8 with FLAGS 0, and had no limit.
 */
export function v5Packet(display: V5Display, wrap: boolean): Buffer {
	const header = Buffer.alloc(V5_HEADER_LENGTH)
	const { text, flags } = v5Text(display.message)
	const control =
		colourToBits(display.rightTally) |
		(colourToBits(display.textTally) << 2) |
		(colourToBits(display.leftTally) << 4) |
		(display.brightness << 6)
	header[3] = flags
	header.writeUInt16LE(display.screen, 4)
	header.writeUInt16LE(display.index, 6)
	header.writeUInt16LE(control, 8)
	header.writeUInt16LE(text.length, 10)
	const packet = Buffer.concat([header, text])
	packet.writeUInt16LE(packet.length - 2, 0)
	return wrap ? dleStx(packet) : packet
}

/** Prefixes DLE/STX, and sends each DLE in the packet twice so it cannot be read as the start of another */
function dleStx(packet: Buffer): Buffer {
	const out = [DLE, STX]
	for (const byte of packet) {
		out.push(byte)
		if (byte === DLE) out.push(DLE)
	}
	return Buffer.from(out)
}

export type V5Transport = 'udp' | 'tcp'

/** How long a 5.0 TCP send may take to connect and write before it is dropped */
export const TCP_TIMEOUT_MS = 5000

/** Whether to wrap a 5.0 packet in DLE/STX. By default TCP is wrapped and UDP is not, as the spec has it */
export function v5Wrap(sequence: Sequence, transport: V5Transport): boolean {
	switch (sequence) {
		case 'on':
			return true
		case 'off':
			return false
		case 'default':
			return transport === 'tcp'
		default:
			return unhandledOption(sequence, transport === 'tcp')
	}
}

/** Whether value is a whole number from 0 to max */
export function inRange(value: number, max: number): boolean {
	return Number.isInteger(value) && value >= 0 && value <= max
}
