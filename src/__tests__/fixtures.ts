import { vi, type Mock } from 'vitest'
import type { CompanionActionDefinitions } from '@companion-module/base'
import { UpdateActions, type ActionId, type ActionSchema } from '../actions.js'
import type ModuleInstance from '../main.js'
import type { TallyState } from '../main.js'

type ActionCallback<K extends ActionId> = (event: { options: ActionSchema[K]['options'] }) => Promise<void> | void

/**
 * Runs an action's callback as Companion would, with the options already resolved. Indexing the definitions with a
 * generic id gives never, so this narrows them to the one shape every definition here has.
 */
export async function runAction<K extends ActionId>(
	definitions: CompanionActionDefinitions<ActionSchema> | undefined,
	id: K,
	options: ActionSchema[K]['options'],
): Promise<void> {
	const byId = definitions as Partial<Record<ActionId, { callback: ActionCallback<K> } | false>> | undefined
	const definition = byId?.[id]
	if (!definition) throw new Error(`No definition for ${id}`)
	await definition.callback({ options })
}

export interface FakeInstance {
	self: {
		tallies: Map<number, TallyState>
		log: Mock<ModuleInstance['log']>
		sendPacket: Mock<ModuleInstance['sendPacket']>
		sendTcp: Mock<ModuleInstance['sendTcp']>
		stopRepeat: Mock<ModuleInstance['stopRepeat']>
		setTallyState: Mock<ModuleInstance['setTallyState']>
		setActionDefinitions: Mock<(definitions: CompanionActionDefinitions<ActionSchema>) => void>
	}
	// Function-typed properties rather than methods, so the tests can destructure them
	run: <K extends ActionId>(id: K, options: ActionSchema[K]['options']) => Promise<void>
	/** The hex of each packet sent so far */
	packets: () => string[]
	definitions: () => CompanionActionDefinitions<ActionSchema>
}

/**
 * A stand-in for the instance, with the transport replaced by spies, so actions can be run without a Companion host
 * or a socket. setTallyState keeps the real store.
 */
export function fakeInstance(): FakeInstance {
	const tallies = new Map<number, TallyState>()
	let definitions: CompanionActionDefinitions<ActionSchema> | undefined
	const self: FakeInstance['self'] = {
		tallies,
		log: vi.fn(),
		sendPacket: vi.fn(),
		sendTcp: vi.fn(),
		stopRepeat: vi.fn(() => false),
		setTallyState: vi.fn((address: number, state: TallyState) => void tallies.set(address, state)),
		setActionDefinitions: vi.fn((defs: CompanionActionDefinitions<ActionSchema>) => {
			definitions = defs
		}),
	}
	UpdateActions(self as unknown as ModuleInstance)

	return {
		self,
		run: async (id, options) => runAction(definitions, id, options),
		packets: () => self.sendPacket.mock.calls.map(([packet]) => packet.toString('hex')),
		definitions: () => {
			if (!definitions) throw new Error('No action definitions set')
			return definitions
		},
	}
}
