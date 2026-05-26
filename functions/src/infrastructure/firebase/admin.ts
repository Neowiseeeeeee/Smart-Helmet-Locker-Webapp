import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue as FirebaseFieldValue, Timestamp, getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { DEFAULT_PROJECT_ID } from "../../domain/layout.js";
import { JsonFieldValue, JsonFirestore } from "../json/jsonFirestore.js";

const app =
  getApps()[0] ||
  initializeApp({
    projectId: DEFAULT_PROJECT_ID
  });

const useJsonStorage = (process.env.HELMERRY_STORAGE_DRIVER || "").trim().toLowerCase() === "json";
const jsonFirestore = useJsonStorage ? new JsonFirestore() : null;

function createJsonAdminAuth() {
  return {
    async getUserByEmail(email: string) {
      throw new Error(`No Firebase Auth user exists for ${email}`);
    },
    async createUser(input: { email?: string; displayName?: string }) {
      return {
        uid: `admin:${(input.displayName || input.email || "admin").toLowerCase()}`,
        email: input.email,
        displayName: input.displayName
      };
    },
    async setCustomUserClaims() {
      return undefined;
    }
  };
}

export const db = (jsonFirestore || getFirestore(app)) as unknown as FirebaseFirestore.Firestore;
export const adminAuth = (useJsonStorage ? createJsonAdminAuth() : getAuth(app)) as unknown as ReturnType<typeof getAuth>;
export const FieldValue = (useJsonStorage ? JsonFieldValue : FirebaseFieldValue) as typeof FirebaseFieldValue;
export { Timestamp };

export function isJsonStorageEnabled() {
  return useJsonStorage;
}

export function getJsonFirestore() {
  return jsonFirestore;
}
