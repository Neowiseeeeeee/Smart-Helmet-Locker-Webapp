import { db } from "../infrastructure/firebase/admin.js";
import { DEFAULT_MACHINE_ID } from "../domain/layout.js";

export function getMachinesCollection() {
  return db.collection("machines");
}

export function getDefaultMachineRef() {
  return getMachinesCollection().doc(DEFAULT_MACHINE_ID);
}
