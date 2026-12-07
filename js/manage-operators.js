import { deleteApp, initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  deleteField,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auth, db } from "./firebase-config.js?v=operator-management-v6";
import { MANAGEMENT_TRANSLATIONS } from "./manage-operators-translations.js?v=operator-management-v8";
import { COUNTERS } from "./tasks-config.js?v=operator-management-v5";

const ADMIN_EMAIL = "admin@abansgroup.com";
const COUNTER_REFS = COUNTERS.map((counter) => doc(db, "counters", counter.id));

const languageSelect = document.querySelector("#management-language");
const loginForm = document.querySelector("#manager-login-form");
const loginButton = document.querySelector("#manager-login-button");
const loginPassword = document.querySelector("#manager-password");
const dashboard = document.querySelector("#manager-dashboard");
const managerIdentity = document.querySelector("#manager-identity");
const signOutButton = document.querySelector("#manager-signout-button");
const editDialog = document.querySelector("#operator-edit-dialog");
const editForm = document.querySelector("#operator-edit-form");
const editNameInput = document.querySelector("#edit-operator-name");
const editEmployeeIdInput = document.querySelector("#edit-operator-employee-id");
const saveOperatorButton = document.querySelector("#save-operator-button");
const cancelEditButton = document.querySelector("#cancel-operator-edit");
const createDialog = document.querySelector("#operator-create-dialog");
const createForm = document.querySelector("#operator-create-form");
const createNameInput = document.querySelector("#create-operator-name");
const createEmployeeIdInput = document.querySelector("#create-operator-employee-id");
const createEmailInput = document.querySelector("#create-operator-email");
const createPasswordInput = document.querySelector("#create-operator-password");
const createOperatorButton = document.querySelector("#create-operator-submit");
const addOperatorButton = document.querySelector("#add-operator-button");
const cancelCreateButton = document.querySelector("#cancel-operator-create");
const refreshButton = document.querySelector("#refresh-operators-button");
const operatorsList = document.querySelector("#operators-list");
const message = document.querySelector("#management-message");

let language = languageSelect.value;
let currentUser = null;
let operators = [];
let editingOperator = null;
let activeCounterByOperator = new Map();
let unsubscribeCounters = null;

function translate(key, values = {}) {
  const dictionary = MANAGEMENT_TRANSLATIONS[language] ?? MANAGEMENT_TRANSLATIONS.en;
  const text = dictionary[key] ?? MANAGEMENT_TRANSLATIONS.en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
  );
}

function showMessage(text, isError = false) {
  message.textContent = text;
  message.hidden = false;
  message.classList.toggle("is-success", !isError);
  message.setAttribute("role", isError ? "alert" : "status");
}

function showTranslatedMessage(key, values = {}, isError = false) {
  showMessage(translate(key, values), isError);
}

function applyLanguage() {
  document.documentElement.lang = language;
  document.title = translate("title");
  document.querySelectorAll("[data-management-i18n]").forEach((element) => {
    element.textContent = translate(element.dataset.managementI18n);
  });
  languageSelect.value = language;
  renderOperators();
}

function createText(tagName, className, text) {
  const element = document.createElement(tagName);
  element.className = className;
  element.textContent = text;
  return element;
}

function formatCreatedAt(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(date);
}

function normalizeEmployeeId(value) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

function normalizeName(value) {
  return value.trim().replace(/\s+/g, " ");
}

function createOperatorCard(operator) {
  const card = document.createElement("article");
  card.className = "operator-management-item";
  const details = document.createElement("div");
  details.className = "operator-management-details";
  details.append(
    createText("h3", "operator-management-name",
      operator.name || operator.email || translate("unnamedOperator")),
    createText("p", "operator-management-meta", `${translate("idLabel")}: ${operator.employeeId || "—"}`),
    createText("p", "operator-management-meta", `${translate("emailLabel")}: ${operator.email || "—"}`),
    createText(
      "p",
      "operator-management-meta",
      `${translate("currentCounter")}: ${
        (activeCounterByOperator.get(operator.uid) || [])
          .map((number) => translate("counterNumber", { number }))
          .join(", ") || translate("notAtCounter")
      }`
    ),
    createText(
      "p",
      "operator-management-meta",
      `${translate("status")}: ${translate(operator.status === "active" ? "active" : "inactive")}`
    )
  );
  if (operator.createdAt) {
    details.append(createText(
      "p",
      "operator-management-meta",
      `${translate("createdAt")}: ${formatCreatedAt(operator.createdAt)}`
    ));
  }

  const actions = document.createElement("div");
  actions.className = "operator-management-actions";
  const isManager = String(operator.email || "").toLowerCase() === ADMIN_EMAIL;
  const editButton = createText("button", "operator-secondary-button", translate("edit"));
  editButton.type = "button";
  editButton.disabled = isManager || operator.status !== "active";
  editButton.addEventListener("click", () => beginEdit(operator));
  actions.append(editButton);

  if (!isManager && operator.status === "active") {
    const removeButton = createText("button", "operator-danger-button", translate("remove"));
    removeButton.type = "button";
    removeButton.addEventListener("click", () => removeOperator(operator));
    actions.append(removeButton);
  }

  card.append(details, actions);
  return card;
}

function renderOperators() {
  operatorsList.replaceChildren();
  if (operators.length === 0) {
    operatorsList.append(createText("p", "operator-management-empty", translate("empty")));
    return;
  }
  operators.forEach((operator) => operatorsList.append(createOperatorCard(operator)));
}

function watchCounterAssignments() {
  unsubscribeCounters?.();
  unsubscribeCounters = onSnapshot(collection(db, "counters"), (snapshot) => {
    activeCounterByOperator = new Map();
    snapshot.docs.forEach((counterDoc) => {
      const data = counterDoc.data();
      const ownerUid = data.operatorUid;
      const counter = COUNTERS.find((item) => item.id === counterDoc.id);
      const lastSeenAt = data.activeSessionLastSeenAt?.toMillis?.() || 0;
      const sessionIsActive = Boolean(data.activeSessionId) &&
        Date.now() - lastSeenAt < 120_000;
      if (typeof ownerUid !== "string" || !counter || !sessionIsActive) return;
      const activeCounters = activeCounterByOperator.get(ownerUid) || [];
      activeCounters.push(counter.number);
      activeCounterByOperator.set(ownerUid, activeCounters);
    });
    renderOperators();
  }, (error) => {
    console.error("Could not watch operator counter assignments.", error);
    showTranslatedMessage("counterLoadError", { error: error.message }, true);
  });
}

async function loadOperators() {
  operatorsList.replaceChildren(createText("p", "operator-management-empty", translate("loading")));
  try {
    const snapshot = await getDocs(collection(db, "operators"));
    const revokedProfiles = snapshot.docs.filter((operatorDoc) =>
      ["inactive", "deleting"].includes(String(operatorDoc.data().status || ""))
    );
    const cleanupErrors = [];
    for (const operatorDoc of revokedProfiles) {
      try {
        await deleteDoc(operatorDoc.ref);
      } catch (error) {
        console.error(`Could not remove revoked operator profile ${operatorDoc.id}.`, error);
        cleanupErrors.push(error);
      }
    }

    operators = snapshot.docs.filter((operatorDoc) => {
      const status = operatorDoc.data().status;
      return status == null || status === "active";
    }).map((operatorDoc) => {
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
    renderOperators();
    if (cleanupErrors.length > 0) {
      showTranslatedMessage("cleanupError", { error: cleanupErrors[0].message }, true);
    }
  } catch (error) {
    console.error("Could not load operator accounts.", error);
    operators = [];
    operatorsList.replaceChildren(createText(
      "p",
      "operator-management-empty",
      translate("loadError", { error: error.message })
    ));
    showTranslatedMessage("loadError", { error: error.message }, true);
  }
}

function beginEdit(operator) {
  editingOperator = operator;
  editNameInput.value = operator.name;
  editEmployeeIdInput.value = operator.employeeId;
  editDialog.showModal();
  editNameInput.focus();
}

async function ensureUniqueEmployeeId(employeeId, excludedUid) {
  const snapshot = await getDocs(collection(db, "operators"));
  const normalizedId = normalizeEmployeeId(employeeId);
  const duplicate = snapshot.docs.some((operatorDoc) =>
    operatorDoc.id !== excludedUid &&
    normalizeEmployeeId(String(operatorDoc.data().employeeId || "")) === normalizedId
  );
  if (duplicate) throw new Error(translate("duplicateEmployeeId"));
}

async function createFirebaseOperator({ name, employeeId, email, password }) {
  const secondaryAppName = `operator-create-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const secondaryApp = initializeApp(auth.app.options, secondaryAppName);
  const secondaryAuth = getAuth(secondaryApp);
  let createdUser = null;
  let profileCreated = false;
  let cleanupWarning = null;

  try {
    const credential = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    createdUser = credential.user;
    await updateProfile(createdUser, { displayName: name });
    await setDoc(doc(db, "operators", createdUser.uid), {
      name,
      employeeId,
      email,
      status: "active",
      createdAt: serverTimestamp()
    });
    profileCreated = true;
  } catch (error) {
    if (createdUser) {
      try {
        await deleteUser(createdUser);
      } catch (cleanupError) {
        console.error("Could not remove the newly created Auth account after profile creation failed.", cleanupError);
        throw new Error(
          `${error.message} The Auth account was created but could not be removed: ${cleanupError.message}`
        );
      }
    }
    throw error;
  } finally {
    if (secondaryAuth.currentUser) {
      try {
        await signOut(secondaryAuth);
      } catch (error) {
        console.error("Could not sign out the temporary operator-creation Auth session.", error);
        cleanupWarning = error;
      }
    }
    try {
      await deleteApp(secondaryApp);
    } catch (error) {
      console.error("Could not close the temporary operator-creation Firebase app.", error);
      cleanupWarning = cleanupWarning || error;
    }
  }

  return profileCreated ? cleanupWarning : null;
}

function openCreateDialog() {
  createForm.reset();
  createDialog.showModal();
  createNameInput.focus();
}

async function handleCreateSubmit(event) {
  event.preventDefault();
  if (!currentUser) {
    showTranslatedMessage("signInFirst", {}, true);
    return;
  }

  const name = normalizeName(createNameInput.value);
  const employeeId = createEmployeeIdInput.value.trim();
  const email = createEmailInput.value.trim().toLowerCase();
  const password = createPasswordInput.value;
  if (!name || !employeeId || !email || !password) {
    showTranslatedMessage("missingFields", {}, true);
    return;
  }
  if (password.length < 8) {
    showTranslatedMessage("weakPassword", {}, true);
    return;
  }

  createOperatorButton.disabled = true;
  createOperatorButton.textContent = translate("creatingOperator");
  try {
    await ensureUniqueEmployeeId(employeeId, null);
    const cleanupWarning = await createFirebaseOperator({ name, employeeId, email, password });
    createDialog.close();
    createForm.reset();
    showTranslatedMessage(cleanupWarning ? "createCleanupWarning" : "createSuccess", {
      error: cleanupWarning?.message || ""
    }, Boolean(cleanupWarning));
    await loadOperators();
  } catch (error) {
    console.error("Could not create operator account.", error);
    if (error.code === "auth/email-already-in-use") {
      showTranslatedMessage("emailInUse", {}, true);
    } else if (error.code === "auth/weak-password") {
      showTranslatedMessage("weakPassword", {}, true);
    } else {
      showTranslatedMessage("operationError", { error: error.message }, true);
    }
  } finally {
    createOperatorButton.disabled = false;
    createOperatorButton.textContent = translate("createOperator");
  }
}

async function handleEditSubmit(event) {
  event.preventDefault();
  if (!currentUser || !editingOperator) {
    showTranslatedMessage("signInFirst", {}, true);
    return;
  }

  const name = normalizeName(editNameInput.value);
  const employeeId = editEmployeeIdInput.value.trim();
  if (!name || !employeeId) {
    showTranslatedMessage("missingFields", {}, true);
    return;
  }

  saveOperatorButton.disabled = true;
  try {
    if (normalizeEmployeeId(employeeId) !== normalizeEmployeeId(editingOperator.employeeId || "")) {
      await ensureUniqueEmployeeId(employeeId, editingOperator.uid);
    }
    const operatorRef = doc(db, "operators", editingOperator.uid);

    await runTransaction(db, async (transaction) => {
      const profileSnapshot = await transaction.get(operatorRef);
      if (!profileSnapshot.exists()) throw new Error(translate("missingOperator"));
      if (profileSnapshot.data().status && profileSnapshot.data().status !== "active") {
        throw new Error(translate("inactiveEdit"));
      }

      const counterSnapshotsInTransaction = await Promise.all(COUNTER_REFS.map((counterRef) =>
        transaction.get(counterRef)
      ));
      transaction.update(operatorRef, {
        name,
        employeeId,
        updatedAt: serverTimestamp()
      });

      counterSnapshotsInTransaction.forEach((counterSnapshot, index) => {
        if (counterSnapshot.exists() &&
            counterSnapshot.data().operatorUid === editingOperator.uid) {
          transaction.update(COUNTER_REFS[index], {
            operatorName: name,
            operatorNameKey: normalizeName(name).toLocaleLowerCase("en-US")
          });
        }
      });
    });

    editDialog.close();
    editingOperator = null;
    showTranslatedMessage("updateSuccess");
    await loadOperators();
  } catch (error) {
    console.error("Could not save operator details.", error);
    showTranslatedMessage("operationError", { error: error.message }, true);
  } finally {
    saveOperatorButton.disabled = false;
  }
}

async function revokeOperatorAccess(operator) {
  const servingSnapshot = await getDocs(query(
    collection(db, "queue"),
    where("status", "==", "serving")
  ));
  const servingCounters = new Set(servingSnapshot.docs.map((queueDoc) =>
    Number(queueDoc.data().assignedCounter)
  ));
  const profileRef = doc(db, "operators", operator.uid);

  await runTransaction(db, async (transaction) => {
    const profileSnapshot = await transaction.get(profileRef);
    if (!profileSnapshot.exists()) throw new Error(translate("missingOperator"));
    if (operator.uid === currentUser.uid ||
        String(profileSnapshot.data().email || "").toLowerCase() === ADMIN_EMAIL) {
      throw new Error(translate("cannotRevokeAdmin"));
    }

    const counterSnapshots = await Promise.all(COUNTER_REFS.map((counterRef) =>
      transaction.get(counterRef)
    ));
    const ownedCounters = counterSnapshots
      .map((counterSnapshot, index) => ({ counterSnapshot, counterRef: COUNTER_REFS[index] }))
      .filter(({ counterSnapshot }) => counterSnapshot.exists() &&
        counterSnapshot.data().operatorUid === operator.uid);

    if (ownedCounters.some(({ counterSnapshot }) => {
      const counter = counterSnapshot.data();
      return counter.status === "busy" || counter.currentToken != null ||
        servingCounters.has(Number(counter.counterNumber));
    })) {
      throw new Error(translate("busyDeleteError"));
    }

    const sessionEntries = ownedCounters
      .map(({ counterSnapshot, counterRef }) => {
        const sessionId = counterSnapshot.data().activeSessionId;
        return sessionId
          ? {
            counterRef,
            sessionRef: doc(db, "counters", counterRef.id, "sessions", sessionId)
          }
          : null;
      })
      .filter(Boolean);
    const sessionSnapshots = await Promise.all(sessionEntries.map(({ sessionRef }) =>
      transaction.get(sessionRef)
    ));

    transaction.update(profileRef, {
      status: "inactive",
      updatedAt: serverTimestamp()
    });

    ownedCounters.forEach(({ counterSnapshot, counterRef }) => {
      const counter = counterSnapshot.data();
      if (counter.activeSessionId) {
        const entryIndex = sessionEntries.findIndex((entry) => entry.counterRef.id === counterRef.id);
        const sessionSnapshot = sessionSnapshots[entryIndex];
        if (sessionSnapshot?.exists() && sessionSnapshot.data().status === "active") {
          transaction.update(sessionEntries[entryIndex].sessionRef, {
            status: "interrupted",
            endedAt: serverTimestamp()
          });
        }
      }
      transaction.update(counterRef, {
        operatorUid: deleteField(),
        operatorName: deleteField(),
        operatorNameKey: deleteField(),
        supportedTasks: [],
        status: "free",
        currentToken: null,
        currentTask: null,
        currentTaskId: null,
        activeSessionId: deleteField(),
        activeSessionLastSeenAt: deleteField()
      });
      transaction.delete(doc(db, "publicCounterAssignments", counterRef.id));
    });
  });
}

async function removeOperator(operator) {
  if (!window.confirm(translate("confirmDelete", { name: operator.name || operator.email }))) return;
  try {
    await revokeOperatorAccess(operator);
    try {
      await deleteDoc(doc(db, "operators", operator.uid));
    } catch (error) {
      console.error("Counter released, but the revoked operator profile could not be removed.", error);
      showTranslatedMessage("cleanupError", { error: error.message }, true);
      await loadOperators();
      return;
    }
    showTranslatedMessage("deleteSuccess");
    await loadOperators();
  } catch (error) {
    console.error("Could not revoke operator access.", error);
    showTranslatedMessage("operationError", { error: error.message }, true);
  }
}

function showSignIn() {
  unsubscribeCounters?.();
  unsubscribeCounters = null;
  activeCounterByOperator = new Map();
  currentUser = null;
  loginForm.hidden = false;
  dashboard.hidden = true;
}

async function showManager(user) {
  const email = String(user.email || "").toLowerCase();
  if (email !== ADMIN_EMAIL) {
    await signOut(auth);
    currentUser = null;
    loginForm.hidden = false;
    dashboard.hidden = true;
    showTranslatedMessage("adminOnly", {}, true);
    return;
  }
  currentUser = user;
  loginForm.hidden = true;
  dashboard.hidden = false;
  managerIdentity.textContent = user.email;
  watchCounterAssignments();
  await loadOperators();
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const password = loginPassword.value;
  if (!password) {
    showTranslatedMessage("missingFields", {}, true);
    return;
  }
  loginButton.disabled = true;
  loginButton.querySelector("span").textContent = translate("signingIn");
  try {
    await signInWithEmailAndPassword(auth, ADMIN_EMAIL, password);
    loginPassword.value = "";
    message.hidden = true;
  } catch (error) {
    console.error("Administrator sign-in failed.", error);
    showTranslatedMessage("loginError", { error: error.message }, true);
  } finally {
    loginButton.disabled = false;
    loginButton.querySelector("span").textContent = translate("signIn");
  }
});

signOutButton.addEventListener("click", async () => {
  try {
    await signOut(auth);
    loginPassword.value = "";
    editDialog.close();
    editingOperator = null;
    message.hidden = true;
    showSignIn();
  } catch (error) {
    console.error("Could not sign out the administrator.", error);
    showTranslatedMessage("operationError", { error: error.message }, true);
  }
});

editForm.addEventListener("submit", handleEditSubmit);
createForm.addEventListener("submit", handleCreateSubmit);
addOperatorButton.addEventListener("click", openCreateDialog);
cancelCreateButton.addEventListener("click", () => {
  createDialog.close();
  createForm.reset();
});
cancelEditButton.addEventListener("click", () => {
  editDialog.close();
  editingOperator = null;
});
refreshButton.addEventListener("click", loadOperators);
languageSelect.addEventListener("change", () => {
  language = languageSelect.value;
  applyLanguage();
});

onAuthStateChanged(auth, (user) => {
  if (!user) {
    showSignIn();
    return;
  }
  void showManager(user);
});

applyLanguage();
