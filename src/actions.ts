import type {
	CompanionActionDefinitions,
	CompanionInputFieldDropdown,
	CompanionInputFieldNumber,
	CompanionInputFieldTextInput,
	DropdownChoice,
	SomeCompanionActionInputField,
} from '@companion-module/base'
import type ModuleInstance from './main.js'
import type { TallyState } from './main.js'
import {
	ALL_OFF,
	MAX_V3_ADDRESS,
	MAX_V5_BRIGHTNESS,
	MAX_V5_FIELD,
	inRange,
	singleTally,
	v31Packet,
	v3Message,
	v4Packet,
	v5Packet,
	v5Wrap,
	withTally,
	type Sequence,
	type TallyColour,
	type TallyNumber,
	type V5Transport,
} from './tsl.js'

/** These are the ids saved on users' buttons: never change one */
export enum ActionId {
	TallyV3 = 'tallyV3',
	TallyV3LastValues = 'tallyV3lastValues',
	TallyV3LastValuesMessage = 'tallyV3lastValuesMessage',
	TallyV3Multi = 'tallyV3Multi',
	TallyV4 = 'tallyV4',
	TallyV5UDP = 'tallyV5UDP',
	TallyV5TCP = 'tallyV5TCP',
	StopRepeat = 'stopRepeat',
}

type V5Options = {
	address: number
	screen: number
	text_tally: TallyColour
	rh_tally: TallyColour
	lh_tally: TallyColour
	brightness: number
	message: string
	sequence: Sequence
}

export type ActionSchema = {
	[ActionId.TallyV3]: { options: { address: number; tallyNumber: TallyNumber; message: string } }
	[ActionId.TallyV3LastValues]: { options: { address: number; tallyNumber: TallyNumber; onOff: boolean } }
	[ActionId.TallyV3LastValuesMessage]: { options: { address: number; message: string } }
	[ActionId.TallyV3Multi]: {
		options: { address: number; tally1: boolean; tally2: boolean; tally3: boolean; tally4: boolean; message: string }
	}
	[ActionId.TallyV4]: {
		options: {
			address: number
			tally1: TallyColour
			tally2: TallyColour
			tally3: TallyColour
			tally4: TallyColour
			textColor: Exclude<TallyColour, 'off'>
			message: string
		}
	}
	[ActionId.TallyV5UDP]: { options: V5Options }
	[ActionId.TallyV5TCP]: { options: V5Options }
	[ActionId.StopRepeat]: { options: Record<string, never> }
}

const TALLY_NUMBER_CHOICES = [
	{ id: '1', label: '1' },
	{ id: '2', label: '2' },
	{ id: '3', label: '3' },
	{ id: '4', label: '4' },
	{ id: 'off', label: 'off' },
] as const satisfies DropdownChoice<TallyNumber>[]

const COLOUR_CHOICES = [
	{ id: 'red', label: 'red' },
	{ id: 'green', label: 'green' },
	{ id: 'amber', label: 'amber' },
	{ id: 'off', label: 'off' },
] as const satisfies DropdownChoice<TallyColour>[]

const TEXT_COLOUR_CHOICES = [
	{ id: 'red', label: 'red' },
	{ id: 'green', label: 'green' },
	{ id: 'amber', label: 'amber' },
] as const satisfies DropdownChoice<Exclude<TallyColour, 'off'>>[]

const SEQUENCE_CHOICES = [
	{ id: 'on', label: 'On' },
	{ id: 'off', label: 'Off' },
	{ id: 'default', label: 'Default' },
] as const satisfies DropdownChoice<Sequence>[]

function v3AddressOption(): CompanionInputFieldNumber<'address'> {
	return {
		type: 'number',
		label: 'Tally address',
		id: 'address',
		default: 0,
		min: 0,
		max: MAX_V3_ADDRESS,
		asInteger: true,
	}
}

function tallyNumberOption(): CompanionInputFieldDropdown<'tallyNumber', TallyNumber> {
	return {
		type: 'dropdown',
		label: 'Tally number',
		id: 'tallyNumber',
		default: TALLY_NUMBER_CHOICES[0].id,
		choices: TALLY_NUMBER_CHOICES,
	}
}

function messageOption(): CompanionInputFieldTextInput<'message'> {
	return {
		type: 'textinput',
		label: 'UMD message',
		id: 'message',
		default: 'CAM 1',
		useVariables: true,
	}
}

function colourOption<TKey extends string>(id: TKey, label: string): CompanionInputFieldDropdown<TKey, TallyColour> {
	return { type: 'dropdown', label, id, default: COLOUR_CHOICES[0].id, choices: COLOUR_CHOICES }
}

function v5Options(): SomeCompanionActionInputField<keyof V5Options>[] {
	return [
		{
			type: 'number',
			label: 'Tally address',
			id: 'address',
			default: 1,
			min: 0,
			max: MAX_V5_FIELD,
			asInteger: true,
		},
		{
			type: 'number',
			label: 'Screen',
			id: 'screen',
			default: 0,
			min: 0,
			max: MAX_V5_FIELD,
			asInteger: true,
		},
		colourOption('text_tally', 'Text Tally'),
		colourOption('rh_tally', 'Right Tally'),
		colourOption('lh_tally', 'Left Tally'),
		{
			type: 'number',
			label: 'Brightness',
			id: 'brightness',
			default: MAX_V5_BRIGHTNESS,
			min: 0,
			max: MAX_V5_BRIGHTNESS,
			asInteger: true,
		},
		messageOption(),
		{
			type: 'dropdown',
			label: 'DLE/STX',
			id: 'sequence',
			default: SEQUENCE_CHOICES[2].id,
			choices: SEQUENCE_CHOICES,
		},
	]
}

/** Whether address can go in a 3.1 or 4.0 header byte, logging if not */
function validV3Address(self: ModuleInstance, address: number): boolean {
	if (inRange(address, MAX_V3_ADDRESS)) return true
	self.log('error', `Address must be a whole number from 0 to ${MAX_V3_ADDRESS}: ${address}`)
	return false
}

/** The state last sent to an address, or all off with no message if nothing has been */
function lastState(self: ModuleInstance, address: number): TallyState {
	return self.tallies.get(address) ?? { tallies: ALL_OFF, message: '' }
}

function sendV31(self: ModuleInstance, address: number, state: TallyState): void {
	// Record the text as sent, so the variable shows it and a "last values" resend sends it unchanged
	const sent = { tallies: state.tallies, message: v3Message(state.message) }
	self.sendPacket(v31Packet(address, sent.tallies, sent.message))
	self.setTallyState(address, sent)
}

function sendV5(self: ModuleInstance, transport: V5Transport, opt: V5Options): void {
	const fields = { address: opt.address, screen: opt.screen } as const
	for (const [name, value] of Object.entries(fields)) {
		if (!inRange(value, MAX_V5_FIELD)) {
			self.log('error', `${name} must be a whole number from 0 to ${MAX_V5_FIELD}: ${value}`)
			return
		}
	}
	if (!inRange(opt.brightness, MAX_V5_BRIGHTNESS)) {
		self.log('error', `Brightness must be a whole number from 0 to ${MAX_V5_BRIGHTNESS}: ${opt.brightness}`)
		return
	}
	const display = {
		screen: opt.screen,
		index: opt.address,
		textTally: opt.text_tally,
		rightTally: opt.rh_tally,
		leftTally: opt.lh_tally,
		brightness: opt.brightness,
		message: String(opt.message ?? ''),
	}
	const packet = v5Packet(display, v5Wrap(opt.sequence, transport))
	if (transport === 'udp') {
		self.sendPacket(packet)
	} else {
		self.sendTcp(`${opt.screen}:${opt.address}`, packet)
	}
}

export function UpdateActions(self: ModuleInstance): void {
	const actions: CompanionActionDefinitions<ActionSchema> = {
		[ActionId.TallyV3]: {
			name: 'V3.1 Set text and single tally',
			options: [v3AddressOption(), tallyNumberOption(), messageOption()],
			callback: ({ options: opt }) => {
				if (!validV3Address(self, opt.address)) return
				// Only the one tally is sent, so only the one is on now
				sendV31(self, opt.address, { tallies: singleTally(opt.tallyNumber), message: String(opt.message ?? '') })
			},
		},
		[ActionId.TallyV3LastValues]: {
			name: 'V3.1 Set single tally (using last sent for other tally values and UMD message)',
			options: [
				v3AddressOption(),
				tallyNumberOption(),
				{
					type: 'checkbox',
					label: 'On/Off',
					id: 'onOff',
					default: true,
				},
			],
			callback: ({ options: opt }) => {
				if (!validV3Address(self, opt.address)) return
				const last = lastState(self, opt.address)
				sendV31(self, opt.address, {
					tallies: withTally(last.tallies, opt.tallyNumber, Boolean(opt.onOff)),
					message: last.message,
				})
			},
		},
		[ActionId.TallyV3LastValuesMessage]: {
			name: 'V3.1 Set UMD message only (using last sent for other tally values)',
			options: [v3AddressOption(), messageOption()],
			callback: ({ options: opt }) => {
				if (!validV3Address(self, opt.address)) return
				sendV31(self, opt.address, {
					tallies: lastState(self, opt.address).tallies,
					message: String(opt.message ?? ''),
				})
			},
		},
		[ActionId.TallyV3Multi]: {
			name: 'V3.1 Set text and multiple tallies',
			options: [
				v3AddressOption(),
				{ type: 'checkbox', label: 'Tally 1', id: 'tally1', default: false },
				{ type: 'checkbox', label: 'Tally 2', id: 'tally2', default: false },
				{ type: 'checkbox', label: 'Tally 3', id: 'tally3', default: false },
				{ type: 'checkbox', label: 'Tally 4', id: 'tally4', default: false },
				messageOption(),
			],
			callback: ({ options: opt }) => {
				if (!validV3Address(self, opt.address)) return
				sendV31(self, opt.address, {
					// Buttons saved before 2.x may have no value for a checkbox never touched
					tallies: [Boolean(opt.tally1), Boolean(opt.tally2), Boolean(opt.tally3), Boolean(opt.tally4)],
					message: String(opt.message ?? ''),
				})
			},
		},
		[ActionId.TallyV4]: {
			name: 'V4 Set text and multiple tallies',
			options: [
				v3AddressOption(),
				colourOption('tally1', 'Tally 1'),
				colourOption('tally2', 'Tally 2'),
				colourOption('tally3', 'Tally 3'),
				colourOption('tally4', 'Tally 4'),
				{
					type: 'dropdown',
					label: 'Text Color',
					id: 'textColor',
					default: TEXT_COLOUR_CHOICES[0].id,
					choices: TEXT_COLOUR_CHOICES,
				},
				messageOption(),
			],
			callback: ({ options: opt }) => {
				if (!validV3Address(self, opt.address)) return
				const colours = {
					tally1: opt.tally1,
					tally2: opt.tally2,
					tally3: opt.tally3,
					tally4: opt.tally4,
					text: opt.textColor,
				}
				self.sendPacket(v4Packet(opt.address, colours, String(opt.message ?? '')))
			},
		},
		[ActionId.TallyV5UDP]: {
			name: 'V5 UDP Set text and multiple tallies',
			options: v5Options(),
			callback: ({ options }) => sendV5(self, 'udp', options),
		},
		[ActionId.TallyV5TCP]: {
			name: 'V5 TCP Set text and multiple tallies',
			options: v5Options(),
			callback: ({ options }) => sendV5(self, 'tcp', options),
		},
		[ActionId.StopRepeat]: {
			name: 'Stop repeating last sent packet',
			options: [],
			callback: () => {
				if (self.stopRepeat()) self.log('info', 'Stopping repeated sending of last packet')
			},
		},
	}
	self.setActionDefinitions(actions)
}
