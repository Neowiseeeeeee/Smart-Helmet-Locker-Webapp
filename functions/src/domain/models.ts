import type { HelmetTypeId, PricingService, ServiceMode, ServiceType, SessionStatus } from "./layout.js";

export interface MachineDoc {
  prices: Record<PricingService, number>;
  helmetTypes: Record<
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
  >;
  storingDurationSeconds: number;
  overdueChargeCapPhp: number;
  overdueChargePerCyclePhp?: number;
  retrievalGraceSeconds?: number;
  transactionLogRetentionDays: number;
  wifi: boolean;
  water: number;
  lastMachineTelemetryAt: FirebaseFirestore.Timestamp | null;
  updatedAt: FirebaseFirestore.Timestamp;
  contactName: string;
  contactPhone: string;
  firmwareVersion: string;
  hardwareId: string;
  feedbackFormEnabled: boolean;
  feedbackFormUrl: string | null;
  feedbackQrImageUrl: string | null;
}

export interface LockerDoc {
  machineId: string;
  service: ServiceType;
  locker: number;
  enabled: boolean;
  occupied: boolean;
  mode: ServiceMode | null;
  temperature: number;
  humidity: number;
  gas: number;
  uv: number;
  remainingSeconds: number;
  currentSessionId: string | null;
  door: boolean;
  helmet: boolean;
  fuse: boolean;
  lastTelemetryAt?: FirebaseFirestore.Timestamp | null;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface SessionDoc {
  machineId: string;
  service: ServiceType;
  serviceMode: ServiceMode;
  locker: number;
  status: SessionStatus;
  phone: string | null;
  pinHash: string | null;
  amountDue: number;
  amountPaid: number;
  durationSeconds: number;
  createdAt: FirebaseFirestore.Timestamp;
  paidAt: FirebaseFirestore.Timestamp | null;
  startedAt: FirebaseFirestore.Timestamp | null;
  readyAt?: FirebaseFirestore.Timestamp | null;
  completedAt: FirebaseFirestore.Timestamp | null;
  cancelledAt: FirebaseFirestore.Timestamp | null;
  paymentOpenedAt?: FirebaseFirestore.Timestamp | null;
  paymentOpenedAmountPaid?: number;
  helmetType: string | null;
  recurringChargeAmount?: number;
  resumeStatus?: SessionStatus | null;
  failedUnlockAttempts?: number;
  lastFailedUnlockAt?: FirebaseFirestore.Timestamp | null;
  lockedUntil?: FirebaseFirestore.Timestamp | null;
  endingReminderSentAt?: FirebaseFirestore.Timestamp | null;
  dryingStage1NotifiedAt?: FirebaseFirestore.Timestamp | null;
  dryingStage2NotifiedAt?: FirebaseFirestore.Timestamp | null;
  dryingStage3NotifiedAt?: FirebaseFirestore.Timestamp | null;
  vocSamples?: Array<{
    ppm: number;
    at: FirebaseFirestore.Timestamp;
  }>;
}

export interface PublicKioskViewDoc {
  slotId: number;
  service: ServiceType;
  locker: number;
  status: "Occupied" | "Unoccupied";
  type: "Cleaning" | "Storage";
  mode: "Storage" | "Cleaning" | "Drying" | null;
  enabled: boolean;
  occupied: boolean;
  sessionId: string | null;
  sessionStatus: SessionStatus | null;
  serviceMode: ServiceMode | null;
  amountDue: number;
  amountPaid: number;
  outstandingDue: number;
  helmetType: string | null;
  hasLoad: boolean;
  isDoorClosed: boolean;
  temperature: number;
  humidity: number;
  vocLevel: number;
  uvLevel: number;
  fuseTripped: boolean;
  lastTelemetryAt?: FirebaseFirestore.Timestamp | null;
  remainingTime: string | null;
  startedAt: FirebaseFirestore.Timestamp | null;
  durationSeconds: number | null;
  endsAt: FirebaseFirestore.Timestamp | null;
  availableModes: ServiceMode[];
  requiresManualStart: boolean;
  requiresHelmetType: boolean;
  helmetTypes: Array<{
    id: string;
    name: string;
  }>;
  feedbackFormEnabled: boolean;
  feedbackQrImageUrl: string | null;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface AlertDoc {
  phone: string | null;
  locker: number | null;
  service: ServiceType | null;
  category: "general" | "machine" | "kiosk" | "inquiry";
  message: string;
  status: "new" | "acknowledged";
  createdAt: FirebaseFirestore.Timestamp;
}

export interface FaultDoc {
  service: ServiceType;
  locker: number;
  type: "TCO Trip" | "Door Violation" | "Sensor Failure";
  message: string;
  acknowledged: boolean;
  createdAt: FirebaseFirestore.Timestamp;
}

export interface SecurityEventDoc {
  type: "failed_login" | "otp_request";
  phone: string | null;
  service: ServiceType | null;
  locker: number | null;
  createdAt: FirebaseFirestore.Timestamp;
}

export interface AdminLogDoc {
  adminUid: string;
  action: string;
  target: string;
  createdAt: FirebaseFirestore.Timestamp;
}
