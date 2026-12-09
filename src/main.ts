import { InstanceBase, InstanceStatus, UDPHelper, type SomeCompanionConfigField } from '@companion-module/base'
import net from 'node:net'
import { GetConfigFields, type ModuleConfig } from './config.js'
import { UpdateActions, type ActionSchema } from './actions.js'
import { UpdateVariableDefinitions, UpdateVariableValues, type VariablesSchema } from './variables.js'
import { UpgradeScripts } from './upgrades.js'
import { TCP_TIMEOUT_MS, type Tallies } from './tsl.js'

export type ModuleTypes = {
	config: ModuleConfig
	secrets: undefined
	actions: ActionSchema
	feedbacks: Record<string, never>
	variables: VariablesSchema
}

/** The last 3.1 state sent to an address */
export type TallyState = {
	tallies: Tallies
	message: string
}

export { UpgradeScripts }

export default class ModuleInstance extends InstanceBase<ModuleTypes> {
	config!: ModuleConfig // Set in init()

	/** The last 3.1 state sent, by address. Kept across config changes */
	readonly tallies = new Map<number, TallyState>()

	#udp: UDPHelper | undefined
	/** TCP connections still open, so teardown can close them */
	readonly #tcpSockets = new Set<net.Socket>()
	#repeatTimer: NodeJS.Timeout | undefined

	constructor(internal: unknown) {
		super(internal)
	}

	async init(config: ModuleConfig): Promise<void> {
		await this.configUpdated(config)
	}

	async destroy(): Promise<void> {
		this.stopRepeat()
		this.#closeUdp()
		this.#closeTcp()
	}

	async configUpdated(config: ModuleConfig): Promise<void> {
		this.config = config

		// Drop the old repeat and socket before anything uses the new config
		this.stopRepeat()
		this.#closeUdp()
		this.#closeTcp()

		UpdateActions(this)
		UpdateVariableDefinitions(this)
		UpdateVariableValues(this)
		this.#openUdp()
	}

	getConfigFields(): SomeCompanionConfigField[] {
		return GetConfigFields()
	}

	/** The configured host and port, or undefined if either is unusable */
	#target(): { host: string; port: number } | undefined {
		const { host, port } = this.config
		if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return undefined
		return { host, port }
	}

	#openUdp(): void {
		const target = this.#target()
		if (!target) {
			this.updateStatus(InstanceStatus.BadConfig, 'Set a target IP and port')
			return
		}
		try {
			this.#udp = new UDPHelper(target.host, target.port)
		} catch (err) {
			this.log('error', `UDP error: ${String(err)}`)
			this.updateStatus(InstanceStatus.UnknownError, String(err))
			return
		}
		this.#udp.on('error', (err) => {
			this.log('error', `UDP error: ${err.message}`)
			this.updateStatus(InstanceStatus.UnknownError, err.message)
		})
		this.updateStatus(InstanceStatus.Ok)
	}

	#closeUdp(): void {
		this.#udp?.destroy()
		this.#udp = undefined
	}

	/** Stops resending the last packet. Returns whether anything was being resent */
	stopRepeat(): boolean {
		if (this.#repeatTimer === undefined) return false
		clearInterval(this.#repeatTimer)
		this.#repeatTimer = undefined
		return true
	}

	/** Sends now, then, if the config asks for it, again every repeat interval until something else is sent */
	#sendAndRepeat(send: () => void): void {
		send()
		this.stopRepeat()
		const { enableRepeatInterval, repeatInterval } = this.config
		if (enableRepeatInterval && repeatInterval > 0) {
			this.#repeatTimer = setInterval(send, repeatInterval)
		}
	}

	/** Sends a packet over the instance's UDP socket */
	sendPacket(packet: Buffer): void {
		const udp = this.#udp
		if (!udp) {
			this.log('warn', 'Not sent: no target IP and port')
			return
		}
		const target = `${this.config.host}:${this.config.port}`
		let first = true
		this.#sendAndRepeat(() => {
			this.log('debug', `${first ? 'sending' : 'resending'} ${packet.toString('hex')} to ${target}`)
			first = false
			try {
				udp.send(packet)
			} catch (err) {
				this.log('error', `Send failed: ${String(err)}`)
			}
		})
	}

	/** Sends a packet over a TCP connection of its own, closed once the packet is written */
	sendTcp(packet: Buffer): void {
		const target = this.#target()
		if (!target) {
			this.log('warn', 'Not sent: no target IP and port')
			return
		}
		let first = true
		this.#sendAndRepeat(() => {
			this.log(
				'debug',
				`${first ? 'sending' : 'resending'} ${packet.toString('hex')} to ${target.host}:${target.port} over TCP`,
			)
			first = false
			this.#connectAndSend(target.host, target.port, packet)
		})
	}

	#connectAndSend(host: string, port: number, packet: Buffer): void {
		const socket = net.connect({ host, port })
		this.#tcpSockets.add(socket)
		// A host that doesn't answer would otherwise hold the socket for the OS connect timeout, a minute or more,
		// and the repeat interval opens another every time it fires
		socket.setTimeout(TCP_TIMEOUT_MS, () => {
			this.log('warn', `TCP send to ${host}:${port} timed out`)
			socket.destroy()
		})
		socket.on('connect', () => socket.end(packet, () => socket.destroy()))
		socket.on('error', (err) => this.log('warn', `TCP send to ${host}:${port} failed: ${err.message}`))
		socket.on('close', () => this.#tcpSockets.delete(socket))
	}

	#closeTcp(): void {
		for (const socket of this.#tcpSockets) socket.destroy()
		this.#tcpSockets.clear()
	}

	/** Records the 3.1 state last sent to an address, and shows it in the variables */
	setTallyState(address: number, state: TallyState): void {
		const isNew = !this.tallies.has(address)
		this.tallies.set(address, state)
		if (isNew) UpdateVariableDefinitions(this)
		UpdateVariableValues(this)
	}
}
