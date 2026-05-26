import { db } from "../infrastructure/firebase/admin.js";
import { DEFAULT_MACHINE_ID, getLockerDocId, type ServiceType } from "../domain/layout.js";

export function getLockersCollection() {
  return db.collection("lockers");
}

export function getLockerRef(service: ServiceType, locker: number, machineId = DEFAULT_MACHINE_ID) {
  return getLockersCollection().doc(getLockerDocId(machineId, service, locker));
}
