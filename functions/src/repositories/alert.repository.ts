import { db } from "../infrastructure/firebase/admin.js";

export function getAlertsCollection() {
  return db.collection("alerts");
}

export function getAlertRef(id: string) {
  return getAlertsCollection().doc(id);
}
