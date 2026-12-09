import { Regex, type SomeCompanionConfigField } from '@companion-module/base'

// A type alias, not an interface: InstanceTypes requires config to satisfy JsonObject, and interfaces don't
export type ModuleConfig = {
	host: string
	port: number
	enableRepeatInterval: boolean
	repeatInterval: number
}

export const DEFAULT_PORT = 40001

export function GetConfigFields(): SomeCompanionConfigField[] {
	return [
		{
			type: 'static-text',
			id: 'info',
			width: 12,
			label: 'Information',
			value: 'This module is for the TSL UMD protocol.',
		},
		{
			type: 'textinput',
			id: 'host',
			label: 'Target IP',
			width: 6,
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
			width: 6,
		},
		{
			type: 'checkbox',
			id: 'enableRepeatInterval',
			label: 'Enable Repeat Interval',
			default: false,
			width: 6,
		},
		{
			type: 'static-text',
			id: 'enableRepeatIntervalHelp',
			width: 6,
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
			width: 12,
			isVisibleExpression: '$(options:enableRepeatInterval)',
		},
	]
}
