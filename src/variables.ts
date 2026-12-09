import type { CompanionVariableDefinitions } from '@companion-module/base'
import type ModuleInstance from './main.js'

/**
 * Variables exist per 3.1 address, once an action has sent to it: the last state sent for each tally, and the last
 * message.
 */
type TallyVariableId = `address${number}_tally${1 | 2 | 3 | 4}_last`
type MessageVariableId = `address${number}_message_last`

export type VariablesSchema = {
	[K in TallyVariableId]: 'On' | 'Off'
} & {
	[K in MessageVariableId]: string
}

const TALLY_NUMBERS = [1, 2, 3, 4] as const

export function UpdateVariableDefinitions(self: ModuleInstance): void {
	const definitions: CompanionVariableDefinitions<VariablesSchema> = {}
	for (const address of self.tallies.keys()) {
		for (const n of TALLY_NUMBERS) {
			definitions[`address${address}_tally${n}_last`] = { name: `Address ${address} Tally ${n} Last State` }
		}
		definitions[`address${address}_message_last`] = { name: `Address ${address} Last Message` }
	}
	self.setVariableDefinitions(definitions)
}

export function UpdateVariableValues(self: ModuleInstance): void {
	const values: Partial<VariablesSchema> = {}
	for (const [address, state] of self.tallies) {
		state.tallies.forEach((on, index) => {
			values[`address${address}_tally${TALLY_NUMBERS[index]}_last`] = on ? 'On' : 'Off'
		})
		values[`address${address}_message_last`] = state.message
	}
	self.setVariableValues(values)
}
