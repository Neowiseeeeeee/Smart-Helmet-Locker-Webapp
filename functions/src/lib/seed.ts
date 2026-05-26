import bcrypt from "bcryptjs";
import { Timestamp } from "firebase-admin/firestore";
import { adminAuth, db } from "./firebase.js";
import {
  DEFAULT_CLEANING_DURATION_SECONDS,
  DEFAULT_MACHINE_ID,
  DEFAULT_OVERDUE_CHARGE_CAP_PHP,
  DEFAULT_PRICES,
  DEFAULT_STORING_DURATION_SECONDS,
  DEFAULT_TRANSACTION_LOG_RETENTION_DAYS,
  HELMET_TYPE_DEFAULTS,
  LOCKER_LAYOUT,
  getLockerDocId
} from "./layout.js";
import type { LockerDoc, MachineDoc } from "./types.js";

let seedPromise: Promise<void> | null = null;

function isTruthy(value: string | undefined) {
  return value === "1" || value === "true";
}

function isBootstrapSafeEnvironment() {
  return (
    process.env.FUNCTIONS_EMULATOR === "true" ||
    process.env.FIRESTORE_EMULATOR_HOST !== undefined ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== undefined
  );
}

export function shouldAutoCreateDefaultAdmin() {
  return isBootstrapSafeEnvironment() || isTruthy(process.env.ALLOW_DEFAULT_ADMIN_BOOTSTRAP);
}

function buildMachineDoc(): MachineDoc {
  return {
    prices: DEFAULT_PRICES,
    helmetTypes: HELMET_TYPE_DEFAULTS,
    storingDurationSeconds: DEFAULT_STORING_DURATION_SECONDS,
    overdueChargeCapPhp: DEFAULT_OVERDUE_CHARGE_CAP_PHP,
    transactionLogRetentionDays: DEFAULT_TRANSACTION_LOG_RETENTION_DAYS,
    wifi: true,
    water: 1,
    lastMachineTelemetryAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
    contactName: process.env.DEFAULT_OWNER_NAME || "System Administrator",
    contactPhone: process.env.DEFAULT_OWNER_PHONE || "09123456789",
    firmwareVersion: process.env.DEFAULT_FIRMWARE_VERSION || "v1.0.0",
    hardwareId: process.env.DEFAULT_HARDWARE_ID || "HELMERRY-ESP32-001",
    feedbackFormEnabled: process.env.DEFAULT_FEEDBACK_FORM_ENABLED
      ? isTruthy(process.env.DEFAULT_FEEDBACK_FORM_ENABLED)
      : true,
    feedbackFormUrl: process.env.DEFAULT_FEEDBACK_FORM_URL || process.env.DEFAULT_FEEDBACK_QR_IMAGE_URL || null,
    feedbackQrImageUrl: process.env.DEFAULT_FEEDBACK_QR_IMAGE_URL || null
  };
}

function buildLockerDoc(service: "cleaning" | "storing", locker: number): LockerDoc {
  return {
    machineId: DEFAULT_MACHINE_ID,
    service,
    locker,
    enabled: true,
    occupied: false,
    mode: null,
    temperature: service === "cleaning" ? 25 : 0,
    humidity: service === "cleaning" ? 50 : 0,
    gas: 0,
    uv: service === "cleaning" ? 100 : 0,
    remainingSeconds: 0,
    currentSessionId: null,
    door: true,
    helmet: false,
    fuse: false,
    lastTelemetryAt: null,
    updatedAt: Timestamp.now()
  };
}

export async function ensureSeedData() {
  if (seedPromise) {
    return seedPromise;
  }

  seedPromise = (async () => {
    const machineRef = db.collection("machines").doc(DEFAULT_MACHINE_ID);
    const machineSnap = await machineRef.get();
    const machineDoc = machineSnap.exists ? (machineSnap.data() as Partial<MachineDoc>) : null;

    if (!machineSnap.exists) {
      await machineRef.set(buildMachineDoc());
    } else {
      await machineRef.set(
        {
          prices: {
            ...DEFAULT_PRICES,
            ...(machineDoc?.prices || {})
          },
          helmetTypes: {
            ...HELMET_TYPE_DEFAULTS,
            ...(machineDoc?.helmetTypes || {})
          },
          storingDurationSeconds:
            typeof machineDoc?.storingDurationSeconds === "number" ? machineDoc.storingDurationSeconds : DEFAULT_STORING_DURATION_SECONDS,
          overdueChargeCapPhp:
            typeof machineDoc?.overdueChargeCapPhp === "number" ? machineDoc.overdueChargeCapPhp : DEFAULT_OVERDUE_CHARGE_CAP_PHP,
          transactionLogRetentionDays:
            typeof machineDoc?.transactionLogRetentionDays === "number"
              ? Math.max(0, Math.round(machineDoc.transactionLogRetentionDays))
              : DEFAULT_TRANSACTION_LOG_RETENTION_DAYS,
          water: typeof machineDoc?.water === "number" ? (machineDoc.water > 0 ? 1 : 0) : 1,
          lastMachineTelemetryAt: machineDoc?.lastMachineTelemetryAt || Timestamp.now(),
          feedbackFormEnabled:
            typeof machineDoc?.feedbackFormEnabled === "boolean" ? machineDoc.feedbackFormEnabled : true,
          feedbackFormUrl:
            typeof machineDoc?.feedbackFormUrl === "string"
              ? machineDoc.feedbackFormUrl
              : typeof machineDoc?.feedbackQrImageUrl === "string"
                ? machineDoc.feedbackQrImageUrl
                : process.env.DEFAULT_FEEDBACK_FORM_URL || process.env.DEFAULT_FEEDBACK_QR_IMAGE_URL || null,
          feedbackQrImageUrl:
            typeof machineDoc?.feedbackQrImageUrl === "string"
              ? machineDoc.feedbackQrImageUrl
              : typeof machineDoc?.feedbackFormUrl === "string"
                ? machineDoc.feedbackFormUrl
                : process.env.DEFAULT_FEEDBACK_QR_IMAGE_URL || null,
          updatedAt: Timestamp.now()
        },
        { merge: true }
      );
    }

    for (const layout of LOCKER_LAYOUT) {
      const lockerRef = db.collection("lockers").doc(getLockerDocId(DEFAULT_MACHINE_ID, layout.service, layout.locker));
      const lockerSnap = await lockerRef.get();
      if (!lockerSnap.exists) {
        await lockerRef.set(buildLockerDoc(layout.service, layout.locker));
      }
    }

    const machineSettingsRef = db.collection("machine_settings").doc(DEFAULT_MACHINE_ID);
    const machineSettingsSnap = await machineSettingsRef.get();
    if (!machineSettingsSnap.exists) {
      await machineSettingsRef.set({
        durations: {
          cleaning: DEFAULT_CLEANING_DURATION_SECONDS,
          storing: DEFAULT_STORING_DURATION_SECONDS
        },
        updatedAt: Timestamp.now()
      });
    }
  })();

  await seedPromise;
}

export function getDefaultAdminCredentials() {
  const username = process.env.DEFAULT_ADMIN_USERNAME || "admin";
  const email = process.env.DEFAULT_ADMIN_EMAIL || `${username}@helmerry.local`;
  const password = process.env.DEFAULT_ADMIN_PASSWORD || "admin";
  const authPassword = process.env.DEFAULT_ADMIN_AUTH_PASSWORD || "admin000";

  return { username, email, password, authPassword };
}

export async function ensureDefaultAdmin(options?: { allowCreate?: boolean }) {
  if (!shouldAutoCreateDefaultAdmin() && !options?.allowCreate) {
    throw new Error("Default admin bootstrap is disabled for this environment");
  }

  const { username, email, password, authPassword } = getDefaultAdminCredentials();

  try {
    const existingUser = await adminAuth.getUserByEmail(email);
    await adminAuth.setCustomUserClaims(existingUser.uid, { admin: true });
    await db.collection("admin_profiles").doc(existingUser.uid).set(
      {
        username,
        email,
        updatedAt: Timestamp.now()
      },
      { merge: true }
    );
    await db.collection("admin_profiles").doc(username).set(
      {
        uid: existingUser.uid,
        username,
        email,
        passwordHash: await bcrypt.hash(password, 10),
        updatedAt: Timestamp.now()
      },
      { merge: true }
    );
    return existingUser;
  } catch (_error) {
    const user = await adminAuth.createUser({
      email,
      password: authPassword,
      displayName: username
    });

    await adminAuth.setCustomUserClaims(user.uid, { admin: true });
    await db.collection("admin_profiles").doc(user.uid).set({
      username,
      email,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    });
    await db.collection("admin_profiles").doc(username).set({
      uid: user.uid,
      username,
      email,
      passwordHash: await bcrypt.hash(password, 10),
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    });
    return user;
  }
}
