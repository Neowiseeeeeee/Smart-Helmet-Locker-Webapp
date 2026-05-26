import type { Request, Response } from "express";
import { DEFAULT_MQTT_BASE_TOPIC } from "../../domain/layout.js";
import * as devService from "../../services/dev.service.js";
import { devClearAllDataSchema, devCoinMqttSchema, devLockerParamsSchema, devSkipIntervalSchema } from "./dev.schemas.js";

export async function getDevTools(_request: Request, response: Response) {
  const devState = await devService.getDevToolsState();
  response.json({
    ok: true,
    tools: [
      {
        id: "skip-interval",
        description: "Move startedAt/readyAt backwards by N minutes for every timed locker"
      },
      {
        id: "coin-mqtt",
        description: "Apply payment and optionally publish an MQTT coin event"
      },
      {
        id: "keypad",
        description: "Publish raw string input through /api/keypad for remote form input mirroring"
      },
      {
        id: "clear-all-data",
        description: "Delete runtime kiosk/dev data and reset lockers back to seeded defaults"
      }
    ],
    defaults: {
      mqttCoinTopic: process.env.DEV_MQTT_COIN_TOPIC || `${DEFAULT_MQTT_BASE_TOPIC}/coin`
    },
    currentTarget: devState.currentTarget
  });
}

export async function skipAllIntervals(request: Request, response: Response) {
  const payload = devSkipIntervalSchema.parse(request.body || {});
  const result = await devService.skipAllLockerMinutes(payload.minutes);
  response.json({
    ok: true,
    ...result
  });
}

export async function skipInterval(request: Request, response: Response) {
  const params = devLockerParamsSchema.parse(request.params);
  const payload = devSkipIntervalSchema.parse(request.body || {});
  const result = await devService.skipLockerMinutes(params.service, params.locker, payload.minutes);
  response.json({
    ok: true,
    ...result
  });
}

export async function addCoinViaMqtt(request: Request, response: Response) {
  const payload = devCoinMqttSchema.parse(request.body || {});
  const result = await devService.simulateCoinViaMqtt(payload);
  response.json({
    ok: true,
    ...result
  });
}

export async function clearAllData(request: Request, response: Response) {
  devClearAllDataSchema.parse(request.body || {});
  const result = await devService.clearAllData();
  response.json({
    ok: true,
    ...result
  });
}
