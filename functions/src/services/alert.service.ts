import {
  acknowledgeAlert,
  acknowledgeFault,
  clearAcknowledgedFaults,
  createAlert,
  listAlerts
} from "../lib/state.js";
import type { ServiceType } from "../domain/layout.js";

export async function createUserAlert(payload: {
  phone?: string | null;
  service?: ServiceType | null;
  locker?: number | null;
  category?: "general" | "machine" | "kiosk" | "inquiry" | null;
  message: string;
}) {
  return createAlert(payload);
}

export async function listUserAlerts() {
  return listAlerts();
}

export async function acknowledgeUserAlert(id: string) {
  return acknowledgeAlert(id);
}

export async function acknowledgeSystemFault(id: string) {
  return acknowledgeFault(id);
}

export async function clearAcknowledgedSystemFaults() {
  return clearAcknowledgedFaults();
}
