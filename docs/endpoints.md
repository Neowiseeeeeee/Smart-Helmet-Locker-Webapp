# Server and Raspberry Pi Endpoints

API routes are mounted in two places:

- Preferred: `/api/...`
- Compatibility mount: `/...`

This document lists the `/api` form.

MQTT base topic: `MQTT_BASE_TOPIC` (default: `helmerry`).

## Raspberry Pi -> Server (HTTP)

1. Endpoint: `POST /api/device/payment`
	Protocol: HTTP
	Payload:
	```json
	{
	  "amount": 5
	}
	```
	Brief Description: Device reports accepted payment amount for the current pending kiosk session.
	Validation: `amount` is required and must be a positive finite number.
	Payment Transaction Note: This endpoint is treated as coin/payment activity for the active payment transaction.

2. Endpoint: `POST /api/device/telemetry`
	Protocol: HTTP
	Payload:
	```json
	{
	  "slot": 1,
	  "temperature": 26.5,
	  "humidity": 54,
	  "voc": 110,
	  "gas": 110,
	  "fuseTripped": "ok",
	  "waterLevel": 1
	}
	```
	Brief Description: Device sends chamber and machine telemetry. `slot` is optional; if present, slot-level metrics are applied to that physical slot. `voc` is preferred for volatile organic compound readings; `VOC` and `gas` are accepted as compatibility aliases.
	Validation: All fields are optional. `fuseTripped` accepts `"ok"` or `"bad"` (`"bad"` means fuse tripped). `waterLevel` is binary (`1` = has water, `0` = no water).
	Compatibility: `fuseTripped` boolean and `waterLevel` as string/boolean forms are still parsed for compatibility.

3. Endpoint: `POST /api/device/done`
	Protocol: HTTP
	Payload:
	```json
	{
	  "slot": 1
	}
	```
	Brief Description: Device reports cleaning or drying cycle completion. The server treats elapsed timer state as authoritative, so this callback is an idempotent reconciliation signal.
	Validation: `slot` is required and must be a positive integer physical slot id.

4. Endpoint: `POST /api/device/retrieved`
	Protocol: HTTP
	Payload:
	```json
	{
	  "slot": 1
	}
	```
	Brief Description: Device reports retrieval for a slot.
	Validation: `slot` is required and must be a positive integer physical slot id.

5. Endpoint: `POST /api/device/doorclose`
	Protocol: HTTP
	Payload:
	```json
	{
	  "locker": 1,
	  "hasLoad": 1,
	  "isClosed": 1
	}
	```
	Brief Description: Device confirms a physical locker door state after an open command, including load detection.
	Validation: `locker` is required and must be physical slot id `1` to `6`. `hasLoad` and `isClosed` are required binary flags (`1` or `0`).

6. Endpoint: `POST /api/keypad`
	Protocol: HTTP
	Payload:
	```json
	{
	  "character": "1"
	}
	```
	Brief Description: Publishes one remote keypad character. The active kiosk browser polls for this event and inserts it into the currently focused input.
	Validation: `character` is required and must be a single ASCII letter or number.

## Raspberry Pi Edge / Sync (HTTP)

1. Endpoint: `GET /api/edge/status`
	Protocol: HTTP
	Brief Description: Returns local edge diagnostics including storage driver, pending sync count, last sync attempt, last successful sync, and cloud reachability.

2. Endpoint: `POST /api/sync/batch`
	Protocol: HTTP
	Headers:
	```text
	X-Sync-Secret: <SYNC_SHARED_SECRET>
	```
	Payload:
	```json
	{
	  "events": [
	    {
	      "id": "event-id",
	      "collection": "sessions",
	      "docId": "session-id",
	      "operation": "set",
	      "data": {}
	    }
	  ]
	}
	```
	Brief Description: Private Pi-to-cloud endpoint for uploading local JSON document mutations. Replayed event IDs are ignored for idempotency.

3. Endpoint: `GET /api/keypad/latest`
	Protocol: HTTP
	Brief Description: Returns the latest keypad input event for local browser polling.

## Server -> Raspberry Pi (MQTT)

`<base>` resolves to `MQTT_BASE_TOPIC`.

1. Topic: `<base>/open`
	Protocol: MQTT
	Payload:
	```text
	<physical-slot-id>
	```
	Brief Description: Server commands device to open one locker.

2. Topic: `<base>/start`
	Protocol: MQTT
	Payload (cleaning):
	```json
	{
	  "slot": 1,
	  "type": "cleaning",
	  "helmet": "Full Face",
	  "time": 20,
	  "cleaningMinutes": 8,
	  "stage1Minutes": 4,
	  "stage2Minutes": 4,
	  "stage3Minutes": 4
	}
	```
	Payload (drying):
	```json
	{
	  "slot": 1,
	  "type": "drying",
	  "helmet": "Full Face",
	  "time": 12,
	  "stage1Minutes": 4,
	  "stage2Minutes": 4,
	  "stage3Minutes": 4
	}
	```
	Payload (storing):
	```json
	{
	  "slot": 1,
	  "type": "storing",
	  "helmet": "Full Face",
	  "time": 486
	}
	```
	Brief Description: Server commands device to start a service cycle.
	Payload contract: `slot` is the physical slot id (number), `type` is `cleaning`, `drying`, or `storing`, `helmet` is the helmet type display name, and `time` is the total duration in whole minutes for that type.
	Cleaning contract: `cleaningMinutes` is included for `cleaning`, and `stage1Minutes`/`stage2Minutes`/`stage3Minutes` are also included because cleaning includes a drying stage sequence after cleaning.
	Drying contract: `stage1Minutes`/`stage2Minutes`/`stage3Minutes` are included and `time` equals their sum.
	Storing contract: no stage fields are included.
	Start precondition: The session can only be started after device confirmation from `POST /api/device/doorclose` indicates `hasLoad=1` and `isClosed=1` for the slot.
	Timing note: For cleaning, `time = cleaningMinutes + stage1Minutes + stage2Minutes + stage3Minutes`.
	Runtime note: The `start` command is currently emitted from cleaning-slot flows; storing payload shape is documented for mode-level compatibility.

3. Topic: `<base>/open-payment`
	Protocol: MQTT
	Payload:
	```json
	{
	  "amount": 30
	}
	```
	Brief Description: Server opens a payment transaction and sends the outstanding amount to the Raspberry Pi coin/payment flow.
	Trigger: Published whenever a checkout payment is opened, and when retrieval requires additional payment.

4. Topic: `<base>/close-payment`
	Protocol: MQTT
	Payload:
	```text
	1
	```
	Brief Description: Server closes the active payment transaction because of idle timeout (no new coin received for 2 minutes via `POST /api/device/payment`).

5. Topic: `<base>/stop`
	Protocol: MQTT
	Payload:
	```text
	<physical-slot-id>
	```
	Brief Description: Server commands device to stop one cleaning cycle.

6. Topic: `<base>/open/all`
	Protocol: MQTT
	Payload:
	```text
	0
	```
	Brief Description: Server commands emergency open for all lockers.

7. Topic: `OTP_MQTT_TOPIC` (default: `helmerry/otp`)
	Protocol: MQTT
	Payload:
	```json
	{
	  "number": "<phone>",
	  "otp": "123456"
	}
	```
	Brief Description: Server publishes OTP messages for PIN recovery delivery.

8. Topic: `MESSAGE_MQTT_TOPIC` (default: `<base>/message`)
	Protocol: MQTT
	Payload:
	```json
	{
	  "number": "<phone>",
	  "message": "<message>"
	}
	```
	Brief Description: Server publishes SMS delivery requests (GSM/ESP module should subscribe and send the SMS).
