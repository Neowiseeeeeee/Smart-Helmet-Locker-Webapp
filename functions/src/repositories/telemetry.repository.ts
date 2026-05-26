import { db } from "../infrastructure/firebase/admin.js";

export function getDeviceEventsCollection() {
  return db.collection("device_events");
}

export function getPublicKioskViewsCollection() {
  return db.collection("public_kiosk_views");
}
