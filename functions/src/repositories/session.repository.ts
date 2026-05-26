import { db } from "../infrastructure/firebase/admin.js";

export function getSessionsCollection() {
  return db.collection("sessions");
}

export function getSessionRef(sessionId: string) {
  return getSessionsCollection().doc(sessionId);
}
