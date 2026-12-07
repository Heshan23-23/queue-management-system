import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

initializeApp();

const auth = getAuth();
const db = getFirestore();
const ADMIN_EMAIL = "admin@abansgroup.com";
const DEMO_CUTOFF = Date.parse("2026-12-08T00:00:00Z");

function assertDemoActive() {
  if (Date.now() >= DEMO_CUTOFF) {
    throw new HttpsError("failed-precondition", "Demo access has expired.");
  }
}

function assertAdmin(request) {
  assertDemoActive();
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Sign in with the administrator account.");
  }
  const email = String(request.auth.token.email || "").toLowerCase();
  if (email !== ADMIN_EMAIL) {
    throw new HttpsError("permission-denied", "The administrator account is required.");
  }
}

function requireText(value, field, maximumLength) {
  if (typeof value !== "string") {
    throw new HttpsError("invalid-argument", `${field} is required.`);
  }
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized || normalized.length > maximumLength) {
    throw new HttpsError("invalid-argument", `${field} must be 1-${maximumLength} characters.`);
  }
  return normalized;
}

function normalizeEmail(value) {
  const email = requireText(value, "Email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpsError("invalid-argument", "Enter a valid email address.");
  }
  return email;
}

function normalizeEmployeeId(value) {
  return requireText(value, "Employee ID", 40).toLocaleLowerCase("en-US");
}

async function assertUniqueEmployeeId(employeeId, excludedUid = "") {
  const operators = await db.collection("operators").get();
  const duplicate = operators.docs.find((operatorDoc) =>
    operatorDoc.id !== excludedUid &&
    String(operatorDoc.data().employeeId || "").trim().toLocaleLowerCase("en-US") === employeeId
  );
  if (duplicate) {
    throw new HttpsError("already-exists", "That employee ID is already in use.");
  }
}

async function getAuthUserOrNull(uid) {
  try {
    return await auth.getUser(uid);
  } catch (error) {
    if (error.code === "auth/user-not-found") return null;
    throw error;
  }
}

function assertNoServingCustomers(counters, servingTokens) {
  const counterNumbers = new Set(counters.map((counterDoc) =>
    Number(counterDoc.data().counterNumber)
  ));
  const busyCounter = counters.find((counterDoc) => {
    const data = counterDoc.data();
    return data.status === "busy" || data.currentToken != null;
  });
  if (busyCounter || servingTokens.some((tokenDoc) =>
    counterNumbers.has(Number(tokenDoc.data().assignedCounter))
  )) {
    throw new HttpsError(
      "failed-precondition",
      "This operator is serving a customer. Complete the call before deleting the account."
    );
  }
}

export const listOperators = onCall(async (request) => {
  assertAdmin(request);
  try {
    const snapshot = await db.collection("operators").get();
    const operators = snapshot.docs.map((operatorDoc) => {
      const data = operatorDoc.data();
      return {
        uid: operatorDoc.id,
        name: String(data.name || ""),
        employeeId: String(data.employeeId || ""),
        email: String(data.email || ""),
        status: String(data.status || "active"),
        createdAt: data.createdAt?.toDate?.().toISOString() || null
      };
    }).sort((left, right) => left.name.localeCompare(right.name));
    return { operators };
  } catch (error) {
    console.error("Could not list operator profiles.", error);
    throw new HttpsError("internal", `Could not load operators: ${error.message}`);
  }
});

export const updateOperator = onCall(async (request) => {
  assertAdmin(request);
  const uid = requireText(request.data?.uid, "Operator ID", 128);
  const name = requireText(request.data?.name, "Name", 60);
  const employeeId = requireText(request.data?.employeeId, "Employee ID", 40);
  const normalizedEmployeeId = normalizeEmployeeId(employeeId);
  const email = normalizeEmail(request.data?.email);
  const profileRef = db.collection("operators").doc(uid);
  const profileSnapshot = await profileRef.get();
  if (!profileSnapshot.exists) {
    throw new HttpsError("not-found", "Operator profile not found.");
  }
  if (profileSnapshot.data().status === "deleting") {
    throw new HttpsError("failed-precondition", "This account is pending deletion.");
  }

  await assertUniqueEmployeeId(normalizedEmployeeId, uid);
  const user = await getAuthUserOrNull(uid);
  if (!user) {
    throw new HttpsError("not-found", "Firebase Authentication account not found.");
  }

  const oldEmail = String(user.email || "").toLowerCase();
  const emailChanged = oldEmail !== email;
  if (uid === request.auth.uid && emailChanged) {
    throw new HttpsError(
      "failed-precondition",
      "The administrator email cannot be changed here."
    );
  }
  if (email === ADMIN_EMAIL && oldEmail !== ADMIN_EMAIL) {
    throw new HttpsError(
      "failed-precondition",
      "The administrator email is reserved for the administrator account."
    );
  }

  let authUpdated = false;
  try {
    const authUpdates = { displayName: name };
    if (emailChanged) {
      authUpdates.email = email;
      authUpdates.emailVerified = false;
    }
    await auth.updateUser(uid, authUpdates);
    authUpdated = true;
    if (emailChanged) await auth.revokeRefreshTokens(uid);

    const counters = await db.collection("counters")
      .where("operatorUid", "==", uid)
      .get();
    const batch = db.batch();
    batch.update(profileRef, {
      name,
      employeeId,
      email,
      updatedAt: FieldValue.serverTimestamp()
    });
    counters.docs.forEach((counterDoc) => {
      batch.update(counterDoc.ref, {
        operatorName: name,
        operatorNameKey: name.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US")
      });
    });
    await batch.commit();
    return { uid, name, employeeId, email, emailChanged };
  } catch (error) {
    let rollbackError;
    if (authUpdated) {
      try {
        await auth.updateUser(uid, {
          displayName: user.displayName || "",
          email: user.email,
          emailVerified: user.emailVerified
        });
      } catch (failure) {
        rollbackError = failure;
        console.error("Could not roll back the operator Auth update.", failure);
      }
    }
    console.error("Could not update the operator account.", error);
    if (rollbackError) {
      throw new HttpsError(
        "internal",
        `Operator update failed and Auth rollback also failed: ${error.message}; ${rollbackError.message}`
      );
    }
    if (error instanceof HttpsError) throw error;
    throw new HttpsError("internal", `Could not update operator: ${error.message}`);
  }
});

export const deleteOperator = onCall(async (request) => {
  assertAdmin(request);
  const uid = requireText(request.data?.uid, "Operator ID", 128);
  if (uid === request.auth.uid) {
    throw new HttpsError("failed-precondition", "The administrator account cannot be deleted here.");
  }

  const profileRef = db.collection("operators").doc(uid);
  const profileSnapshot = await profileRef.get();
  if (!profileSnapshot.exists) {
    throw new HttpsError("not-found", "Operator profile not found.");
  }
  if (String(profileSnapshot.data().email || "").toLowerCase() === ADMIN_EMAIL) {
    throw new HttpsError("failed-precondition", "The administrator account cannot be deleted.");
  }

  const user = await getAuthUserOrNull(uid);
  if (String(user?.email || "").toLowerCase() === ADMIN_EMAIL) {
    throw new HttpsError("failed-precondition", "The administrator account cannot be deleted.");
  }

  const countersQuery = db.collection("counters").where("operatorUid", "==", uid);
  const servingQuery = db.collection("queue").where("status", "==", "serving");
  try {
    await db.runTransaction(async (transaction) => {
      const [currentProfile, counterSnapshot, servingSnapshot] = await Promise.all([
        transaction.get(profileRef),
        transaction.get(countersQuery),
        transaction.get(servingQuery)
      ]);
      if (!currentProfile.exists) {
        throw new HttpsError("not-found", "Operator profile not found.");
      }
      const ownedCounters = counterSnapshot.docs;
      assertNoServingCustomers(ownedCounters, servingSnapshot.docs);
      if (currentProfile.data().status !== "deleting") {
        transaction.update(profileRef, {
          status: "deleting",
          updatedAt: FieldValue.serverTimestamp()
        });
      }
    });

    try {
      const [currentCounters, currentServing] = await Promise.all([
        countersQuery.get(),
        servingQuery.get()
      ]);
      assertNoServingCustomers(currentCounters.docs, currentServing.docs);
    } catch (error) {
      await profileRef.update({
        status: "active",
        updatedAt: FieldValue.serverTimestamp()
      });
      throw error;
    }

    const currentUser = await getAuthUserOrNull(uid);
    if (currentUser && !currentUser.disabled) {
      try {
        await auth.updateUser(uid, { disabled: true });
        await auth.revokeRefreshTokens(uid);
      } catch (error) {
        try {
          await auth.updateUser(uid, { disabled: false });
          await profileRef.update({
            status: "active",
            updatedAt: FieldValue.serverTimestamp()
          });
        } catch (rollbackError) {
          console.error("Could not restore the operator after deletion setup failed.", rollbackError);
          throw new HttpsError(
            "internal",
            `Operator removal could not start and account restoration failed: ${rollbackError.message}`
          );
        }
        throw error;
      }
    }

    const [ownedCounters, servingTokens] = await Promise.all([
      countersQuery.get(),
      servingQuery.get()
    ]);
    assertNoServingCustomers(ownedCounters.docs, servingTokens.docs);

    const batch = db.batch();
    ownedCounters.docs.forEach((counterDoc) => {
      const counter = counterDoc.data();
      if (counter.activeSessionId) {
        batch.set(
          counterDoc.ref.collection("sessions").doc(counter.activeSessionId),
          {
            status: "interrupted",
            endedAt: FieldValue.serverTimestamp()
          },
          { merge: true }
        );
      }
      batch.update(counterDoc.ref, {
        operatorUid: FieldValue.delete(),
        operatorName: FieldValue.delete(),
        operatorNameKey: FieldValue.delete(),
        supportedTasks: [],
        status: "free",
        currentToken: null,
        currentTask: null,
        currentTaskId: null,
        activeSessionId: FieldValue.delete(),
        activeSessionLastSeenAt: FieldValue.delete()
      });
      batch.delete(db.collection("publicCounterAssignments").doc(counterDoc.id));
    });
    await batch.commit();

    if (currentUser) await auth.deleteUser(uid);
    await profileRef.delete();
    return { uid };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error("Operator removal did not finish.", error);
    throw new HttpsError(
      "internal",
      `Operator removal is incomplete; access remains blocked. Retry Delete to finish. ${error.message}`
    );
  }
});
