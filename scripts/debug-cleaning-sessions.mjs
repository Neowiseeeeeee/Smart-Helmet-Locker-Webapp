import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const app = getApps()[0] || initializeApp({ projectId: "helmerry-e57b1" });
const db = getFirestore(app);

const MACHINE_ID = "helmerry-main";
const statuses = ["pending_payment", "awaiting_start", "occupied", "cleaning", "ready", "retrieval_open"];

async function dump(service, locker) {
  const snap = await db
    .collection("sessions")
    .where("machineId", "==", MACHINE_ID)
    .where("service", "==", service)
    .where("locker", "==", locker)
    .where("status", "in", statuses)
    .orderBy("createdAt", "desc")
    .limit(30)
    .get();

  console.log(`SERVICE=${service} LOCKER=${locker} COUNT=${snap.size}`);
  for (const doc of snap.docs) {
    const session = doc.data();
    const pinHash = session.pinHash;
    console.log(
      JSON.stringify({
        id: doc.id,
        status: session.status,
        serviceMode: session.serviceMode,
        amountDue: session.amountDue,
        amountPaid: session.amountPaid,
        recurringChargeAmount: session.recurringChargeAmount ?? null,
        resumeStatus: session.resumeStatus ?? null,
        phone: session.phone ?? null,
        pinHashType: pinHash === null ? "null" : String(pinHash).startsWith("$2") ? "bcrypt" : "plain",
        pinHashLen: pinHash ? String(pinHash).length : 0,
        createdAt: session.createdAt?.toDate?.().toISOString?.() ?? null,
        paidAt: session.paidAt?.toDate?.().toISOString?.() ?? null,
        startedAt: session.startedAt?.toDate?.().toISOString?.() ?? null,
        readyAt: session.readyAt?.toDate?.().toISOString?.() ?? null,
      })
    );
  }
}

await dump("cleaning", 1);
await dump("cleaning", 2);
