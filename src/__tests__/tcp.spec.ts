import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import net from 'node:net'
import { EventEmitter } from 'node:events'
import { TCP_CONNECT_TIMEOUT_MS, TCP_HOLD_MS, TcpSender } from '../tcp.js'

/** A socket that connects, fails or closes only when a test says so */
class FakeSocket extends EventEmitter {
	destroyed = false
	write = vi.fn((_packet: Buffer) => true)
	resume = vi.fn(() => this)
	/** As the real one, closed at once but 'close' comes later: see closed() */
	destroy = vi.fn(() => {
		this.destroyed = true
		return this
	})
	written = () => this.write.mock.calls.map(([packet]) => packet.toString())
	closed = () => this.emit('close')
}

let sockets: FakeSocket[]
let sender: TcpSender
const warn = vi.fn<(message: string) => void>()
const send = (key: string, text: string) => sender.send(key, Buffer.from(text))

beforeEach(() => {
	vi.useFakeTimers()
	sockets = []
	vi.spyOn(net, 'connect').mockImplementation((() => {
		expect(sockets.filter((socket) => !socket.destroyed)).toEqual([])
		const socket = new FakeSocket()
		sockets.push(socket)
		return socket
	}) as unknown as typeof net.connect)
	sender = new TcpSender('192.0.2.1', 40001, warn)
})

afterEach(() => {
	sender.destroy()
	vi.useRealTimers()
	vi.restoreAllMocks()
	warn.mockReset()
})

describe('TcpSender', () => {
	it('sends later packets on the connection the first one opened', () => {
		send('0:1', 'a')
		sockets[0].emit('connect')
		send('0:1', 'b')
		send('0:2', 'c')
		expect(sockets).toHaveLength(1)
		expect(sockets[0].written()).toEqual(['a', 'b', 'c'])
	})

	it('holds the connection from the last packet, then closes it', () => {
		send('0:1', 'a')
		sockets[0].emit('connect')
		vi.advanceTimersByTime(TCP_HOLD_MS - 1)
		send('0:1', 'b')
		vi.advanceTimersByTime(TCP_HOLD_MS - 1)
		expect(sockets[0].destroy).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		expect(sockets[0].destroy).toHaveBeenCalledTimes(1)
		expect(warn).not.toHaveBeenCalled()

		sockets[0].closed()
		send('0:1', 'c')
		sockets[1].emit('connect')
		expect(sockets[1].written()).toEqual(['c'])
	})

	it('while connecting, keeps the newest packet for each key, in the order sent', () => {
		send('0:1', 'red')
		send('0:2', 'two')
		send('0:1', 'green')
		expect(sockets).toHaveLength(1)
		sockets[0].emit('connect')
		expect(sockets[0].written()).toEqual(['two', 'green'])
	})

	it('drops the packets of a connection that times out, and says so', () => {
		send('0:1', 'a')
		vi.advanceTimersByTime(TCP_CONNECT_TIMEOUT_MS)
		expect(sockets[0].destroy).toHaveBeenCalled()
		expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('timed out'))

		sockets[0].closed()
		expect(sockets).toHaveLength(1)
		send('0:2', 'b')
		sockets[1].emit('connect')
		expect(sockets[1].written()).toEqual(['b'])
	})

	it('drops the packets of a connection that fails, and says so', () => {
		send('0:1', 'a')
		sockets[0].emit('error', new Error('connect ECONNREFUSED'))
		sockets[0].closed()
		expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('ECONNREFUSED'))
		expect(sockets).toHaveLength(1)
	})

	it.each([
		['the hold ends', () => vi.advanceTimersByTime(TCP_HOLD_MS)],
		['the far end closes it', () => sockets[0].emit('end')],
	])('when %s, waits for it to close before opening another for a new packet', (_name, close) => {
		send('0:1', 'a')
		sockets[0].emit('connect')
		close()
		send('0:1', 'b')
		expect(sockets).toHaveLength(1)
		expect(sockets[0].written()).toEqual(['a'])

		sockets[0].closed()
		expect(sockets).toHaveLength(2)
		sockets[1].emit('connect')
		expect(sockets[1].written()).toEqual(['b'])
	})

	it('opens nothing more once destroyed', () => {
		send('0:1', 'a')
		sender.destroy()
		expect(sockets[0].destroy).toHaveBeenCalled()
		sockets[0].emit('connect')
		sockets[0].closed()
		vi.runAllTimers()
		expect(sockets).toHaveLength(1)
		expect(sockets[0].write).not.toHaveBeenCalled()
		expect(warn).not.toHaveBeenCalled()
	})
})
