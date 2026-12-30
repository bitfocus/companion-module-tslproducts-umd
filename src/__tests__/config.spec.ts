import { describe, expect, it } from 'vitest'
import ModuleInstance, * as entrypoint from '../main.js'
import { ConfigFields, DEFAULT_PORT } from '../config.js'

describe('config fields', () => {
	// Companion reads the export by name, and ignores getConfigFields when both are there
	it('are exported from the entrypoint, in place of getConfigFields', () => {
		expect(entrypoint).toHaveProperty('ConfigFields', ConfigFields)
		expect(ModuleInstance.prototype).not.toHaveProperty('getConfigFields')
	})

	it('offer every config value once, with the defaults a new connection starts from', () => {
		const inputs = ConfigFields.filter((field) => field.type !== 'static-text')
		expect(inputs.map((field) => [field.id, 'default' in field ? field.default : undefined])).toEqual([
			['host', undefined],
			['port', DEFAULT_PORT],
			['enableRepeatInterval', false],
			['repeatInterval', 1000],
		])
	})
})
