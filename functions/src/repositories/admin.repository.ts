import { db } from "../infrastructure/firebase/admin.js";

export type AdminProfileRecord = {
  uid: string;
  username: string;
  email: string;
  passwordHash: string;
  createdAt?: FirebaseFirestore.Timestamp;
  updatedAt?: FirebaseFirestore.Timestamp;
};

export type AdminSessionRecord = {
  uid: string;
  username: string;
  email: string;
  createdAt: FirebaseFirestore.Timestamp;
  expiresAt: FirebaseFirestore.Timestamp;
  revokedAt: FirebaseFirestore.Timestamp | null;
};

export function getAdminProfilesCollection() {
  return db.collection("admin_profiles");
}

export function getAdminSessionsCollection() {
  return db.collection("admin_sessions");
}
