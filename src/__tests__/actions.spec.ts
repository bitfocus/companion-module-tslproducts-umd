import { describe, expect, it } from 'vitest'
import { ActionId } from '../actions.js'
import { v5Packet } from '../tsl.js'
import { fakeInstance } from './fixtures.js'

/** The control byte of a 3.1 packet, from its hex */
const control = (hex: string) => parseInt(hex.slice(2, 4), 16)

describe('3.1 actions', () => {
	it('"Set text and single tally" records only the tally it sent, so a later "last values" action does not relight others', async () => {
		const { self, run, packets } = fakeInstance()

		await run(ActionId.TallyV3, { address: 0, tallyNumber: '1', message: 'CAM 1' })
		await run(ActionId.TallyV3, { address: 0, tallyNumber: '2', message: 'CAM 1' })
		expect(self.tallies.get(0)).toEqual({ tallies: [false, true, false, false], message: 'CAM 1' })

		await run(ActionId.TallyV3LastValuesMessage, { address: 0, message: 'CAM 2' })
		// Tally 2 alone, as the device was last told. Before the fix tally 1 came back on: 0x33
		expect(control(packets()[2])).toBe(0x32)
	})

	it('"Set text and single tally" with off records every tally off', async () => {
		const { self, run } = fakeInstance()
		await run(ActionId.TallyV3Multi, {
			address: 3,
			tally1: true,
			tally2: true,
			tally3: true,
			tally4: true,
			message: 'X',
		})
		await run(ActionId.TallyV3, { address: 3, tallyNumber: 'off', message: 'X' })
		expect(self.tallies.get(3)?.tallies).toEqual([false, false, false, false])
	})

	it('"Set single tally" keeps the other tallies and the message last sent to that address', async () => {
		const { run, packets } = fakeInstance()
		await run(ActionId.TallyV3Multi, {
			address: 7,
			tally1: true,
			tally2: false,
			tally3: true,
			tally4: false,
			message: 'PGM',
		})
		await run(ActionId.TallyV3LastValues, { address: 7, tallyNumber: '4', onOff: true })
		await run(ActionId.TallyV3LastValues, { address: 7, tallyNumber: '1', onOff: false })

		expect(packets().map(control)).toEqual([0x35, 0x3d, 0x3c])
		expect(Buffer.from(packets()[2], 'hex').subarray(2, 5).toString()).toBe('PGM')
	})

	it('keeps the message as sent, so a "last values" resend sends the same text', async () => {
		const { self, run, packets } = fakeInstance()
		await run(ActionId.TallyV3, { address: 2, tallyNumber: '1', message: 'Ünï ✓ 0123456789abcdef' })
		expect(self.tallies.get(2)?.message).toBe('?n? ? 0123456789')

		await run(ActionId.TallyV3LastValues, { address: 2, tallyNumber: '2', onOff: true })
		expect(packets()[1].slice(4)).toBe(packets()[0].slice(4))
	})

	it('starts from all off with no message for an address nothing has been sent to', async () => {
		const { run, packets } = fakeInstance()
		await run(ActionId.TallyV3LastValues, { address: 9, tallyNumber: '3', onOff: true })
		expect(packets()).toEqual(['89' + '34' + '00'.repeat(16)])
	})

	it('treats a checkbox a pre-2.x button never set as off', async () => {
		const { run, packets } = fakeInstance()
		await run(ActionId.TallyV3Multi, { address: 0, tally2: true, message: '' } as never)
		expect(control(packets()[0])).toBe(0x32)
	})

	it.each([127, -1, 1.5, NaN])('sends nothing for address %s', async (address) => {
		const { self, run } = fakeInstance()
		await run(ActionId.TallyV3, { address, tallyNumber: '1', message: 'CAM 1' })
		await run(ActionId.TallyV4, {
			address,
			tally1: 'red',
			tally2: 'red',
			tally3: 'red',
			tally4: 'red',
			textColor: 'red',
			message: 'CAM 1',
		})
		expect(self.sendPacket).not.toHaveBeenCalled()
		expect(self.tallies.size).toBe(0)
		expect(self.log).toHaveBeenCalledWith('error', expect.stringContaining('Address must be'))
	})
})

describe('4.0 action', () => {
	it('sends the 22 byte packet and leaves the 3.1 store alone', async () => {
		const { self, run, packets } = fakeInstance()
		await run(ActionId.TallyV4, {
			address: 2,
			tally1: 'red',
			tally2: 'green',
			tally3: 'amber',
			tally4: 'off',
			textColor: 'amber',
			message: 'CAM 1',
		})
		expect(packets()).toHaveLength(1)
		expect(packets()[0]).toHaveLength(44)
		expect(self.tallies.size).toBe(0)
	})
})

describe('5.0 actions', () => {
	const options = {
		address: 4,
		screen: 1,
		text_tally: 'red',
		rh_tally: 'green',
		lh_tally: 'off',
		brightness: 1,
		message: 'CAM 4',
		sequence: 'on',
	} as const

	const display = {
		screen: 1,
		index: 4,
		textTally: 'red',
		rightTally: 'green',
		leftTally: 'off',
		brightness: 1,
		message: 'CAM 4',
	} as const

	it('V5 UDP sends over the instance socket', async () => {
		const { self, run } = fakeInstance()
		await run(ActionId.TallyV5UDP, options)
		expect(self.sendPacket).toHaveBeenCalledWith(v5Packet(display, true))
		expect(self.sendTcp).not.toHaveBeenCalled()
	})

	it('V5 TCP sends over TCP', async () => {
		const { self, run } = fakeInstance()
		await run(ActionId.TallyV5TCP, options)
		expect(self.sendTcp).toHaveBeenCalledWith(`${display.screen}:${display.index}`, v5Packet(display, true))
		expect(self.sendPacket).not.toHaveBeenCalled()
	})

	it('wraps in DLE/STX by default over TCP only', async () => {
		const { self, run } = fakeInstance()
		await run(ActionId.TallyV5UDP, { ...options, sequence: 'default' })
		await run(ActionId.TallyV5TCP, { ...options, sequence: 'default' })
		expect(self.sendPacket).toHaveBeenCalledWith(v5Packet(display, false))
		expect(self.sendTcp).toHaveBeenCalledWith(`${display.screen}:${display.index}`, v5Packet(display, true))
	})

	it.each([{ address: 65536 }, { screen: -1 }, { brightness: 4 }, { address: 2.5 }])(
		'sends nothing for %o',
		async (change) => {
			const { self, run } = fakeInstance()
			await run(ActionId.TallyV5UDP, { ...options, ...change })
			expect(self.sendPacket).not.toHaveBeenCalled()
			expect(self.log).toHaveBeenCalledWith('error', expect.stringContaining('must be a whole number'))
		},
	)
})

describe('stop repeat', () => {
	it('logs only when something was repeating', async () => {
		const { self, run } = fakeInstance()
		await run(ActionId.StopRepeat, {})
		expect(self.log).not.toHaveBeenCalled()

		self.stopRepeat.mockReturnValueOnce(true)
		await run(ActionId.StopRepeat, {})
		expect(self.log).toHaveBeenCalledWith('info', expect.stringContaining('Stopping'))
	})
})
