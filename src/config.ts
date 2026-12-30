import { Regex, type CompanionStaticConfigFields } from '@companion-module/base'
import type { ModuleTypes } from './main.js'

// A type alias, not an interface: InstanceTypes requires config to satisfy JsonObject, and interfaces don't
export type ModuleConfig = {
	host: string
	port: number
	enableRepeatInterval: boolean
	repeatInterval: number
}

export const DEFAULT_PORT = 40001

export const ConfigFields: CompanionStaticConfigFields<ModuleTypes> = [
	{
		type: 'static-text',
		id: 'info',
		label: 'Information',
		value: 'This module is for the TSL UMD protocol.',
	},
	{
		type: 'textinput',
		id: 'host',
		label: 'Target IP',
		regex: Regex.IPV4,
	},
	{
		type: 'number',
		id: 'port',
		label: 'Target port',
		default: DEFAULT_PORT,
		min: 1,
		max: 65535,
		asInteger: true,
	},
	{
		type: 'checkbox',
		id: 'enableRepeatInterval',
		label: 'Enable Repeat Interval',
		default: false,
	},
	{
		type: 'static-text',
		id: 'enableRepeatIntervalHelp',
		label: 'Help',
		value:
			'When enabled, the module will resend the last UMD state at the specified interval. This can help with devices that require repeated messages to maintain tally state.',
	},
	{
		type: 'number',
		id: 'repeatInterval',
		label: 'Repeat Interval (ms)',
		default: 1000,
		min: 500,
		max: 60000,
		isVisibleExpression: '$(options:enableRepeatInterval)',
	},
]
