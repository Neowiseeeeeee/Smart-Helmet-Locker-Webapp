import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { Timestamp } from "firebase-admin/firestore";
import { getDefaultAdminCredentials } from "../../lib/seed.js";
import {
  getAdminProfilesCollection,
  getAdminSessionsCollection,
  type AdminProfileRecord,
  type AdminSessionRecord
} from "../../repositories/admin.repository.js";

export interface AdminRequest extends Request {
  adminUser?: {
    uid: string;
    email?: string;
    username?: string;
    sessionId?: string;
  };
}

const ADMIN_SESSION_TTL_HOURS = Math.max(1, Number(process.env.ADMIN_SESSION_TTL_HOURS || 12));
const ADMIN_SESSION_TTL_MS = ADMIN_SESSION_TTL_HOURS * 60 * 60 * 1000;
const ADMIN_SESSION_COOKIE = "helmerry_admin_session";
const SUPERADMIN_USERNAME = process.env.SUPERADMIN_USERNAME || "Superadmin";
const SUPERADMIN_PASSWORD = process.env.SUPERADMIN_PASSWORD || "654321";
const SUPERADMIN_EMAIL = process.env.SUPERADMIN_EMAIL || "superadmin@helmerry.local";

function normalizeUsername(username: string) {
  return username.trim().toLowerCase();
}

function extractBearerToken(request: Request) {
  const header = request.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return null;
  }

  return header.slice("Bearer ".length).trim();
}

function parseCookies(request: Request) {
  const raw = request.headers.cookie || "";
  return raw.split(";").reduce<Record<string, string>>((cookies, part) => {
    const separatorIndex = part.indexOf("=");
    if (separatorIndex <= 0) {
      return cookies;
    }

    const key = part.slice(0, separatorIndex).trim();
    const value = part.slice(separatorIndex + 1).trim();
    if (!key) {
      return cookies;
    }

    cookies[key] = decodeURIComponent(value);
    return cookies;
  }, {});
}

function extractCookieToken(request: Request) {
  return parseCookies(request)[ADMIN_SESSION_COOKIE] || null;
}

function getSessionToken(request: Request) {
  return extractBearerToken(request) || extractCookieToken(request);
}

function shouldUseSecureCookie(request: Request) {
  const origin = typeof request.headers.origin === "string" ? request.headers.origin : "";
  return origin.startsWith("https://");
}

function appendCookie(response: Response, value: string, expiresAt: Date, secure: boolean) {
  const parts = [
    `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Expires=${expiresAt.toUTCString()}`
  ];

  if (secure) {
    parts.push("Secure");
  }

  response.append("Set-Cookie", parts.join("; "));
}

export function attachAdminSessionCookie(request: Request, response: Response, token: string, expiresAtIso: string) {
  appendCookie(response, token, new Date(expiresAtIso), shouldUseSecureCookie(request));
}

export function clearAdminSessionCookie(request: Request, response: Response) {
  appendCookie(response, "", new Date(0), shouldUseSecureCookie(request));
}

function hashSessionToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function createSessionToken() {
  return randomBytes(32).toString("base64url");
}

function normalizeAdminProfile(data: Partial<AdminProfileRecord> | null | undefined, fallbackUsername?: string) {
  const username = normalizeUsername(data?.username || fallbackUsername || "");
  if (!username || !data?.email) {
    return null;
  }

  return {
    uid: data.uid || `admin:${username}`,
    username,
    email: data.email.trim().toLowerCase(),
    passwordHash: data.passwordHash || "",
    createdAt: data.createdAt,
    updatedAt: data.updatedAt
  } satisfies AdminProfileRecord;
}

async function getAdminProfileByUsername(username: string): Promise<AdminProfileRecord | null> {
  const normalized = normalizeUsername(username);
  const directSnap = await getAdminProfilesCollection().doc(normalized).get();
  const directProfile = normalizeAdminProfile(directSnap.data() as Partial<AdminProfileRecord> | undefined, normalized);
  if (directProfile?.passwordHash) {
    return directProfile;
  }

  const querySnap = await getAdminProfilesCollection().where("username", "==", normalized).limit(5).get();
  for (const doc of querySnap.docs) {
    const profile = normalizeAdminProfile(doc.data() as Partial<AdminProfileRecord>, normalized);
    if (profile?.passwordHash) {
      return profile;
    }
  }

  return null;
}

async function getAdminProfileByUid(uid: string): Promise<AdminProfileRecord | null> {
  const directSnap = await getAdminProfilesCollection().doc(uid).get();
  const directData = directSnap.data() as Partial<AdminProfileRecord> | undefined;
  const directProfile = normalizeAdminProfile(directData);
  if (directProfile?.passwordHash) {
    return directProfile;
  }

  if (directData?.username) {
    const linkedProfile = await getAdminProfileByUsername(directData.username);
    if (linkedProfile?.uid === uid) {
      return linkedProfile;
    }
  }

  const querySnap = await getAdminProfilesCollection().where("uid", "==", uid).limit(5).get();
  for (const doc of querySnap.docs) {
    const profile = normalizeAdminProfile(doc.data() as Partial<AdminProfileRecord>);
    if (profile?.passwordHash) {
      return profile;
    }
  }

  return null;
}

async function countAdminProfiles() {
  const snap = await getAdminProfilesCollection().limit(20).get();
  return snap.docs.reduce((count, doc) => {
    const data = doc.data() as Partial<AdminProfileRecord>;
    return data.passwordHash ? count + 1 : count;
  }, 0);
}

async function bootstrapDefaultAdmin(username: string, password: string): Promise<AdminProfileRecord | null> {
  const credentials = getDefaultAdminCredentials();
  const normalized = normalizeUsername(username);

  if (normalized !== normalizeUsername(credentials.username) || password !== credentials.password) {
    return null;
  }

  if ((await countAdminProfiles()) > 0) {
    return null;
  }

  const now = Timestamp.now();
  const profile: AdminProfileRecord = {
    uid: `admin:${normalized}`,
    username: normalized,
    email: credentials.email.trim().toLowerCase(),
    passwordHash: await bcrypt.hash(credentials.password, 10),
    createdAt: now,
    updatedAt: now
  };

  await getAdminProfilesCollection().doc(normalized).set(profile, { merge: true });
  return profile;
}

async function bootstrapSuperAdmin(username: string, password: string): Promise<AdminProfileRecord | null> {
  const normalized = normalizeUsername(username);
  if (normalized !== normalizeUsername(SUPERADMIN_USERNAME) || password !== SUPERADMIN_PASSWORD) {
    return null;
  }

  const now = Timestamp.now();
  const profile: AdminProfileRecord = {
    uid: `admin:${normalized}`,
    username: normalized,
    email: SUPERADMIN_EMAIL.trim().toLowerCase(),
    passwordHash: await bcrypt.hash(SUPERADMIN_PASSWORD, 10),
    createdAt: now,
    updatedAt: now
  };

  await getAdminProfilesCollection().doc(normalized).set(profile, { merge: true });
  return profile;
}

async function createAdminSession(profile: AdminProfileRecord) {
  const token = createSessionToken();
  const sessionId = hashSessionToken(token);
  const now = Timestamp.now();
  const expiresAt = Timestamp.fromMillis(Date.now() + ADMIN_SESSION_TTL_MS);
  const session: AdminSessionRecord = {
    uid: profile.uid,
    username: profile.username,
    email: profile.email,
    createdAt: now,
    expiresAt,
    revokedAt: null
  };

  await getAdminSessionsCollection().doc(sessionId).set(session);

  return {
    token,
    username: profile.username,
    expiresAt: expiresAt.toDate().toISOString()
  };
}

async function getAdminSession(token: string) {
  const sessionId = hashSessionToken(token);
  const sessionSnap = await getAdminSessionsCollection().doc(sessionId).get();
  if (!sessionSnap.exists) {
    return null;
  }

  const session = sessionSnap.data() as AdminSessionRecord;
  if (session.revokedAt || session.expiresAt.toMillis() <= Date.now()) {
    return null;
  }

  return {
    sessionId,
    ...session
  };
}

export async function loginAdminWithPassword(username: string, password: string) {
  const normalized = normalizeUsername(username);
  let profile = await getAdminProfileByUsername(normalized);

  if (!profile) {
    profile = await bootstrapSuperAdmin(normalized, password);
  }

  if (!profile) {
    profile = await bootstrapDefaultAdmin(normalized, password);
  }

  if (!profile || !profile.passwordHash) {
    throw new Error("Invalid username or password");
  }

  const passwordMatches = await bcrypt.compare(password, profile.passwordHash);
  if (!passwordMatches) {
    throw new Error("Invalid username or password");
  }

  await getAdminProfilesCollection().doc(profile.username).set(
    {
      uid: profile.uid,
      username: profile.username,
      email: profile.email,
      updatedAt: Timestamp.now()
    },
    { merge: true }
  );

  return createAdminSession(profile);
}

export async function verifySuperAdminKioskUnlock(username: string, password: string) {
  const normalized = normalizeUsername(username);
  if (normalized !== normalizeUsername(SUPERADMIN_USERNAME)) {
    throw new Error("Invalid super admin credentials");
  }

  let profile = await getAdminProfileByUsername(normalized);
  if (!profile) {
    profile = await bootstrapSuperAdmin(normalized, password);
  }

  if (!profile?.passwordHash) {
    throw new Error("Invalid super admin credentials");
  }

  const passwordMatches = await bcrypt.compare(password, profile.passwordHash);
  if (!passwordMatches) {
    throw new Error("Invalid super admin credentials");
  }

  return {
    username: profile.username
  };
}

export async function updateAdminPasswordWithUid(uid: string, currentPassword: string, newPassword: string) {
  const profile = await getAdminProfileByUid(uid);
  if (!profile?.username || !profile.passwordHash || !profile.email) {
    throw new Error("Admin profile not found");
  }

  const currentMatches = await bcrypt.compare(currentPassword, profile.passwordHash);
  if (!currentMatches) {
    throw new Error("Current password is incorrect");
  }

  await getAdminProfilesCollection().doc(profile.username).set(
    {
      uid: profile.uid,
      username: profile.username,
      email: profile.email,
      passwordHash: await bcrypt.hash(newPassword, 10),
      updatedAt: Timestamp.now()
    },
    { merge: true }
  );
}

export async function updateAdminUsernameWithUid(uid: string, nextUsername: string) {
  const normalizedNextUsername = normalizeUsername(nextUsername);
  if (!normalizedNextUsername) {
    throw new Error("Username is required");
  }

  const profile = await getAdminProfileByUid(uid);
  if (!profile?.username || !profile.passwordHash || !profile.email) {
    throw new Error("Admin profile not found");
  }

  if (profile.username === normalizedNextUsername) {
    return normalizedNextUsername;
  }

  const existingProfile = await getAdminProfileByUsername(normalizedNextUsername);
  if (existingProfile && existingProfile.uid !== uid) {
    throw new Error("Username is already in use");
  }

  const now = Timestamp.now();
  await getAdminProfilesCollection().doc(normalizedNextUsername).set(
    {
      uid: profile.uid,
      username: normalizedNextUsername,
      email: profile.email,
      passwordHash: profile.passwordHash,
      createdAt: profile.createdAt || now,
      updatedAt: now
    },
    { merge: true }
  );

  if (profile.username !== normalizedNextUsername) {
    await getAdminProfilesCollection().doc(profile.username).delete();
  }

  const sessionsSnap = await getAdminSessionsCollection().where("uid", "==", uid).limit(100).get();
  await Promise.all(
    sessionsSnap.docs.map((doc) =>
      doc.ref.set(
        {
          username: normalizedNextUsername,
          updatedAt: now
        },
        { merge: true }
      )
    )
  );

  return normalizedNextUsername;
}

export async function revokeAdminSessionById(sessionId: string) {
  await getAdminSessionsCollection().doc(sessionId).set(
    {
      revokedAt: Timestamp.now()
    },
    { merge: true }
  );
}

export async function requireAdmin(request: AdminRequest, response: Response, next: NextFunction) {
  const token = getSessionToken(request);
  if (!token) {
    response.status(401).json({ message: "Missing admin session" });
    return;
  }

  try {
    const session = await getAdminSession(token);
    if (!session) {
      clearAdminSessionCookie(request, response);
      response.status(401).json({ message: "Invalid admin session" });
      return;
    }

    if (extractCookieToken(request) !== token) {
      attachAdminSessionCookie(request, response, token, session.expiresAt.toDate().toISOString());
    }

    request.adminUser = {
      uid: session.uid,
      email: session.email,
      username: session.username,
      sessionId: session.sessionId
    };
    next();
  } catch (_error) {
    clearAdminSessionCookie(request, response);
    response.status(401).json({ message: "Invalid admin session" });
  }
}
