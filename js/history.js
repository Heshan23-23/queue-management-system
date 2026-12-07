import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auth, db } from "./firebase-config.js?v=operator-auth";
import { TASKS, getTaskName } from "./tasks-config.js?v=multilingual";
import { OPERATOR_TRANSLATIONS } from "./operator-translations.js?v=counter-release-v1";

const languageSelect = document.querySelector("#history-language-select");
const counterSelect = document.querySelector("#history-counter-select");
const historyStatus = document.querySelector("#history-status");
const historyList = document.querySelector("#history-list");
const authPanel = document.querySelector("#history-auth-panel");
const authForm = document.querySelector("#history-auth-form");
const authEmail = document.querySelector("#history-email");
const authPassword = document.querySelector("#history-password");
const authError = document.querySelector("#history-auth-error");
const signInButton = document.querySelector("#history-sign-in-button");
const COUNTER_NUMBERS = [1, 2, 3, 4];
const DATE_LOCALES = { en: "en-LK", si: "si-LK", ta: "ta-LK" };
const signOutAfterLoad = new URLSearchParams(window.location.search).get("signedOut") === "1";

let language = languageSelect.value;
let sessions = [];
let historyError;
let historyReady = false;
let currentUser;
let authStateResolved = false;

function translate(key, values = {}) {
  const dictionary = OPERATOR_TRANSLATIONS[language] ?? OPERATOR_TRANSLATIONS.en;
  const message = dictionary[key] ?? OPERATOR_TRANSLATIONS.en[key] ?? key;
  return message.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
  );
}

function createText(tagName, className, text) {
  const element = document.createElement(tagName);
  element.className = className;
  element.textContent = text;
  return element;
}

function formatDate(value, options) {
  const date = value?.toDate?.();
  return date ? new Intl.DateTimeFormat(DATE_LOCALES[language], options).format(date) : "—";
}

function getDateKey(value) {
  const date = value?.toDate?.();
  if (!date) return translate("sessionInterrupted");
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")].join("-");
}

function createSessionCard(session) {
  const card = document.createElement("article");
  card.className = "operator-history-card";

  const heading = document.createElement("div");
  heading.className = "operator-history-card-heading";
  heading.append(
    createText("h3", "operator-history-provider", session.providerName || "—"),
    createText(
      "span",
      `operator-history-status-badge${session.status === "interrupted" ? " is-interrupted" : ""}`,
      translate(session.status === "interrupted" ? "sessionInterrupted" : "sessionEnded")
    )
  );

  const times = document.createElement("div");
  times.className = "operator-history-times";
  times.append(
    createText("p", "", `${translate("sessionStarted")}: ${formatDate(session.startedAt, {
      dateStyle: "medium",
      timeStyle: "short"
    })}`),
    createText("p", "", `${translate("sessionEnded")}: ${formatDate(session.endedAt, {
      dateStyle: "medium",
      timeStyle: "short"
    })}`)
  );

  const tasks = document.createElement("div");
  tasks.className = "operator-history-tasks";
  tasks.append(createText("strong", "", `${translate("servicesHandled")}:`));
  (Array.isArray(session.supportedTasks) ? session.supportedTasks : []).forEach((taskId) => {
    if (TASKS.some((task) => task.id === taskId)) {
      tasks.append(createText("span", "task-badge", getTaskName(taskId, language)));
    }
  });

  const tokenSummary = document.createElement("div");
  tokenSummary.className = "operator-history-token-summary";
  const calledTokens = Array.isArray(session.calledTokens) ? session.calledTokens : [];
  const completedTokens = Array.isArray(session.completedTokens) ? session.completedTokens : [];
  tokenSummary.append(
    createText("p", "", `${translate("tokensCalled")}: ${calledTokens.join(", ") || translate("noTokensRecorded")}`),
    createText("p", "", `${translate("tokensCompleted")}: ${completedTokens.join(", ") || translate("noTokensRecorded")}`)
  );

  card.append(heading, times, tasks, tokenSummary);
  return card;
}

function renderHistory() {
  historyList.replaceChildren();
  if (!authPanel.hidden) {
    historyStatus.hidden = true;
    return;
  }
  historyStatus.hidden = false;
  if (!historyReady) {
    historyStatus.textContent = translate("historyLoading");
    return;
  }
  if (historyError) {
    historyStatus.textContent = translate("historyError", { error: historyError.message });
    return;
  }

  const completedSessions = sessions.filter((session) => session.status !== "active");
  if (completedSessions.length === 0) {
    historyStatus.textContent = translate("historyEmpty");
    return;
  }

  historyStatus.hidden = true;
  const groups = new Map();
  completedSessions.forEach((session) => {
    const key = getDateKey(session.startedAt);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(session);
  });

  groups.forEach((items) => {
    const group = document.createElement("section");
    group.className = "operator-history-day";
    const date = items[0].startedAt?.toDate?.();
    const title = date
      ? new Intl.DateTimeFormat(DATE_LOCALES[language], { dateStyle: "full" }).format(date)
      : translate("sessionInterrupted");
    group.append(createText("h2", "operator-history-day-heading", title));
    items.forEach((session) => group.append(createSessionCard(session)));
    historyList.append(group);
  });
}

function showHistoryAuthentication(errorText = "") {
  authPanel.hidden = false;
  authError.textContent = errorText;
  authError.hidden = !errorText;
  historyStatus.hidden = true;
  historyList.replaceChildren();
}

async function loadHistoryForUser(user) {
  sessions = [];
  historyError = undefined;
  historyReady = false;
  authPanel.hidden = true;
  authError.hidden = true;
  historyStatus.hidden = false;
  renderHistory();

  try {
    const counterId = `counter_${Number(counterSelect.value)}`;
    const [counterSnapshot, profileSnapshot] = await Promise.all([
      getDoc(doc(db, "counters", counterId)),
      getDoc(doc(db, "operators", user.uid))
    ]);
    if (!profileSnapshot.exists()) {
      showHistoryAuthentication(translate("missingOperatorProfile"));
      return;
    }
    if (!counterSnapshot.exists()) {
      showHistoryAuthentication(translate("historyNotOwner"));
      return;
    }

    const counterData = counterSnapshot.data();
    const ownsCounter = counterData.operatorUid === user.uid;
    const profileName = String(profileSnapshot.data().name || "");
    const sessionsCollection = collection(db, "counters", counterId, "sessions");
    const historySnapshot = await getDocs(ownsCounter
      ? sessionsCollection
      : query(sessionsCollection, where("providerUid", "==", user.uid)));
    const savedSessions = historySnapshot.docs
      .map((sessionDoc) => sessionDoc.data())
      .filter((session) => session.status !== "active" &&
        (session.providerUid === user.uid ||
          (!session.providerUid && ownsCounter && session.providerName === profileName)));
    const previousSessions = Array.isArray(counterData.sessionHistory)
      ? counterData.sessionHistory.filter((session) => session.status !== "active" &&
        (session.providerUid === user.uid ||
          (!session.providerUid && ownsCounter && session.providerName === profileName)))
      : [];
    const sessionIds = new Set(savedSessions.map((session) => session.sessionId).filter(Boolean));
    sessions = [...savedSessions, ...previousSessions.filter((session) =>
      !sessionIds.has(session.sessionId)
    )].sort((left, right) =>
      (right.startedAt?.toMillis?.() ?? 0) - (left.startedAt?.toMillis?.() ?? 0)
    );
    historyReady = true;
    renderHistory();
  } finally {
    authPassword.value = "";
    if (signOutAfterLoad && auth.currentUser) await firebaseSignOut(auth);
  }
}

async function handleHistoryAuthentication(event) {
  event.preventDefault();
  authError.hidden = true;
  signInButton.disabled = true;
  try {
    const credential = await signInWithEmailAndPassword(
      auth,
      authEmail.value.trim().toLowerCase(),
      authPassword.value
    );
    await loadHistoryForUser(credential.user);
  } catch (error) {
    console.error("Could not authenticate or load the counter history.", error);
    const message = ["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found",
      "auth/invalid-email"].includes(error.code)
      ? translate("invalidCredentials")
      : translate("historyError", { error: error.message });
    showHistoryAuthentication(message);
  } finally {
    signInButton.disabled = false;
  }
}

function openHistoryForCurrentUser() {
  if (!currentUser) {
    showHistoryAuthentication();
    return;
  }
  loadHistoryForUser(currentUser).catch((error) => {
    console.error("Could not load counter session history.", error);
    historyError = error;
    historyReady = true;
    renderHistory();
  });
}

function applyLanguage() {
  document.documentElement.lang = language;
  document.title = translate("historyPageTitle");
  document.querySelectorAll("[data-operator-i18n]").forEach((element) => {
    element.textContent = translate(element.dataset.operatorI18n);
  });
  document.querySelectorAll("[data-counter-number]").forEach((option) => {
    option.textContent = translate("counterOption", { number: option.dataset.counterNumber });
  });
  languageSelect.value = language;
  languageSelect.setAttribute("aria-label", translate("language"));
  counterSelect.setAttribute("aria-label", translate("counterNumber"));
  renderHistory();
}

const requestedCounter = Number(new URLSearchParams(window.location.search).get("counter"));
if (COUNTER_NUMBERS.includes(requestedCounter)) counterSelect.value = String(requestedCounter);

languageSelect.addEventListener("change", () => {
  language = languageSelect.value;
  applyLanguage();
});
counterSelect.addEventListener("change", openHistoryForCurrentUser);
authForm.addEventListener("submit", handleHistoryAuthentication);

applyLanguage();
onAuthStateChanged(auth, (user) => {
  currentUser = user;
  if (authStateResolved) return;
  authStateResolved = true;
  openHistoryForCurrentUser();
});
