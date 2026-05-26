export const DEFAULT_PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || "helmerry-e57b1";
export const DEFAULT_MACHINE_ID = process.env.DEFAULT_MACHINE_ID || "main";
export const DEFAULT_MQTT_BASE_TOPIC = process.env.MQTT_BASE_TOPIC || "helmerry";
export const DEFAULT_STORING_DURATION_SECONDS = Number(process.env.STORING_DURATION_SECONDS || 8 * 60 * 60);
export const DEFAULT_CLEANING_DURATION_SECONDS = Number(process.env.CLEANING_DURATION_SECONDS || 8 * 60);
export const DEFAULT_PENDING_TIMEOUT_SECONDS = Number(process.env.PENDING_TIMEOUT_SECONDS || 15 * 60);
export const DEFAULT_RETRIEVAL_GRACE_SECONDS = Number(process.env.RETRIEVAL_GRACE_SECONDS || 2 * 60);
export const DEFAULT_OVERDUE_CHARGE_CAP_PHP = Number(process.env.DEFAULT_OVERDUE_CHARGE_CAP_PHP || 200);
export const DEFAULT_TRANSACTION_LOG_RETENTION_DAYS = Number(process.env.DEFAULT_TRANSACTION_LOG_RETENTION_DAYS || 0);

export type ServiceType = "cleaning" | "storing";
export type CleaningMode = "cleaning" | "drying";
export type ServiceMode = "storing" | CleaningMode;
export type PricingService = ServiceType | "drying";
export type HelmetTypeId = string;
export type DeviceCommandAction = "open" | "start" | "stop";
export type SessionStatus =
  | "pending_payment"
  | "awaiting_start"
  | "occupied"
  | "cleaning"
  | "ready"
  | "retrieval_open"
  | "completed"
  | "cancelled";

export const LOCKER_LAYOUT = [
  { id: 1, service: "cleaning", locker: 1, label: "Locker 1", type: "Cleaning" },
  { id: 2, service: "storing", locker: 1, label: "Locker 2", type: "Storage" },
  { id: 3, service: "storing", locker: 2, label: "Locker 3", type: "Storage" },
  { id: 4, service: "cleaning", locker: 2, label: "Locker 4", type: "Cleaning" },
  { id: 5, service: "storing", locker: 3, label: "Locker 5", type: "Storage" },
  { id: 6, service: "storing", locker: 4, label: "Locker 6", type: "Storage" }
] as const;

export const DEFAULT_PRICES: Record<PricingService, number> = {
  drying: Number(process.env.DEFAULT_DRYING_PRICE || 12),
  cleaning: Number(process.env.DEFAULT_CLEANING_PRICE || 15),
  storing: Number(process.env.DEFAULT_STORING_PRICE || 10)
};

export const DEFAULT_HELMET_TYPE_ID = "full";

export const HELMET_TYPE_DEFAULTS: Record<
  HelmetTypeId,
  {
    name: string;
    dryingDurationSeconds: number;
    dryingStage1Seconds: number;
    dryingStage2Seconds: number;
    dryingStage3Seconds: number;
    cleaningDurationSeconds: number;
    cleaningPrice: number;
    enabled: boolean;
  }
> = {
  full: {
    name: "Full Face",
    dryingDurationSeconds: Number(process.env.DEFAULT_DRYING_FULL_SECONDS || 12 * 60),
    dryingStage1Seconds: Number(process.env.DEFAULT_DRYING_FULL_STAGE1_SECONDS || 4 * 60),
    dryingStage2Seconds: Number(process.env.DEFAULT_DRYING_FULL_STAGE2_SECONDS || 4 * 60),
    dryingStage3Seconds: Number(process.env.DEFAULT_DRYING_FULL_STAGE3_SECONDS || 4 * 60),
    cleaningDurationSeconds: Number(process.env.DEFAULT_CLEANING_FULL_SECONDS || DEFAULT_CLEANING_DURATION_SECONDS),
    cleaningPrice: Number(process.env.DEFAULT_CLEANING_FULL_PRICE || DEFAULT_PRICES.cleaning),
    enabled: true
  },
  modular: {
    name: "Modular",
    dryingDurationSeconds: Number(process.env.DEFAULT_DRYING_MODULAR_SECONDS || 10 * 60),
    dryingStage1Seconds: Number(process.env.DEFAULT_DRYING_MODULAR_STAGE1_SECONDS || 3 * 60),
    dryingStage2Seconds: Number(process.env.DEFAULT_DRYING_MODULAR_STAGE2_SECONDS || 3 * 60),
    dryingStage3Seconds: Number(process.env.DEFAULT_DRYING_MODULAR_STAGE3_SECONDS || 4 * 60),
    cleaningDurationSeconds: Number(process.env.DEFAULT_CLEANING_MODULAR_SECONDS || DEFAULT_CLEANING_DURATION_SECONDS),
    cleaningPrice: Number(process.env.DEFAULT_CLEANING_MODULAR_PRICE || DEFAULT_PRICES.cleaning),
    enabled: true
  },
  open: {
    name: "Open Face",
    dryingDurationSeconds: Number(process.env.DEFAULT_DRYING_OPEN_SECONDS || 8 * 60),
    dryingStage1Seconds: Number(process.env.DEFAULT_DRYING_OPEN_STAGE1_SECONDS || 3 * 60),
    dryingStage2Seconds: Number(process.env.DEFAULT_DRYING_OPEN_STAGE2_SECONDS || 2 * 60),
    dryingStage3Seconds: Number(process.env.DEFAULT_DRYING_OPEN_STAGE3_SECONDS || 3 * 60),
    cleaningDurationSeconds: Number(process.env.DEFAULT_CLEANING_OPEN_SECONDS || DEFAULT_CLEANING_DURATION_SECONDS),
    cleaningPrice: Number(process.env.DEFAULT_CLEANING_OPEN_PRICE || DEFAULT_PRICES.cleaning),
    enabled: true
  }
};

export function getLockerLayoutByService(service: ServiceType, locker: number) {
  return LOCKER_LAYOUT.find((item) => item.service === service && item.locker === locker) || null;
}

export function getLockerLayoutById(id: number) {
  return LOCKER_LAYOUT.find((item) => item.id === id) || null;
}

export function getPhysicalSlotId(service: ServiceType, locker: number) {
  return getLockerLayoutByService(service, locker)?.id || locker;
}

export function getLockerDocId(machineId: string, service: ServiceType, locker: number) {
  return `${machineId}_${service}_${locker}`;
}

export function getCommandTopic(service: ServiceType | "admin", locker: number | "all", action: DeviceCommandAction) {
  if (service === "admin") {
    return `${DEFAULT_MQTT_BASE_TOPIC}/${action}/all`;
  }

  return `${DEFAULT_MQTT_BASE_TOPIC}/${action}`;
}
