import net from 'node:net'

/** How long a connection may take to open before the packets waiting on it are dropped */
export const TCP_CONNECT_TIMEOUT_MS = 5000

/** How long a connection is kept open after its last packet, in case there is another to send */
export const TCP_HOLD_MS = 10000

/**
 * Sends packets to one host and port over a single TCP connection. It is opened by the first packet, reused by those
 * that follow, and closed once nothing has been sent for TCP_HOLD_MS. There is never more than one open.
 */
export class TcpSender {
	readonly #host: string
	readonly #port: number
	readonly #warn: (message: string) => void
	#socket: net.Socket | undefined
	#connected = false
	/** Packets waiting for the connection to open, oldest first. Only the newest is kept for each key */
	readonly #pending = new Map<string, Buffer>()
	/** Runs out the connect timeout, then the hold */
	#timer: NodeJS.Timeout | undefined

	constructor(host: string, port: number, warn: (message: string) => void) {
		this.#host = host
		this.#port = port
		this.#warn = warn
	}

	/** Sends a packet. While the connection is opening, it replaces any waiting packet with the same key */
	send(key: string, packet: Buffer): void {
		if (this.#socket && this.#connected) {
			this.#socket.write(packet)
			this.#hold(this.#socket)
			return
		}
		// Deleted first so that it moves to the back, and packets still go out in the order they were sent
		this.#pending.delete(key)
		this.#pending.set(key, packet)
		// A socket that is closing opens the next one itself, once it has closed
		if (!this.#socket) this.#connect()
	}

	/** Closes the connection and drops anything waiting for it */
	destroy(): void {
		clearTimeout(this.#timer)
		this.#pending.clear()
		this.#connected = false
		const socket = this.#socket
		this.#socket = undefined
		socket?.destroy()
	}

	#connect(): void {
		const target = `${this.#host}:${this.#port}`
		const socket = net.connect({ host: this.#host, port: this.#port, noDelay: true })
		this.#socket = socket
		this.#timer = setTimeout(() => {
			this.#warn(`TCP connection to ${target} timed out`)
			this.#pending.clear()
			socket.destroy()
		}, TCP_CONNECT_TIMEOUT_MS)

		socket.on('connect', () => {
			if (this.#socket !== socket) return
			this.#connected = true
			for (const packet of this.#pending.values()) socket.write(packet)
			this.#pending.clear()
			this.#hold(socket)
		})
		// The far end closed it, so the next packet needs a new connection
		socket.on('end', () => this.#close(socket))
		socket.on('error', (err) => {
			if (this.#socket !== socket) return
			this.#warn(`TCP send to ${target} failed: ${err.message}`)
			this.#connected = false
			this.#pending.clear()
		})
		socket.on('close', () => {
			if (this.#socket !== socket) return
			clearTimeout(this.#timer)
			this.#connected = false
			this.#socket = undefined
			// Sent while this one was closing
			if (this.#pending.size > 0) this.#connect()
		})
		// Replies aren't used, but 'end' only comes once everything before it has been read
		socket.resume()
	}

	/** Starts the hold again */
	#hold(socket: net.Socket): void {
		clearTimeout(this.#timer)
		this.#timer = setTimeout(() => this.#close(socket), TCP_HOLD_MS)
	}

	#close(socket: net.Socket): void {
		if (this.#socket === socket) this.#connected = false
		socket.destroy()
	}
}
