import {
  signInWithEmailAndPassword,
  signOut as firebaseSignOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auth, db } from "./firebase-config.js?v=operator-auth";
import { COUNTERS, TASKS, getTaskName } from "./tasks-config.js?v=multilingual";
import { OPERATOR_TRANSLATIONS } from "./operator-translations.js?v=operator-auth";

const loginPanel = document.querySelector("#operator-login");
const dashboard = document.querySelector("#operator-dashboard");
const loginForm = document.querySelector("#operator-login-form");
const loginButton = document.querySelector("#login-button");
const loginError = document.querySelector("#login-error");
const operatorEmailInput = document.querySelector("#operator-email");
const operatorPasswordInput = document.querySelector("#operator-password");
const counterSelect = document.querySelector("#counter-select");
const loginTaskSelection = document.querySelector("#login-task-selection");
const loginTaskHint = document.querySelector("#login-task-hint");
const loginTaskOptions = document.querySelector("#login-task-options");
const loginTaskCount = document.querySelector("#login-task-count");
const languageSelects = [
  document.querySelector("#language-select"),
  document.querySelector("#dashboard-language-select")
];
const taskBadges = document.querySelector("#task-badges");
const taskCount = document.querySelector("#operator-task-count");
const counterStatus = document.querySelector("#counter-status");
const servingCard = document.querySelector("#serving-card");
const waitingList = document.querySelector("#waiting-list");
const waitingCount = document.querySelector("#waiting-count");
const callNextButton = document.querySelector("#call-next-button");
const completeButton = document.querySelector("#complete-button");
const seedButton = document.querySelector("#seed-button");
const notification = document.querySelector("#operator-alert");
const signOutButton = document.querySelector("#operator-logout");
const historyLink = document.querySelector("#operator-history-link");

const SESSION_LEASE_MS = 120_000;
const SESSION_HEARTBEAT_MS = 30_000;
let currentLanguage = languageSelects[0].value;
let operator;
let selectedCounter;
let counterData;
let waitingTokens = [];
let waitingLoadError;
let unsubscribeCounter;
let unsubscribeWaiting;
let unsubscribeOperatorProfile;
let notificationTimeout;
let heartbeatInterval;
let taskSelectionRequest = 0;
let loginTaskMode = "choose";
let loginSavedTasks = [];

function translate(key, values = {}) {
  const dictionary = OPERATOR_TRANSLATIONS[currentLanguage] ?? OPERATOR_TRANSLATIONS.en;
  const message = dictionary[key] ?? OPERATOR_TRANSLATIONS.en[key] ?? key;
  return message.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
  );
}

function showNotification(key, values = {}, kind = "info") {
  window.clearTimeout(notificationTimeout);
  notification.textContent = translate(key, values);
  notification.dataset.kind = kind;
  notification.hidden = false;
  notificationTimeout = window.setTimeout(() => {
    notification.hidden = true;
  }, 5000);
}

function getFirestoreErrorMessage(error) {
  return error.code === "failed-precondition" ||
    error.message.toLowerCase().includes("requires an index")
    ? translate("indexRequired")
    : error.message;
}

function getAuthErrorMessage(error) {
  if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found",
    "auth/invalid-email"].includes(error.code)) {
    return translate("invalidCredentials");
  }
  if (error.code === "permission-denied") {
    return translate("profilePermissionDenied");
  }
  return error.message;
}

function getCounterConfig(counterNumber) {
  return COUNTERS.find((counter) => counter.number === counterNumber);
}

function normalizeName(name) {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function getSelectedLoginTasks() {
  return [...loginTaskOptions.querySelectorAll('input[type="checkbox"]:checked')]
    .map((input) => input.value);
}

function renderLoginTaskSelection(selectedTasks = getSelectedLoginTasks()) {
  const counter = getCounterConfig(Number(counterSelect.value));
  loginTaskSelection.hidden = !counter;
  if (!counter) return;

  const selected = new Set(
    loginTaskMode === "assigned" ? loginSavedTasks : selectedTasks
  );
  loginTaskOptions.replaceChildren();
  TASKS.forEach((task) => {
    const label = document.createElement("label");
    label.className = "operator-task-option";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = task.id;
    checkbox.checked = selected.has(task.id);
    checkbox.disabled = loginTaskMode !== "choose";
    const name = createText("span", "", getTaskName(task.id, currentLanguage));
    label.append(checkbox, name);
    loginTaskOptions.append(label);
  });

  if (loginTaskMode === "assigned") {
    loginTaskHint.textContent = translate("counterOwnedByAccount");
  } else {
    loginTaskHint.textContent = translate("chooseFourTasks");
  }
  loginTaskCount.textContent = translate("selectedTasks", { count: selected.size });
}

async function refreshLoginTaskSelection() {
  const counter = getCounterConfig(Number(counterSelect.value));
  const request = ++taskSelectionRequest;
  const previouslySelected = getSelectedLoginTasks();
  loginTaskMode = "choose";
  loginSavedTasks = [];
  renderLoginTaskSelection(previouslySelected);
  if (!counter) return;

  try {
    const snapshot = await getDoc(doc(db, "publicCounterAssignments", counter.id));
    if (request !== taskSelectionRequest) return;
    const data = snapshot.exists() ? snapshot.data() : {};
    if (snapshot.exists()) {
      loginSavedTasks = Array.isArray(data.supportedTasks) ? data.supportedTasks : [];
      loginTaskMode = "assigned";
    }
    renderLoginTaskSelection(previouslySelected);
  } catch (error) {
    if (request !== taskSelectionRequest) return;
    console.error("Could not load counter service assignments.", error);
    loginError.textContent = translate("loginError", { error: error.message });
    loginError.hidden = false;
  }
}

function createText(tagName, className, text) {
  const element = document.createElement(tagName);
  element.className = className;
  element.textContent = text;
  return element;
}

function renderTasks() {
  if (!selectedCounter) return;
  taskCount.textContent = translate("assignedTasks", {
    count: selectedCounter.supportedTasks.length
  });
  taskBadges.replaceChildren();
  selectedCounter.supportedTasks.forEach((taskId) => {
    taskBadges.append(createText("span", "task-badge", getTaskName(taskId, currentLanguage)));
  });
}

function renderCounter() {
  const loaded = Boolean(counterData);
  const isBusy = counterData?.status === "busy";
  const ownsSession = counterData?.operatorUid === operator?.uid &&
    counterData?.activeSessionId === operator?.sessionId;
  counterStatus.className = `status-pill ${loaded ? (isBusy ? "status-busy" : "status-free") : "status-loading"}`;
  counterStatus.querySelector(".status-text").textContent = translate(
    loaded ? (isBusy ? "statusBusy" : "statusFree") : "connecting"
  );
  callNextButton.disabled = !loaded || !ownsSession || isBusy;
  completeButton.disabled = !loaded || !ownsSession || !isBusy || counterData?.currentToken == null;

  servingCard.replaceChildren();
  if (!isBusy || counterData?.currentToken == null) {
    servingCard.append(
      createText("p", "empty-state-title", translate("emptyServing")),
      createText("p", "muted", translate("emptyServingHint"))
    );
    return;
  }

  const taskName = counterData.currentTaskId
    ? getTaskName(counterData.currentTaskId, currentLanguage)
    : counterData.currentTask || translate("task");
  servingCard.append(
    createText("p", "token-label", translate("tokenNumber")),
    createText("p", "token-number", String(counterData.currentToken)),
    createText("p", "serving-task", taskName)
  );
}

function renderWaitingTokens() {
  waitingCount.textContent = waitingLoadError
    ? translate("waitingUnavailable")
    : translate("waitingCount", { count: waitingTokens.length });
  waitingList.replaceChildren();

  if (waitingLoadError) {
    waitingList.append(createText("p", "list-empty", translate("waitingLoadFailure", {
      error: getFirestoreErrorMessage(waitingLoadError)
    })));
    return;
  }

  if (waitingTokens.length === 0) {
    waitingList.append(createText("p", "list-empty", translate("noWaiting")));
    return;
  }

  waitingTokens.forEach((token) => {
    const row = document.createElement("div");
    row.className = "waiting-item";
    row.append(
      createText("span", "waiting-token", translate("queueToken", { token: token.tokenNumber })),
      createText("span", "waiting-task", getTaskName(token.taskId, currentLanguage))
    );
    waitingList.append(row);
  });
}

function renderDashboard() {
  if (!operator || !selectedCounter) return;

  document.querySelector("#operator-name-label").textContent = operator.name;
  document.querySelector("#operator-greeting").textContent = translate("welcome", { name: operator.name });
  document.querySelector("#operator-counter-chip").textContent = translate("counterOption", {
    number: selectedCounter.number
  });
  historyLink.href = `history.html?counter=${selectedCounter.number}`;
  document.querySelector("#operator-counter-number").textContent = String(selectedCounter.number).padStart(2, "0");
  document.querySelector("#operator-provider-summary").textContent = operator.name;
  document.querySelector("#operator-waiting-count").textContent = waitingLoadError
    ? "—"
    : String(waitingTokens.length);

  const isBusy = counterData?.status === "busy" && counterData.currentToken != null;
  document.querySelector("#operator-serving-number").textContent = isBusy
    ? String(counterData.currentToken)
    : "—";
  document.querySelector("#operator-serving-description").textContent = isBusy
    ? (counterData.currentTaskId
      ? getTaskName(counterData.currentTaskId, currentLanguage)
      : counterData.currentTask || translate("task"))
    : translate("noCustomer");
  document.querySelector("#operator-counter-status").textContent = !counterData
    ? translate("connecting")
    : counterData.operatorUid !== operator.uid ||
      counterData.activeSessionId !== operator.sessionId
      ? translate("sessionLost")
    : isBusy
      ? translate("servingStatus", { token: counterData.currentToken })
      : translate("ready", { number: selectedCounter.number });

  renderTasks();
  renderCounter();
  renderWaitingTokens();
}

function applyLanguage() {
  document.documentElement.lang = currentLanguage;
  document.title = translate("pageTitle");
  document.querySelectorAll("[data-operator-i18n]").forEach((element) => {
    element.textContent = translate(element.dataset.operatorI18n);
  });
  document.querySelectorAll("[data-counter-number]").forEach((option) => {
    option.textContent = translate("counterOption", { number: option.dataset.counterNumber });
  });

  const emptyOption = counterSelect.querySelector('option[value=""]');
  emptyOption.textContent = translate("selectCounter");
  operatorEmailInput.placeholder = translate("emailPlaceholder");
  operatorPasswordInput.placeholder = translate("passwordPlaceholder");
  counterSelect.setAttribute("aria-label", translate("counterNumber"));
  languageSelects.forEach((select) => {
    select.value = currentLanguage;
    select.setAttribute("aria-label", translate("language"));
  });

  renderLoginTaskSelection();
  window.clearTimeout(notificationTimeout);
  notification.hidden = true;
  if (operator) renderDashboard();
}

function subscribeToSelectedCounter() {
  unsubscribeCounter?.();
  unsubscribeWaiting?.();
  unsubscribeOperatorProfile?.();

  const counter = selectedCounter;
  counterData = undefined;
  waitingTokens = [];
  waitingLoadError = undefined;
  renderDashboard();

  const counterRef = doc(db, "counters", counter.id);
  unsubscribeOperatorProfile = onSnapshot(
    doc(db, "operators", operator.uid),
    (snapshot) => {
      if (snapshot.exists() &&
          (!snapshot.data().status || snapshot.data().status === "active")) return;
      void leaveRevokedOperatorSession();
    },
    (error) => {
      console.error("Could not monitor operator access status.", error);
      showNotification("profilePermissionDenied", {}, "error");
    }
  );

  unsubscribeCounter = onSnapshot(counterRef, (snapshot) => {
    if (!snapshot.exists()) {
      showNotification("missingCounter", { counter: counter.number }, "error");
      return;
    }
    counterData = snapshot.data();
    if (Array.isArray(counterData.supportedTasks)) {
      selectedCounter = { ...selectedCounter, supportedTasks: counterData.supportedTasks };
    }
    if (counterData.operatorUid !== operator?.uid ||
        counterData.activeSessionId !== operator?.sessionId) {
      showNotification("sessionLost", {}, "error");
    }
    renderDashboard();
  }, (error) => {
    console.error("Could not load counter status.", error);
    showNotification("counterLoadFailure", { error: error.message }, "error");
  });

  const waitingQuery = query(
    collection(db, "queue"),
    where("status", "==", "waiting"),
    orderBy("tokenNumber", "asc")
  );
  unsubscribeWaiting = onSnapshot(waitingQuery, (snapshot) => {
    const supportedTasks = new Set(selectedCounter.supportedTasks);
    waitingTokens = snapshot.docs
      .map((queueDoc) => ({ id: queueDoc.id, ...queueDoc.data() }))
      .filter((token) => supportedTasks.has(token.taskId));
    waitingLoadError = undefined;
    renderDashboard();
  }, (error) => {
    console.error("Could not load the waiting queue.", error);
    waitingLoadError = error;
    renderDashboard();
    showNotification("waitingLoadFailure", {
      error: getFirestoreErrorMessage(error)
    }, "error");
  });
}

async function leaveRevokedOperatorSession() {
  window.clearInterval(heartbeatInterval);
  unsubscribeCounter?.();
  unsubscribeWaiting?.();
  unsubscribeOperatorProfile?.();
  try {
    await firebaseSignOut(auth);
  } catch (error) {
    console.error("Could not sign out an operator whose app access was revoked.", error);
  }
  operator = undefined;
  selectedCounter = undefined;
  counterData = undefined;
  waitingTokens = [];
  loginPanel.hidden = false;
  dashboard.hidden = true;
  loginError.textContent = translate("operatorUnavailable");
  loginError.hidden = false;
}

async function callNextCustomer() {
  const counter = selectedCounter;
  const activeOperator = operator;
  if (!counter || !counterData || !activeOperator) return;

  callNextButton.disabled = true;
  try {
    const waitingQuery = query(
      collection(db, "queue"),
      where("status", "==", "waiting"),
      orderBy("tokenNumber", "asc")
    );
    const waitingSnapshot = await getDocs(waitingQuery);
    const eligibleCandidates = waitingSnapshot.docs.filter((queueDoc) =>
      counter.supportedTasks.includes(queueDoc.data().taskId)
    );

    for (const candidate of eligibleCandidates) {
      const queueRef = doc(db, "queue", candidate.id);
      const counterRef = doc(db, "counters", counter.id);
      const sessionRef = doc(db, "counters", counter.id, "sessions", activeOperator.sessionId);
      const result = await runTransaction(db, async (transaction) => {
        const [freshCounter, freshToken, freshSession] = await Promise.all([
          transaction.get(counterRef),
          transaction.get(queueRef),
          transaction.get(sessionRef)
        ]);

        if (!freshCounter.exists()) {
          throw new Error(translate("missingCounter", { counter: counter.number }));
        }
        if (freshCounter.data().operatorUid !== activeOperator.uid ||
            freshCounter.data().activeSessionId !== activeOperator.sessionId ||
            !freshSession.exists() || freshSession.data().status !== "active") {
          throw new Error(translate("sessionLost"));
        }
        if (freshCounter.data().status === "busy") return "counter-busy";
        if (!freshToken.exists()) return "stale";

        const token = freshToken.data();
        if (token.status !== "waiting" || !counter.supportedTasks.includes(token.taskId)) {
          return "stale";
        }

        transaction.update(queueRef, {
          status: "serving",
          assignedCounter: counter.number,
          calledAt: serverTimestamp()
        });
        transaction.update(counterRef, {
          status: "busy",
          currentToken: token.tokenNumber,
          currentTask: token.taskName || getTaskName(token.taskId),
          currentTaskId: token.taskId
        });
        transaction.update(sessionRef, { calledTokens: arrayUnion(token.tokenNumber) });
        return "claimed";
      });

      if (result === "claimed") {
        showNotification("callSuccess", {
          token: candidate.data().tokenNumber,
          counter: counter.number
        });
        return;
      }
      if (result === "counter-busy") {
        showNotification("alreadyBusy", {}, "error");
        return;
      }
    }

    showNotification("noEligible");
  } catch (error) {
    console.error("Unable to call the next customer.", error);
    showNotification("callFailure", { error: getFirestoreErrorMessage(error) }, "error");
  } finally {
    if (selectedCounter?.id === counter.id) {
      callNextButton.disabled = !counterData || counterData.status === "busy" ||
        counterData.operatorUid !== operator?.uid ||
        counterData.activeSessionId !== operator?.sessionId;
    }
  }
}

async function completeCurrentCustomer() {
  if (!counterData || counterData.currentToken == null || !selectedCounter || !operator) return;

  const counter = selectedCounter;
  const activeOperator = operator;
  const tokenNumber = counterData.currentToken;
  completeButton.disabled = true;

  try {
    const matchingTokens = await getDocs(query(
      collection(db, "queue"),
      where("tokenNumber", "==", tokenNumber)
    ));
    if (matchingTokens.size !== 1) {
      throw new Error(translate("expectedToken", {
        token: tokenNumber,
        count: matchingTokens.size
      }));
    }
    const queueRef = matchingTokens.docs[0].ref;
    const counterRef = doc(db, "counters", counter.id);
    const sessionRef = doc(db, "counters", counter.id, "sessions", activeOperator.sessionId);

    await runTransaction(db, async (transaction) => {
      const [freshCounter, freshToken, freshSession] = await Promise.all([
        transaction.get(counterRef),
        transaction.get(queueRef),
        transaction.get(sessionRef)
      ]);

      if (!freshCounter.exists() || !freshToken.exists() || !freshSession.exists()) {
        throw new Error(translate("completeMissing"));
      }
      const currentCounter = freshCounter.data();
      const token = freshToken.data();
      if (currentCounter.operatorUid !== activeOperator.uid ||
          currentCounter.activeSessionId !== activeOperator.sessionId ||
          freshSession.data().status !== "active") {
        throw new Error(translate("sessionLost"));
      }
      if (currentCounter.status !== "busy" || currentCounter.currentToken !== tokenNumber ||
          token.status !== "serving" || token.assignedCounter !== counter.number) {
        throw new Error(translate("staleCompletion"));
      }

      transaction.update(queueRef, { status: "completed" });
      transaction.update(counterRef, {
        status: "free",
        currentToken: null,
        currentTask: null,
        currentTaskId: null
      });
      transaction.update(sessionRef, { completedTokens: arrayUnion(tokenNumber) });
    });
    showNotification("completeSuccess", { token: tokenNumber, counter: counter.number });
  } catch (error) {
    console.error("Unable to complete the current customer.", error);
    showNotification("completeFailure", { error: error.message }, "error");
  } finally {
    if (selectedCounter?.id === counter.id) {
      completeButton.disabled = counterData?.status !== "busy" || counterData?.currentToken == null ||
        counterData?.operatorUid !== operator?.uid ||
        counterData?.activeSessionId !== operator?.sessionId;
    }
  }
}

async function seedWaitingToken() {
  if (!selectedCounter) return;
  const counter = selectedCounter;
  const taskId = counter.supportedTasks[0];
  seedButton.disabled = true;
  try {
    const sequenceRef = doc(db, "system", "queueSequence");
    const queueRef = doc(collection(db, "queue"));
    let tokenNumber;

    await runTransaction(db, async (transaction) => {
      const sequenceSnapshot = await transaction.get(sequenceRef);
      tokenNumber = sequenceSnapshot.exists() ? sequenceSnapshot.data().nextTokenNumber : 1;
      transaction.set(sequenceRef, { nextTokenNumber: tokenNumber + 1 });
      transaction.set(queueRef, {
        tokenNumber,
        taskId,
        taskName: getTaskName(taskId),
        status: "waiting",
        assignedCounter: null,
        customerId: null,
        createdAt: serverTimestamp(),
        calledAt: null
      });
    });

    showNotification("dummySuccess", {
      token: tokenNumber,
      task: getTaskName(taskId, currentLanguage)
    });
  } catch (error) {
    console.error("Unable to create a dummy queue token.", error);
    showNotification("dummyFailure", { error: error.message }, "error");
  } finally {
    seedButton.disabled = false;
  }
}

async function openDashboard(event) {
  event.preventDefault();
  loginError.hidden = true;

  const email = operatorEmailInput.value.trim().toLowerCase();
  const password = operatorPasswordInput.value;
  const counterNumber = Number(counterSelect.value);
  const counter = getCounterConfig(counterNumber);
  if (!email || !password || !counter) {
    loginError.textContent = translate("loginRequired");
    loginError.hidden = false;
    return;
  }
  if (loginTaskMode !== "assigned" && getSelectedLoginTasks().length !== 4) {
    loginError.textContent = translate("selectExactlyFour");
    loginError.hidden = false;
    return;
  }

  loginButton.disabled = true;
  loginError.textContent = translate("loginConnecting");
  loginError.hidden = false;
  try {
    const credential = await signInWithEmailAndPassword(auth, email, password);
    const profileSnapshot = await getDoc(doc(db, "operators", credential.user.uid));
    if (!profileSnapshot.exists()) {
      await firebaseSignOut(auth);
      throw new Error(translate("missingOperatorProfile"));
    }
    const profile = profileSnapshot.data();
    if (profile.status && profile.status !== "active") {
      await firebaseSignOut(auth);
      throw new Error(translate("operatorUnavailable"));
    }
    if (typeof profile.name !== "string" || typeof profile.employeeId !== "string") {
      throw new Error(translate("missingOperatorProfile"));
    }
    const nameKey = normalizeName(profile.name);

    const counterRef = doc(db, "counters", counter.id);
    const sessionId = doc(collection(db, "queue")).id;
    const sessionRef = doc(db, "counters", counter.id, "sessions", sessionId);
    const publicAssignmentRef = doc(db, "publicCounterAssignments", counter.id);
    const requestedTasks = getSelectedLoginTasks();
    const result = await runTransaction(db, async (transaction) => {
      const counterSnapshot = await transaction.get(counterRef);
      const existing = counterSnapshot.exists()
        ? counterSnapshot.data()
        : {
          counterNumber: counter.number,
          supportedTasks: counter.supportedTasks,
          status: "free",
          currentToken: null,
          currentTask: null,
          currentTaskId: null
        };
      const ownerUid = existing.operatorUid || "";
      const legacyOwnerKey = existing.operatorNameKey || "";
      if (ownerUid && ownerUid !== credential.user.uid) {
        return { status: "reserved", ownerName: existing.operatorName || "" };
      }
      if (!ownerUid && legacyOwnerKey &&
          (legacyOwnerKey !== nameKey || existing.operatorName !== profile.name)) {
        return { status: "reserved", ownerName: existing.operatorName || "" };
      }

      const isFirstAssignment = !ownerUid && !legacyOwnerKey;
      const tasks = isFirstAssignment ? requestedTasks : existing.supportedTasks;
      if (!Array.isArray(tasks) || tasks.length !== 4 ||
          new Set(tasks).size !== 4 || tasks.some((taskId) => !TASKS.some((task) => task.id === taskId))) {
        return { status: "invalid-tasks" };
      }

      let staleSessionSnapshot;
      let staleSessionRef;
      if (existing.activeSessionId) {
        const lastSeen = existing.activeSessionLastSeenAt?.toMillis?.() ?? 0;
        if (Date.now() - lastSeen < SESSION_LEASE_MS) {
          return { status: "active" };
        }
        staleSessionRef = doc(db, "counters", counter.id, "sessions", existing.activeSessionId);
        staleSessionSnapshot = await transaction.get(staleSessionRef);
      }

      const assignedName = existing.operatorName || profile.name;
      if (staleSessionSnapshot?.exists() && staleSessionSnapshot.data().status === "active") {
        transaction.update(staleSessionRef, {
          status: "interrupted",
          endedAt: Timestamp.now()
        });
      }
      transaction.set(sessionRef, {
        counterNumber: counter.number,
        providerName: assignedName,
        supportedTasks: tasks,
        status: "active",
        startedAt: serverTimestamp(),
        endedAt: null,
        calledTokens: [],
        completedTokens: []
      });
      transaction.set(counterRef, {
        ...existing,
        operatorUid: credential.user.uid,
        operatorName: assignedName,
        operatorNameKey: existing.operatorNameKey || nameKey,
        supportedTasks: tasks,
        activeSessionId: sessionId,
        activeSessionLastSeenAt: serverTimestamp()
      });
      transaction.set(publicAssignmentRef, {
        counterNumber: counter.number,
        supportedTasks: tasks
      });
      return { status: "started", sessionId, name: assignedName, tasks };
    });

    if (result.status === "reserved") {
      loginError.textContent = translate("counterReserved", {
        counter: counter.number,
        name: result.ownerName
      });
      return;
    }
    if (result.status === "active") {
      loginError.textContent = translate("counterSessionActive");
      return;
    }
    if (result.status !== "started") {
      loginError.textContent = translate("selectExactlyFour");
      return;
    }

    operator = { name: result.name, nameKey, sessionId: result.sessionId };
    operator.uid = credential.user.uid;
    operator.email = profile.email;
    operator.employeeId = profile.employeeId;
    selectedCounter = { ...counter, supportedTasks: result.tasks };
    operatorPasswordInput.value = "";
    loginPanel.hidden = true;
    dashboard.hidden = false;
    loginError.hidden = true;
    subscribeToSelectedCounter();
    window.clearInterval(heartbeatInterval);
    heartbeatInterval = window.setInterval(renewSessionLease, SESSION_HEARTBEAT_MS);
  } catch (error) {
    console.error("The operator dashboard could not connect to Firestore.", error);
    loginError.textContent = translate("loginError", { error: getAuthErrorMessage(error) });
  } finally {
    loginButton.disabled = false;
  }
}

async function renewSessionLease() {
  if (!operator || !selectedCounter) return;
  const counter = selectedCounter;
  const sessionId = operator.sessionId;
  try {
    const stillOwner = await runTransaction(db, async (transaction) => {
      const counterRef = doc(db, "counters", counter.id);
      const snapshot = await transaction.get(counterRef);
      if (!snapshot.exists() || snapshot.data().operatorUid !== operator.uid ||
          snapshot.data().activeSessionId !== sessionId) return false;
      transaction.update(counterRef, { activeSessionLastSeenAt: serverTimestamp() });
      return true;
    });
    if (!stillOwner) {
      window.clearInterval(heartbeatInterval);
      showNotification("sessionLost", {}, "error");
    }
  } catch (error) {
    console.error("Could not renew the operator session.", error);
    showNotification("counterLoadFailure", { error: error.message }, "error");
  }
}

async function signOutOperator() {
  if (!operator || !selectedCounter) return;
  if (counterData?.status === "busy" && counterData.currentToken != null) {
    showNotification("finishBeforeSignOut", {}, "error");
    return;
  }

  const activeOperator = operator;
  const counter = selectedCounter;
  signOutButton.disabled = true;
  try {
    const counterRef = doc(db, "counters", counter.id);
    const sessionRef = doc(db, "counters", counter.id, "sessions", activeOperator.sessionId);
    await runTransaction(db, async (transaction) => {
      const [counterSnapshot, sessionSnapshot] = await Promise.all([
        transaction.get(counterRef),
        transaction.get(sessionRef)
      ]);
      if (!counterSnapshot.exists() || !sessionSnapshot.exists() ||
          counterSnapshot.data().operatorUid !== activeOperator.uid ||
          counterSnapshot.data().activeSessionId !== activeOperator.sessionId ||
          sessionSnapshot.data().status !== "active") {
        throw new Error(translate("sessionLost"));
      }
      const data = counterSnapshot.data();
      if (data.status === "busy" || data.currentToken != null) {
        throw new Error(translate("finishBeforeSignOut"));
      }

      transaction.update(sessionRef, {
        status: "completed",
        endedAt: Timestamp.now()
      });
      transaction.update(counterRef, {
        status: "free",
        currentToken: null,
        currentTask: null,
        currentTaskId: null,
        activeSessionId: deleteField(),
        activeSessionLastSeenAt: deleteField()
      });
    });
    window.clearInterval(heartbeatInterval);
    unsubscribeCounter?.();
    unsubscribeWaiting?.();
    unsubscribeOperatorProfile?.();
    window.location.assign(`history.html?counter=${counter.number}&signedOut=1`);
  } catch (error) {
    console.error("Could not save the operator session history.", error);
    showNotification("signOutFailure", { error: error.message }, "error");
  } finally {
    signOutButton.disabled = false;
  }
}

loginForm.addEventListener("submit", openDashboard);
signOutButton.addEventListener("click", signOutOperator);
counterSelect.addEventListener("change", refreshLoginTaskSelection);
loginTaskOptions.addEventListener("change", () => renderLoginTaskSelection());
callNextButton.addEventListener("click", callNextCustomer);
completeButton.addEventListener("click", completeCurrentCustomer);
seedButton.addEventListener("click", seedWaitingToken);
languageSelects.forEach((select) => {
  select.addEventListener("change", () => {
    currentLanguage = select.value;
    applyLanguage();
  });
});

applyLanguage();
