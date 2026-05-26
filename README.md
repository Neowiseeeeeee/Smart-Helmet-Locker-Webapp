# Helmerry

Firebase Hosting serves the kiosk/admin frontend, Firebase Functions serves the API, and Firestore stores both the application state and the public kiosk projection.

## Transport split

- Frontend -> backend: HTTP
- Public kiosk realtime -> Firestore listeners on `public_kiosk_views`
- Admin realtime -> SSE
- Raspberry Pi -> backend: HTTP device endpoints
- Backend -> Raspberry Pi: MQTT command publish

## Local development

Install dependencies from the repo root:

```bash
npm install
```

Run the frontend with the current local env settings:

```bash
npm run dev
```

## Emulator Workflow

If you want one terminal per folder:

Frontend terminal:

```bash
cd client
npm run dev
```

Functions terminal:

```bash
cd functions
npm run serve
```

or:

```bash
cd functions
npm run dev
```

This uses the root `/.env.local` frontend settings to point Vite at the local Firebase emulators and Firestore emulator.

## Environment

Keep only these active env files:

- `/.env.local`
  Frontend local values for Vite only.
- `/.env.production`
  Frontend production values for Vite only.
- `/functions/.env`
  Functions and device values for local Functions and deployed Functions.

Templates:

- `/.env.example`
  Frontend template.
- `/functions/.env.example`
  Functions template.

Do not put server secrets in the root Vite env files.

## API paths

The same API is mounted at both:

- Hosting rewrite path: `/api/...`
- Raw Functions path: `https://us-central1-<project>.cloudfunctions.net/api/...`

## Device HTTP endpoints

Routes:

- `POST /api/device/payment`
- `POST /api/device/telemetry`
- `POST /api/device/done`
- `POST /api/device/retrieved`
- `POST /api/device/doorclose`
- `POST /api/keypad`

- `POST /api/device/payment` expects `{ "amount": number }`
- `POST /api/device/telemetry` expects telemetry fields, with optional `slot`.
  - `fuseTripped` accepts `"ok"` or `"bad"` (`"bad"` means fuse tripped).
  - `waterLevel` is binary: `1` (has water) or `0` (no water).
- `POST /api/device/done` expects `{ "slot": number }`
- `POST /api/device/retrieved` expects `{ "slot": number }`
- `POST /api/device/doorclose` expects `{ "locker": 1..6, "hasLoad": 1|0, "isClosed": 1|0 }`
- `POST /api/keypad` expects `{ "character": "A" }`, where `character` is one letter or number.

## Public kiosk projection

The kiosk UI reads projection data through the HTTP API so it can run against the Raspberry Pi edge API without browser Firestore access. The backend still maintains the `public_kiosk_views` table/collection internally.

## Raspberry Pi edge mode

The Pi can run the same API locally with JSON-backed storage:

```bash
npm run edge:build
HELMERRY_STORAGE_DRIVER=json \
HELMERRY_DATA_DIR=/var/lib/helmerry \
API_HOST=0.0.0.0 \
API_PORT=8080 \
MQTT_URL=mqtt://127.0.0.1:1883 \
npm --prefix functions run edge:start
```

In edge mode the Pi stores one JSON file per table in `tables/`, records local mutations in `pending/`, and moves successfully uploaded sync events to `synced/`. Configure `CLOUD_API_BASE_URL` and `SYNC_SHARED_SECRET` to enable Pi-to-cloud sync, and use `GET /api/edge/status` for sync diagnostics.

## Smoke test

Run the hosted admin smoke check:

```bash
npm run smoke:live
```
