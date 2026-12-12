import { describe, expect, it } from 'vitest'
import type {
	CompanionMigrationAction,
	CompanionStaticUpgradeProps,
	CompanionUpgradeContext,
} from '@companion-module/base'
import { UpgradeScripts, numericActionOptionsApi2 } from '../upgrades.js'
import { ActionId } from '../actions.js'
import type { ModuleConfig } from '../config.js'
import { fakeInstance } from './fixtures.js'

/**
 * Upgrade scripts are order-sensitive: a stored upgrade index records how far a configuration has been migrated,
 * so scripts may only ever be appended. Pin the index rather than taking the last entry, so appending a script
 * can't silently retarget this suite.
 */
const API2_SCRIPT_INDEX = 1
const EXPECTED_SCRIPT_COUNT = 2

// Options reach upgrade scripts already wrapped as ExpressionOrValue: Companion does that before running them
const v = (value: unknown) => ({ isExpression: false, value })

function action(actionId: string, options: Record<string, unknown>): CompanionMigrationAction {
	return {
		id: `action-${actionId}`,
		controlId: 'bank-1',
		actionId,
		options: options as CompanionMigrationAction['options'],
	}
}

function run(actions: CompanionMigrationAction[], config: Record<string, unknown> | null = null) {
	return UpgradeScripts[API2_SCRIPT_INDEX]({} as CompanionUpgradeContext<ModuleConfig>, {
		config: config as ModuleConfig | null,
		secrets: null,
		actions,
		feedbacks: [],
	} satisfies CompanionStaticUpgradeProps<ModuleConfig, undefined>)
}

describe('API 2.x upgrade script', () => {
	it('sits at the index this suite targets', () => {
		// Appending a script is fine: bump EXPECTED_SCRIPT_COUNT. Never insert, reorder or remove one.
		expect(UpgradeScripts).toHaveLength(EXPECTED_SCRIPT_COUNT)
	})

	it('converts a stored address string to a number', () => {
		const existing = action(ActionId.TallyV3, { address: v('3'), tallyNumber: v('1'), message: v('CAM 1') })
		const result = run([existing])

		expect(result.updatedActions).toEqual([existing])
		expect(existing.options.address).toEqual({ isExpression: false, value: 3 })
		expect(existing.options.message).toEqual(v('CAM 1'))
	})

	it('turns a variable into an expression, and wraps anything else in parseVariables', () => {
		const variable = action(ActionId.TallyV4, { address: v('$(internal:custom_addr)') })
		const mixed = action(ActionId.TallyV3Multi, { address: v('1$(internal:x)') })
		run([variable, mixed])

		expect(variable.options.address).toEqual({ isExpression: true, value: '$(internal:custom_addr)' })
		expect(mixed.options.address).toEqual({ isExpression: true, value: 'parseVariables("1$(internal:x)")' })
	})

	it('reports only the actions it changed', () => {
		const numeric = action(ActionId.TallyV5UDP, { address: v(1), screen: v(0), brightness: v(3) })
		const expression = action(ActionId.TallyV3, { address: { isExpression: true, value: '$(a:b)' } })
		const other = action(ActionId.StopRepeat, {})
		const stringScreen = action(ActionId.TallyV5TCP, { address: v(1), screen: v('2'), brightness: v(3) })

		expect(run([numeric, expression, other, stringScreen]).updatedActions).toEqual([stringScreen])
		expect(stringScreen.options.screen).toEqual({ isExpression: false, value: 2 })
	})

	it('converts the port in the config to a number', () => {
		const config = { host: '192.0.2.1', port: '40001', enableRepeatInterval: false, repeatInterval: 1000 }
		expect(run([], config).updatedConfig).toEqual({ ...config, port: 40001 })
	})

	it('leaves a numeric port, or no config, alone', () => {
		expect(run([], { host: '', port: 40001 }).updatedConfig).toBeNull()
		expect(run([], null).updatedConfig).toBeNull()
	})

	it('lists only options that are number fields', () => {
		const definitions = fakeInstance().definitions()
		for (const [id, keys] of Object.entries(numericActionOptionsApi2)) {
			const definition = definitions[id as ActionId]
			if (!definition) throw new Error(`No definition for ${id}`)
			for (const key of keys) {
				expect(definition.options.find((o) => o.id === key)?.type, `${id}.${key}`).toBe('number')
			}
		}
	})
})

describe('placeholder script', () => {
	it('changes nothing', () => {
		const props = {
			config: null,
			secrets: null,
			actions: [action(ActionId.TallyV3, { address: v('3') })],
			feedbacks: [],
		}
		expect(UpgradeScripts[0]({} as CompanionUpgradeContext<ModuleConfig>, props)).toEqual({
			updatedConfig: null,
			updatedActions: [],
			updatedFeedbacks: [],
		})
	})
})
