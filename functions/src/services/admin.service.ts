import {
  createHelmetType,
  endAdminLockerSession,
  getAdminAccountData,
  getAdminCompletedTransactionLogsData,
  getAdminCompletedTransactionLogsExportData,
  getAdminAnalyticsData,
  getAdminDashboardData,
  getAdminMaintenanceData,
  getAdminOperationsData,
  getAdminReportsData,
  getAdminUsersData,
  logAdminAction,
  openAllLockers,
  openLocker,
  resetCompletedTransactionLogs,
  setLockerEnabled,
  updateAdminContactInfo,
  updateFeedbackFormSettings,
  updateOverdueChargeCap,
  updateOverdueChargePerCycle,
  updateRetrievalGracePeriod,
  updateStoringDuration,
  updateTransactionLogRetentionDays,
  updateHelmetTypeDuration,
  updatePrice
} from "../lib/state.js";
import type { HelmetTypeId, PricingService, ServiceType } from "../domain/layout.js";

type CompletedTransactionLogsQuery = {
  page: number;
  pageSize: number;
  mode: "all" | "storing" | "cleaning" | "drying";
  phone?: string;
  lockerId?: number;
  from?: string;
  to?: string;
};

type CompletedTransactionLogsExportQuery = Omit<CompletedTransactionLogsQuery, "page" | "pageSize">;

export async function getDashboard() {
  return getAdminDashboardData();
}

export async function getAnalytics() {
  return getAdminAnalyticsData();
}

export async function getOperations() {
  return getAdminOperationsData();
}

export async function getMaintenance() {
  return getAdminMaintenanceData();
}

export async function getUsers() {
  return getAdminUsersData();
}

export async function getContacts() {
  return getAdminUsersData();
}

export async function getReports() {
  return getAdminReportsData();
}

export async function getAccount() {
  return getAdminAccountData();
}

export async function getCompletedTransactionLogs(query: CompletedTransactionLogsQuery) {
  return getAdminCompletedTransactionLogsData(query);
}

export async function getCompletedTransactionLogsExport(query: CompletedTransactionLogsExportQuery) {
  return getAdminCompletedTransactionLogsExportData(query);
}

export async function resetTransactionLogs(adminUid: string) {
  return resetCompletedTransactionLogs(adminUid);
}

export async function createAdminLog(adminUid: string, action: string, target: string) {
  return logAdminAction(adminUid, action, target);
}

export async function setAdminLockerEnabled(service: ServiceType, locker: number, enabled: boolean, adminUid: string) {
  return setLockerEnabled(service, locker, enabled, adminUid);
}

export async function openAdminLocker(service: ServiceType, locker: number, adminUid: string) {
  return openLocker(service, locker, adminUid);
}

export async function openEveryLocker(adminUid: string) {
  return openAllLockers(adminUid);
}

export async function updateAdminPrice(service: PricingService, price: number, adminUid: string) {
  return updatePrice(service, price, adminUid);
}

export async function updateAdminHelmetDuration(
  helmetType: HelmetTypeId,
  updates: {
    name?: string;
    dryingSeconds?: number;
    dryingStage1Seconds?: number;
    dryingStage2Seconds?: number;
    dryingStage3Seconds?: number;
    cleaningSeconds?: number;
    cleaningPrice?: number;
    enabled?: boolean;
  },
  adminUid: string
) {
  return updateHelmetTypeDuration(helmetType, updates, adminUid);
}

export async function createAdminHelmetType(
  input: {
    id?: string;
    name: string;
    dryingSeconds: number;
    dryingStage1Seconds?: number;
    dryingStage2Seconds?: number;
    dryingStage3Seconds?: number;
    cleaningSeconds: number;
    cleaningPrice: number;
    enabled?: boolean;
  },
  adminUid: string
) {
  return createHelmetType(input, adminUid);
}

export async function updateAdminStoringDuration(minutes: number, adminUid: string) {
  return updateStoringDuration(minutes, adminUid);
}

export async function updateAdminFeedbackForm(enabled: boolean, qrImageUrl: string | null | undefined, adminUid: string) {
  return updateFeedbackFormSettings({ enabled, qrImageUrl }, adminUid);
}

export async function updateAdminOverdueChargeCap(amount: number, adminUid: string) {
  return updateOverdueChargeCap(amount, adminUid);
}

export async function updateAdminOverdueChargePerCycle(amount: number, adminUid: string) {
  return updateOverdueChargePerCycle(amount, adminUid);
}

export async function updateAdminRetrievalGracePeriod(seconds: number, adminUid: string) {
  return updateRetrievalGracePeriod(seconds, adminUid);
}

export async function updateAdminTransactionLogRetentionDays(days: number, adminUid: string) {
  return updateTransactionLogRetentionDays(days, adminUid);
}

export async function updateAdminContactProfile(
  input: { contactName?: string; contactPhone?: string },
  adminUid: string
) {
  return updateAdminContactInfo(input, adminUid);
}

export async function endAdminSession(service: ServiceType, locker: number, adminUid: string) {
  return endAdminLockerSession(service, locker, adminUid);
}
