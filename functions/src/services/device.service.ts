import {
  applyDeviceDoorClose,
  applyDeviceDone,
  applyDevicePayment,
  applyDeviceRetrieved,
  applyDeviceTelemetry
} from "../lib/state.js";

export async function recordDevicePayment(amount: number) {
  return applyDevicePayment(amount);
}

export async function updateDeviceTelemetry(
  payload: {
    slot?: number;
    service?: "cleaning" | "storing";
    locker?: number;
    temperature?: number;
    humidity?: number;
    gas?: number;
    voc?: number;
    VOC?: number;
    uv?: number;
    fuseTripped?: boolean;
    wifiConnected?: boolean;
    waterLevel?: number;
  }
) {
  return applyDeviceTelemetry(payload);
}

export async function markDeviceDone(slot: number) {
  return applyDeviceDone(slot);
}

export async function markDoorClosed(payload: { locker: number; hasLoad: number; isClosed: number }) {
  return applyDeviceDoorClose(payload);
}

export async function markDeviceRetrieved(slot: number) {
  return applyDeviceRetrieved(slot);
}
