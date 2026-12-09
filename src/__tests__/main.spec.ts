import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from 'vitest'
import dgram from 'node:dgram'
import net from 'node:net'
import { EventEmitter, once } from 'node:events'
import { InstanceStatus, UDPHelper } from '@companion-module/base'
import ModuleInstance from '../main.js'
import { TCP_TIMEOUT_MS } from '../tsl.js'
import { ActionId, type ActionSchema } from '../actions.js'
import type { ModuleConfig } from '../config.js'
import { runAction } from './fixtures.js'

// Enough of InstanceBase to construct the module without a Companion host. UDPHelper stays real.
vi.mock('@companion-module/base', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@companion-module/base')>()
	const { vi } = await import('vitest')
	class InstanceBase {
		constructor(_internal: unknown) {}
		log = vi.fn()
		updateStatus = vi.fn()
		setActionDefinitions = vi.fn()
		setVariableDefinitions = vi.fn()
		setVariableValues = vi.fn()
	}
	return { ...actual, InstanceBase }
})

type MockedKey = 'log' | 'updateStatus' | 'setActionDefinitions' | 'setVariableDefinitions' | 'setVariableValues'
/** The instance, with the faked InstanceBase methods typed as the mocks they are */
type Mocked = Omit<ModuleInstance, MockedKey> & { [K in MockedKey]: Mock<ModuleInstance[K]> }

/** A UDP server on localhost, collecting what it receives */
async function udpServer() {
	const socket = dgram.createSocket('udp4')
	socket.bind(0, '127.0.0.1')
	await once(socket, 'listening')
	return {
		port: socket.address().port,
		next: async (): Promise<Buffer> => ((await once(socket, 'message')) as [Buffer])[0],
		close: () => socket.close(),
	}
}

const CONFIG: ModuleConfig = { host: '127.0.0.1', port: 0, enableRepeatInterval: false, repeatInterval: 1000 }

let instance: Mocked

async function start(config: Partial<ModuleConfig> = {}): Promise<Mocked> {
	instance = new ModuleInstance({}) as unknown as Mocked
	await instance.init({ ...CONFIG, ...config })
	return instance
}

/** Runs an action through the definitions the instance last set */
async function run<K extends ActionId>(id: K, options: ActionSchema[K]['options']): Promise<void> {
	await runAction(instance.setActionDefinitions.mock.calls.at(-1)?.[0], id, options)
}

const V31 = { address: 1, tallyNumber: '1', message: 'CAM 1' } as const
const V5 = {
	address: 4,
	screen: 0,
	text_tally: 'red',
	rh_tally: 'green',
	lh_tally: 'off',
	brightness: 3,
	message: 'CAM 4',
	sequence: 'default',
} as const

afterEach(async () => {
	await instance?.destroy()
	vi.useRealTimers()
	vi.restoreAllMocks()
})

describe('sending', () => {
	it('sends 3.1 packets over UDP to the configured host and port', async () => {
		const server = await udpServer()
		try {
			await start({ port: server.port })
			const received = server.next()
			await run(ActionId.TallyV3, V31)
			expect((await received).toString('hex')).toBe(
				'81' + '31' + Buffer.from('CAM 1').toString('hex') + '00'.repeat(11),
			)
			expect(instance.updateStatus).toHaveBeenLastCalledWith(InstanceStatus.Ok)
		} finally {
			server.close()
		}
	})

	it('sends 5.0 over UDP without DLE/STX by default', async () => {
		const server = await udpServer()
		try {
			await start({ port: server.port })
			const received = server.next()
			await run(ActionId.TallyV5UDP, V5)
			const packet = await received
			expect(packet[0]).not.toBe(0xfe)
			expect(packet.subarray(12).toString()).toBe('CAM 4')
		} finally {
			server.close()
		}
	})

	it('sends 5.0 over TCP with DLE/STX by default', async () => {
		const server = net.createServer()
		server.listen(0, '127.0.0.1')
		await once(server, 'listening')
		const received = new Promise<Buffer>((resolve) => {
			server.on('connection', (socket) => {
				const chunks: Buffer[] = []
				socket.on('data', (chunk: Buffer) => chunks.push(chunk))
				socket.on('close', () => resolve(Buffer.concat(chunks)))
			})
		})
		try {
			await start({ port: (server.address() as net.AddressInfo).port })
			await run(ActionId.TallyV5TCP, V5)
			const packet = await received
			expect(packet.subarray(0, 2)).toEqual(Buffer.from([0xfe, 0x02]))
			expect(packet.subarray(14).toString()).toBe('CAM 4')
		} finally {
			server.close()
		}
	})

	it.each([{ host: '' }, { port: 0 }, { port: 70000 }])(
		'reports bad config and sends nothing for %o',
		async (change) => {
			const send = vi.spyOn(UDPHelper.prototype, 'send')
			await start({ port: 40001, ...change })
			expect(instance.updateStatus).toHaveBeenLastCalledWith(InstanceStatus.BadConfig, expect.any(String))

			await run(ActionId.TallyV3, V31)
			await run(ActionId.TallyV5UDP, V5)
			expect(send).not.toHaveBeenCalled()
			expect(instance.log).toHaveBeenCalledWith('warn', expect.stringContaining('Not sent'))
		},
	)
})

/** A TCP socket that connects, fails or hangs only when a test says so */
class FakeSocket extends EventEmitter {
	onTimeout: (() => void) | undefined
	timeoutMs: number | undefined
	setTimeout = vi.fn((ms: number, callback: () => void) => {
		this.timeoutMs = ms
		this.onTimeout = callback
		return this
	})
	end = vi.fn<(data: Buffer, callback: () => void) => this>(() => this)
	destroy = vi.fn(() => {
		this.emit('close')
		return this
	})
}

describe('TCP connections', () => {
	let sockets: FakeSocket[]

	beforeEach(async () => {
		sockets = []
		vi.spyOn(net, 'connect').mockImplementation((() => {
			const socket = new FakeSocket()
			sockets.push(socket)
			return socket
		}) as unknown as typeof net.connect)
		await start({ port: 40001 })
	})

	it('writes the packet once connected, then closes', async () => {
		await run(ActionId.TallyV5TCP, V5)
		const [socket] = sockets
		expect(socket.end).not.toHaveBeenCalled()

		socket.emit('connect')
		expect(socket.end).toHaveBeenCalledWith(expect.any(Buffer), expect.any(Function))
		expect(socket.destroy).not.toHaveBeenCalled()
		// Closed once the write has flushed
		socket.end.mock.calls[0][1]()
		expect(socket.destroy).toHaveBeenCalled()
	})

	it('drops a send that takes too long, and says so', async () => {
		await run(ActionId.TallyV5TCP, V5)
		const [socket] = sockets
		expect(socket.timeoutMs).toBe(TCP_TIMEOUT_MS)

		socket.onTimeout?.()
		expect(socket.destroy).toHaveBeenCalled()
		expect(instance.log).toHaveBeenCalledWith('warn', expect.stringContaining('timed out'))
	})

	it('logs a failed send as a warning', async () => {
		await run(ActionId.TallyV5TCP, V5)
		sockets[0].emit('error', new Error('connect ECONNREFUSED'))
		expect(instance.log).toHaveBeenCalledWith('warn', expect.stringContaining('ECONNREFUSED'))
	})

	it('closes connections still open on a config change, and on destroy', async () => {
		await run(ActionId.TallyV5TCP, V5)
		await instance.configUpdated({ ...CONFIG, port: 40002 })
		expect(sockets[0].destroy).toHaveBeenCalledTimes(1)

		await run(ActionId.TallyV5TCP, V5)
		await instance.destroy()
		expect(sockets[1].destroy).toHaveBeenCalledTimes(1)
	})

	it('forgets a connection once it closes', async () => {
		await run(ActionId.TallyV5TCP, V5)
		sockets[0].emit('close')
		await instance.destroy()
		expect(sockets[0].destroy).not.toHaveBeenCalled()
	})
})

describe('repeat interval', () => {
	let send: MockInstance<UDPHelper['send']>

	beforeEach(() => {
		// Fake only the interval, so the real socket still works
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
		send = vi.spyOn(UDPHelper.prototype, 'send').mockImplementation(() => {})
	})

	const sentHex = () => send.mock.calls.map(([packet]) => (packet as Buffer).toString('hex').slice(0, 4))

	it('resends the last packet every interval, and only the last', async () => {
		await start({ port: 40001, enableRepeatInterval: true, repeatInterval: 500 })
		await run(ActionId.TallyV3, V31)
		vi.advanceTimersByTime(1000)
		expect(sentHex()).toEqual(['8131', '8131', '8131'])

		await run(ActionId.TallyV3, { ...V31, tallyNumber: '2' })
		vi.advanceTimersByTime(500)
		expect(sentHex().slice(3)).toEqual(['8132', '8132'])
	})

	it('stops when the config turns it off', async () => {
		await start({ port: 40001, enableRepeatInterval: true, repeatInterval: 500 })
		await run(ActionId.TallyV3, V31)
		await instance.configUpdated({ ...CONFIG, port: 40001, enableRepeatInterval: false })
		vi.advanceTimersByTime(5000)
		expect(send).toHaveBeenCalledTimes(1)

		await run(ActionId.TallyV3, V31)
		vi.advanceTimersByTime(5000)
		expect(send).toHaveBeenCalledTimes(2)
	})

	it('stops on the stop action, and on destroy', async () => {
		await start({ port: 40001, enableRepeatInterval: true, repeatInterval: 500 })
		await run(ActionId.TallyV3, V31)
		await run(ActionId.StopRepeat, {})
		vi.advanceTimersByTime(5000)
		expect(send).toHaveBeenCalledTimes(1)

		await run(ActionId.TallyV3, V31)
		await instance.destroy()
		vi.advanceTimersByTime(5000)
		expect(send).toHaveBeenCalledTimes(2)
	})

	it('does not repeat when off', async () => {
		await start({ port: 40001 })
		await run(ActionId.TallyV3, V31)
		vi.advanceTimersByTime(5000)
		expect(send).toHaveBeenCalledTimes(1)
	})
})

describe('variables', () => {
	beforeEach(() => {
		vi.spyOn(UDPHelper.prototype, 'send').mockImplementation(() => {})
	})

	it('defines an address once, and shows the last state sent to it', async () => {
		await start({ port: 40001 })
		expect(instance.setVariableDefinitions).toHaveBeenLastCalledWith({})

		await run(ActionId.TallyV3, { address: 12, tallyNumber: '2', message: 'PGM' })
		await run(ActionId.TallyV3LastValues, { address: 12, tallyNumber: '4', onOff: true })

		expect(instance.setVariableDefinitions).toHaveBeenCalledTimes(2)
		expect(instance.setVariableDefinitions).toHaveBeenLastCalledWith({
			address12_tally1_last: { name: 'Address 12 Tally 1 Last State' },
			address12_tally2_last: { name: 'Address 12 Tally 2 Last State' },
			address12_tally3_last: { name: 'Address 12 Tally 3 Last State' },
			address12_tally4_last: { name: 'Address 12 Tally 4 Last State' },
			address12_message_last: { name: 'Address 12 Last Message' },
		})
		expect(instance.setVariableValues).toHaveBeenLastCalledWith({
			address12_tally1_last: 'Off',
			address12_tally2_last: 'On',
			address12_tally3_last: 'Off',
			address12_tally4_last: 'On',
			address12_message_last: 'PGM',
		})
	})

	it('shows the message as it was sent: displayable ASCII, at most 16 characters', async () => {
		await start({ port: 40001 })
		await run(ActionId.TallyV3, { address: 1, tallyNumber: '1', message: 'Kamera Ünï ✓ and more' })
		expect(instance.setVariableValues).toHaveBeenLastCalledWith(
			expect.objectContaining({ address1_message_last: 'Kamera ?n? ? and' }),
		)
	})

	it('keeps them across a config change', async () => {
		await start({ port: 40001 })
		await run(ActionId.TallyV3, { address: 5, tallyNumber: '1', message: 'A' })
		await instance.configUpdated({ ...CONFIG, port: 40002 })
		expect(Object.keys(instance.setVariableDefinitions.mock.calls.at(-1)?.[0] as object)).toHaveLength(5)
		expect(instance.setVariableValues).toHaveBeenLastCalledWith(expect.objectContaining({ address5_message_last: 'A' }))
	})
})
