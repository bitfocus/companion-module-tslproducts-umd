import { describe, expect, it } from 'vitest'
import {
	ALL_OFF,
	colourToBits,
	singleTally,
	v31Packet,
	v4Packet,
	v5Packet,
	v5Wrap,
	withTally,
	type Sequence,
	type TallyColour,
	type TallyNumber,
} from '../tsl.js'

describe('TSL 3.1', () => {
	it('puts 0x80 + address, the tally bits over 0x30, and the message zero padded to 18 bytes', () => {
		const packet = v31Packet(5, [true, false, true, false], 'CAM 1')
		expect(packet.toString('hex')).toBe('85' + '35' + Buffer.from('CAM 1').toString('hex') + '00'.repeat(11))
	})

	it('reaches 0xFE at address 126', () => {
		expect(v31Packet(126, ALL_OFF, '')[0]).toBe(0xfe)
	})

	it('cuts the message at 16 bytes', () => {
		const packet = v31Packet(0, ALL_OFF, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')
		expect(packet).toHaveLength(18)
		expect(packet.subarray(2).toString()).toBe('ABCDEFGHIJKLMNOP')
	})

	it('sends each character outside 0x20 to 0x7E as ?, so no data byte can look like a header', () => {
		const packet = v31Packet(0, ALL_OFF, 'Ünï ✓\tA')
		expect(packet.subarray(2, 9).toString('latin1')).toBe('?n? ??A')
		for (const byte of packet.subarray(2)) expect(byte === 0 || (byte >= 0x20 && byte <= 0x7e)).toBe(true)
	})

	it('counts a character outside the BMP as one, and cuts at 16 characters', () => {
		const packet = v31Packet(0, ALL_OFF, '😀' + 'B'.repeat(20))
		expect(packet).toHaveLength(18)
		expect(packet.subarray(2).toString('latin1')).toBe('?' + 'B'.repeat(15))
	})

	it('lights tallies 1 to 4 as bits 0 to 3', () => {
		expect(v31Packet(0, [true, false, false, false], '')[1]).toBe(0x31)
		expect(v31Packet(0, [false, true, false, false], '')[1]).toBe(0x32)
		expect(v31Packet(0, [false, false, true, false], '')[1]).toBe(0x34)
		expect(v31Packet(0, [false, false, false, true], '')[1]).toBe(0x38)
		expect(v31Packet(0, [true, true, true, true], '')[1]).toBe(0x3f)
	})
})

describe('3.1 tally state', () => {
	it('lights only the one tally, or none for off', () => {
		expect(singleTally('3')).toEqual([false, false, true, false])
		expect(singleTally('off')).toEqual(ALL_OFF)
	})

	it('changes one tally and keeps the rest', () => {
		expect(withTally([true, false, true, false], '2', true)).toEqual([true, true, true, false])
		expect(withTally([true, false, true, false], '1', false)).toEqual([false, false, true, false])
	})

	it('changes nothing for off, or a value this version does not offer', () => {
		const tallies = [true, false, true, false] as const
		expect(withTally(tallies, 'off', true)).toBe(tallies)
		expect(withTally(tallies, '5' as TallyNumber, true)).toBe(tallies)
	})
})

describe('TSL 4.0', () => {
	it('appends checksum, byte count and the two XDATA bytes to the display data', () => {
		const colours = { tally1: 'red', tally2: 'green', tally3: 'amber', tally4: 'off', text: 'green' } as const
		const packet = v4Packet(1, colours, 'CAM 1')

		const data = Buffer.alloc(18, 0)
		data[0] = 0x81
		// The 3.1 control byte: full brightness, the four parallel tallies off
		data[1] = 0x30
		data.write('CAM 1', 2)
		const sum = data.reduce((a, b) => a + b, 0)

		expect(packet).toHaveLength(22)
		expect(packet.subarray(0, 18)).toEqual(data)
		// Display data plus checksum is 0 modulo 128
		expect((sum + packet[18]) % 128).toBe(0)
		expect(packet[19]).toBe(2)
		// Display L: tally 2 green on the LH lamp (bits 4-5), green text (2-3), tally 1 red on the RH lamp (0-1)
		expect(packet[20]).toBe(0b10_10_01)
		// Display R: tally 4 off on the LH lamp, green text, tally 3 amber on the RH lamp
		expect(packet[21]).toBe(0b00_10_11)
	})

	it('has a checksum of 0 when the display data sums to a multiple of 128', () => {
		// 0x80 + address 0, 0x30 control, then 'P' (0x50): 256
		expect(v4Packet(0, { tally1: 'off', tally2: 'off', tally3: 'off', tally4: 'off', text: 'off' }, 'P')[18]).toBe(0)
	})

	it('sends a full brightness control byte, which a 4.0 display still reads', () => {
		expect(v4Packet(0, { tally1: 'red', tally2: 'red', tally3: 'red', tally4: 'red', text: 'red' }, '')[1]).toBe(0x30)
	})

	it('sends each character outside 0x20 to 0x7E as ?, as 3.1 does', () => {
		const colours = { tally1: 'off', tally2: 'off', tally3: 'off', tally4: 'off', text: 'red' } as const
		expect(v4Packet(0, colours, 'Ü1').subarray(2, 4).toString('latin1')).toBe('?1')
	})
})

describe('colours', () => {
	it('maps to TSL 2 bit codes', () => {
		expect(['off', 'red', 'green', 'amber'].map((c) => colourToBits(c as TallyColour))).toEqual([0, 1, 2, 3])
	})

	it('falls back to off for a value this version does not offer', () => {
		expect(colourToBits('blue' as TallyColour)).toBe(0)
	})
})

describe('TSL 5.0', () => {
	const display = {
		screen: 2,
		index: 0x0102,
		textTally: 'green',
		rightTally: 'red',
		leftTally: 'amber',
		brightness: 2,
		message: 'CAM 1',
	} as const

	/** The 12 byte header for display, before any text */
	function header(fields: { pbc: number; screen: number; index: number; control: number; length: number }): Buffer {
		const buf = Buffer.alloc(12)
		buf.writeUInt16LE(fields.pbc, 0)
		// VER and FLAGS stay 0
		buf.writeUInt16LE(fields.screen, 4)
		buf.writeUInt16LE(fields.index, 6)
		buf.writeUInt16LE(fields.control, 8)
		buf.writeUInt16LE(fields.length, 10)
		return buf
	}

	it('makes the packet the spec describes', () => {
		// right tally in bits 0-1, text 2-3, left 4-5, brightness 6-7
		const control = 1 | (2 << 2) | (3 << 4) | (2 << 6)
		expect(v5Packet(display, false)).toEqual(
			Buffer.concat([header({ pbc: 10 + 5, screen: 2, index: 0x0102, control, length: 5 }), Buffer.from('CAM 1')]),
		)
	})

	it('sends ASCII text as ASCII, with flags 0', () => {
		const packet = v5Packet({ ...display, message: 'CAM 1' }, false)
		expect(packet[3]).toBe(0)
		expect(packet.subarray(12).toString('latin1')).toBe('CAM 1')
	})

	it('sends any other text as UTF-16LE, with flags bit 0 set and the length in bytes', () => {
		const packet = v5Packet({ ...display, message: 'Ünï😀' }, false)
		expect(packet[3]).toBe(1)
		// Three characters at 2 bytes, and a surrogate pair at 4
		expect(packet.readUInt16LE(10)).toBe(10)
		expect(packet.readUInt16LE(0)).toBe(10 + 10)
		expect(packet.subarray(12).toString('utf16le')).toBe('Ünï😀')
	})

	it('cuts ASCII text so the packet is at most 2048 bytes', () => {
		const packet = v5Packet({ ...display, message: 'x'.repeat(3000) }, false)
		expect(packet).toHaveLength(2048)
		expect(packet.readUInt16LE(0)).toBe(2046)
		expect(packet.readUInt16LE(10)).toBe(2036)
	})

	it('cuts UTF-16 text to fit, without splitting a surrogate pair', () => {
		// 1017 characters at 2 bytes is 2034, and the pair would take it to 2038, past the 2036 that fit
		const packet = v5Packet({ ...display, message: 'Ü'.repeat(1017) + '😀' }, false)
		expect(packet.readUInt16LE(10)).toBe(2034)
		expect(packet.subarray(12).toString('utf16le')).toBe('Ü'.repeat(1017))
	})

	it('applies the cap before DLE/STX, which only stream transports add', () => {
		const long = { ...display, screen: 0xfe, message: 'x'.repeat(3000) }
		const plain = v5Packet(long, false)
		const dles = plain.filter((byte) => byte === 0xfe).length
		expect(plain).toHaveLength(2048)
		// The screen's low byte and PBC's (2046 is 0x07FE) are both DLE
		expect(dles).toBe(2)
		// 2048, plus DLE/STX, plus one more for each DLE
		expect(v5Packet(long, true)).toHaveLength(2048 + 2 + dles)
	})

	it('sends an empty message as length 0 and no text', () => {
		expect(v5Packet({ ...display, message: '' }, false)).toHaveLength(12)
	})

	it.each([0, 1, 2, 3])('sends brightness %i as it is, in bits 6 and 7', (brightness) => {
		// The spec gives brightness the range 0 to 3. tsl-umd-v5 sent 3 for 0
		expect(v5Packet({ ...display, brightness }, false).readUInt16LE(8) >> 6).toBe(brightness)
	})

	it('wraps in DLE/STX, sending each DLE in the packet twice', () => {
		const packet = v5Packet({ ...display, screen: 0xfe, message: '' }, true)
		const plain = v5Packet({ ...display, screen: 0xfe, message: '' }, false)
		expect(packet.subarray(0, 2)).toEqual(Buffer.from([0xfe, 0x02]))
		// The screen's low byte is at offset 4 of the plain packet: after DLE/STX it is doubled
		expect(packet.subarray(2, 6)).toEqual(plain.subarray(0, 4))
		expect(packet.subarray(6, 8)).toEqual(Buffer.from([0xfe, 0xfe]))
		expect(packet.subarray(8)).toEqual(plain.subarray(5))
	})

	it('wraps TCP and not UDP by default, and either when told', () => {
		expect(v5Wrap('default', 'tcp')).toBe(true)
		expect(v5Wrap('default', 'udp')).toBe(false)
		expect(v5Wrap('on', 'udp')).toBe(true)
		expect(v5Wrap('off', 'tcp')).toBe(false)
		expect(v5Wrap('maybe' as Sequence, 'tcp')).toBe(true)
	})
})
