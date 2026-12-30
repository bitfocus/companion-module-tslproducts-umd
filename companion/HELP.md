# Module for TSL Products TSLUMD Protocol

> This module supports protocol versions 3.1, 4.0 & 5.0

## Version 3.1 (UDP only)

- Set text and single tally
- Set single tally (using last sent for other values)
- Set message only (using last sent values)
- Set multiple tallies
- Supports variables to show the last set values for each address (tally1-4 and message)
- Addresses 0 to 126
- Messages of up to 16 characters. The protocol allows only plain ASCII, so any other character is sent as `?`

## Version 4.0 (UDP only)

- Set Tally left and right including RED/GREEN/AMBER
- Addresses 0 to 126
- Messages as for 3.1: up to 16 characters, with `?` for anything outside plain ASCII

## Version 5.0 (UDP and TCP)

- Set Tally left, right and text RED/GREEN/AMBER/OFF
- Address Screen and Index
- Set Display Brightness
- Messages in any language: text that isn't plain ASCII is sent as Unicode
- TCP uses one connection. It opens when a message is sent, and closes after 10 seconds without another

## Repeat interval

With **Enable Repeat Interval** on, the last packet sent is sent again at the chosen interval until another is sent, the **Stop repeating last sent packet** action runs, or the setting is turned off.
