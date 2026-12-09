import {
	FixupNumericOrVariablesValueToExpressions,
	type CompanionMigrationAction,
	type CompanionStaticUpgradeProps,
	type CompanionStaticUpgradeResult,
	type CompanionStaticUpgradeScript,
	type CompanionUpgradeContext,
} from '@companion-module/base'
import { ActionId } from './actions.js'
import type { ModuleConfig } from './config.js'

/**
 * Options that are `number` fields since API 2.x. The 3.1 and 4.0 addresses were `textinput`s that took a number or a
 * variable. The 5.0 fields were already numbers, and are listed so that any string a button still holds is
 * converted too. Frozen history for UpgradeScripts[1]: do not edit to track later changes, add a new script instead.
 */
export const numericActionOptionsApi2: Partial<Record<ActionId, string[]>> = {
	[ActionId.TallyV3]: ['address'],
	[ActionId.TallyV3LastValues]: ['address'],
	[ActionId.TallyV3LastValuesMessage]: ['address'],
	[ActionId.TallyV3Multi]: ['address'],
	[ActionId.TallyV4]: ['address'],
	[ActionId.TallyV5UDP]: ['address', 'screen', 'brightness'],
	[ActionId.TallyV5TCP]: ['address', 'screen', 'brightness'],
}

/**
 * Converts the listed options in place. Returns whether anything changed. The helper always hands back a fresh
 * object, so compare contents rather than identity, or every untouched action would be reported as updated.
 */
function fixupNumericOptions(action: CompanionMigrationAction, keys: string[] | undefined): boolean {
	if (!keys) return false
	let changed = false
	for (const key of keys) {
		const current = action.options[key]
		const fixed = FixupNumericOrVariablesValueToExpressions(current)
		if (fixed?.isExpression !== current?.isExpression || fixed?.value !== current?.value) {
			action.options[key] = fixed
			changed = true
		}
	}
	return changed
}

/** The port as a number, where a textinput saved it as a string */
function numericPort(port: unknown): unknown {
	if (typeof port !== 'string' || !/^\d+$/.test(port.trim())) return port
	return Number(port.trim())
}

export const UpgradeScripts: CompanionStaticUpgradeScript<ModuleConfig>[] = [
	/*
	 * Place your upgrade scripts here
	 * Remember that once it has been added it cannot be removed!
	 */

	// 0: a placeholder from 1.x, which can now be neither used nor removed
	function placeholder(): CompanionStaticUpgradeResult<ModuleConfig, undefined> {
		return {
			updatedConfig: null,
			updatedActions: [],
			updatedFeedbacks: [],
		}
	},

	// 1: API 2.x. The 3.1 and 4.0 addresses became number fields, and so did the port in the config.
	// "3" becomes 3, "$(local:x)" becomes an expression, anything else with a variable is wrapped in parseVariables().
	function api2(
		_context: CompanionUpgradeContext<ModuleConfig>,
		props: CompanionStaticUpgradeProps<ModuleConfig, undefined>,
	): CompanionStaticUpgradeResult<ModuleConfig, undefined> {
		let updatedConfig: ModuleConfig | null = null
		if (props.config !== null) {
			const port = numericPort(props.config.port)
			if (port !== props.config.port) updatedConfig = { ...props.config, port: port as number }
		}
		return {
			updatedConfig,
			updatedActions: props.actions.filter((action) =>
				fixupNumericOptions(action, numericActionOptionsApi2[action.actionId as ActionId]),
			),
			updatedFeedbacks: [],
		}
	},
]
