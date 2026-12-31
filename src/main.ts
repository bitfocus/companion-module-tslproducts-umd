import { InstanceBase, InstanceStatus, UDPHelper } from '@companion-module/base'
import { ConfigFields, type ModuleConfig } from './config.js'
import { UpdateActions, type ActionSchema } from './actions.js'
import { UpdateVariableDefinitions, UpdateVariableValues, type VariablesSchema } from './variables.js'
import { UpgradeScripts } from './upgrades.js'
import type { Tallies } from './tsl.js'
import { TcpSender } from './tcp.js'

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

export { ConfigFields, UpgradeScripts }

export default class ModuleInstance extends InstanceBase<ModuleTypes> {
	config!: ModuleConfig // Set in init()

	/** The last 3.1 state sent, by address. Kept across config changes */
	readonly tallies = new Map<number, TallyState>()

	#udp: UDPHelper | undefined
	/** Made by the first TCP send, so a connection that only uses UDP never opens one */
	#tcp: TcpSender | undefined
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

	/**
	 * Sends a packet over the instance's TCP connection, opening it if need be. While it opens, only the newest packet
	 * for each display is kept.
	 */
	sendTcp(display: string, packet: Buffer): void {
		const target = this.#target()
		if (!target) {
			this.log('warn', 'Not sent: no target IP and port')
			return
		}
		const tcp = (this.#tcp ??= new TcpSender(target.host, target.port, (message) => this.log('warn', message)))
		let first = true
		this.#sendAndRepeat(() => {
			this.log(
				'debug',
				`${first ? 'sending' : 'resending'} ${packet.toString('hex')} to ${target.host}:${target.port} over TCP`,
			)
			first = false
			tcp.send(display, packet)
		})
	}

	#closeTcp(): void {
		this.#tcp?.destroy()
		this.#tcp = undefined
	}

	/** Records the 3.1 state last sent to an address, and shows it in the variables */
	setTallyState(address: number, state: TallyState): void {
		const isNew = !this.tallies.has(address)
		this.tallies.set(address, state)
		if (isNew) UpdateVariableDefinitions(this)
		UpdateVariableValues(this)
	}
}
