import {
  collection,
  onSnapshot,
  orderBy,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db } from "./firebase-config.js";
import { COUNTERS, getTaskName } from "./tasks-config.js?v=multilingual";
import { DISPLAY_TRANSLATIONS } from "./display-translations.js?v=voice-announcements";

const counterGrid = document.querySelector("#display-counters");
const upNextList = document.querySelector("#up-next-list");
const connectionNotice = document.querySelector("#display-connection");
const connectionMessage = document.querySelector("#display-connection-message");
const clock = document.querySelector("#display-clock");
const voiceButton = document.querySelector("#display-voice-button");
const voiceStatus = document.querySelector("#display-voice-status");

const DISPLAY_LANGUAGES = ["en", "si", "ta"];
const ANNOUNCEMENT_LANGUAGES = [
  { code: "en", locale: "en-LK" },
  { code: "si", locale: "si-LK" },
  { code: "ta", locale: "ta-LK" }
];
const LANGUAGE_ROTATION_INTERVAL = 20_000;
const DATE_LOCALES = {
  en: "en-LK",
  si: "si-LK",
  ta: "ta-LK"
};

let currentLanguage = DISPLAY_LANGUAGES[0];
let currentLanguageIndex = 0;
let counterAssignments = COUNTERS;
let servingTokens = [];
let waitingTokens = [];
let servingReady = false;
let waitingReady = false;
let servingError = null;
let waitingError = null;
let assignmentError = null;
let voiceEnabled = false;
let voiceStatusKey = "";
let servingBaselineReady = false;
const seenServingTokenIds = new Set();
const pendingAnnouncements = [];
const speechSupported = "speechSynthesis" in window &&
  "SpeechSynthesisUtterance" in window;

function translate(key, values = {}, language = currentLanguage) {
  const dictionary = DISPLAY_TRANSLATIONS[language] ?? DISPLAY_TRANSLATIONS.en;
  const message = dictionary[key] ?? DISPLAY_TRANSLATIONS.en[key] ?? key;
  return message.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
  );
}

function updateVoiceControls() {
  if (!speechSupported) {
    voiceButton.textContent = translate("voiceUnsupported");
    voiceButton.disabled = true;
    voiceButton.setAttribute("aria-pressed", "false");
    return;
  }
  voiceButton.textContent = translate(voiceEnabled ? "voiceEnabled" : "enableVoice");
  voiceButton.disabled = voiceEnabled;
  voiceButton.setAttribute("aria-pressed", String(voiceEnabled));
}

function setVoiceStatus(key) {
  voiceStatusKey = key;
  voiceStatus.textContent = key ? translate(key) : "";
  voiceStatus.hidden = !key;
}

function hasAllAnnouncementVoices() {
  const availableLanguages = new Set(window.speechSynthesis.getVoices().map((voice) =>
    voice.lang.slice(0, 2).toLowerCase()
  ));
  return ANNOUNCEMENT_LANGUAGES.every(({ code }) => availableLanguages.has(code));
}

function refreshVoiceLanguageWarning() {
  if (!voiceEnabled || voiceStatusKey !== "voiceLanguageWarning") return;
  if (hasAllAnnouncementVoices()) setVoiceStatus("");
}

function speakPhrase(text, locale) {
  const utterance = new SpeechSynthesisUtterance(text);
  const languagePrefix = locale.slice(0, 2).toLowerCase();
  const matchingVoice = window.speechSynthesis.getVoices().find((voice) =>
    voice.lang.toLowerCase().startsWith(languagePrefix)
  );
  utterance.lang = locale;
  utterance.rate = 0.9;
  if (matchingVoice) utterance.voice = matchingVoice;
  utterance.onerror = (event) => {
    console.error("A queue voice announcement could not be played.", event.error);
    setVoiceStatus("voiceError");
  };
  try {
    window.speechSynthesis.speak(utterance);
  } catch (error) {
    console.error("A queue voice announcement could not be started.", error);
    setVoiceStatus("voiceError");
  }
}

function speakCallAnnouncement(token) {
  for (let repetition = 0; repetition < 2; repetition += 1) {
    ANNOUNCEMENT_LANGUAGES.forEach(({ code, locale }) => {
      speakPhrase(
        translate("callAnnouncement", {
          token: token.tokenNumber,
          counter: token.assignedCounter
        }, code),
        locale
      );
    });
  }
}

function flushPendingAnnouncements() {
  if (!voiceEnabled || !speechSupported) return;
  while (pendingAnnouncements.length > 0) {
    speakCallAnnouncement(pendingAnnouncements.shift());
  }
  if (voiceStatusKey === "voiceEnableFirst") setVoiceStatus("");
}

function enableVoiceAnnouncements() {
  if (!speechSupported || voiceEnabled) return;
  voiceEnabled = true;
  updateVoiceControls();
  setVoiceStatus(hasAllAnnouncementVoices() ? "" : "voiceLanguageWarning");
  speakPhrase(translate("voiceEnabled"), ANNOUNCEMENT_LANGUAGES.find(
    ({ code }) => code === currentLanguage
  )?.locale || "en-LK");
  flushPendingAnnouncements();
}

function createText(tagName, className, text) {
  const element = document.createElement(tagName);
  element.className = className;
  element.textContent = text;
  return element;
}

function updateClock() {
  const now = new Date();
  clock.dateTime = now.toISOString();
  clock.textContent = new Intl.DateTimeFormat(DATE_LOCALES[currentLanguage], {
    dateStyle: "medium",
    timeStyle: "medium"
  }).format(now);
}

function applyLanguage() {
  document.documentElement.lang = currentLanguage;
  document.title = translate("pageTitle");
  document.querySelectorAll("[data-display-i18n]").forEach((element) => {
    element.textContent = translate(element.dataset.displayI18n);
  });
  if (servingReady || servingTokens.length === 0) renderCounters();
  renderUpNext();
  updateClock();
  updateVoiceControls();
  if (voiceStatusKey) voiceStatus.textContent = translate(voiceStatusKey);
  updateConnectionNotice();
}

function getServingToken(counterNumber) {
  return servingTokens
    .filter((token) => Number(token.assignedCounter) === counterNumber)
    .sort((left, right) => {
      const leftTime = left.calledAt?.toMillis?.() ?? 0;
      const rightTime = right.calledAt?.toMillis?.() ?? 0;
      return rightTime - leftTime || Number(left.tokenNumber) - Number(right.tokenNumber);
    })[0];
}

function createCounterCard(counter) {
  const token = getServingToken(counter.number);
  const card = document.createElement("article");
  card.className = `display-counter-card${token ? " is-serving" : ""}`;

  const cardHeader = document.createElement("div");
  cardHeader.className = "display-counter-card-header";
  cardHeader.append(
    createText("h3", "display-counter-name", translate("counterLabel", {
      number: counter.number
    })),
    createText("span", "display-counter-state", translate(token ? "serving" : "available"))
  );

  const tokenLabel = createText(
    "p",
    "display-board-token-label",
    token ? translate("tokenLabel") : translate("waitingForNext")
  );
  const tokenNumber = createText(
    "p",
    "display-board-token-number",
    token ? String(token.tokenNumber) : "—"
  );
  card.append(cardHeader, tokenLabel, tokenNumber);

  if (token) {
    card.append(
      createText("p", "display-board-task-label", translate("serviceLabel")),
      createText("p", "display-board-task-names", getTaskName(token.taskId, currentLanguage))
    );
  } else {
    card.append(
      createText("p", "display-board-available-copy", translate("readyForNext"))
    );
  }

  return card;
}

function renderCounters() {
  counterGrid.replaceChildren(...counterAssignments.map(createCounterCard));
}

function createWaitingItem(token, index) {
  const item = document.createElement("article");
  item.className = "display-up-next-item";

  const position = createText("span", "display-up-next-position", String(index + 1).padStart(2, "0"));
  const details = document.createElement("div");
  details.className = "display-up-next-details";

  const eligibleCounters = counterAssignments
    .filter((counter) => counter.supportedTasks.includes(token.taskId))
    .map((counter) => counter.number);
  const eligibleCounterNames = eligibleCounters.length
    ? eligibleCounters.map((number) => translate("counterLabel", { number })).join(", ")
    : translate("noEligibleCounters");

  details.append(
    createText("strong", "display-up-next-token", String(token.tokenNumber)),
    createText("span", "display-up-next-task", getTaskName(token.taskId, currentLanguage)),
    createText("span", "display-up-next-counters", translate("eligibleCounters", {
      counters: eligibleCounterNames
    }))
  );
  item.append(position, details);
  return item;
}

function renderUpNext() {
  upNextList.replaceChildren();
  const tokens = waitingTokens.slice(0, 5);

  if (tokens.length === 0) {
    upNextList.append(createText(
      "p",
      "display-up-next-empty",
      translate(waitingReady ? "noWaiting" : "loading")
    ));
    return;
  }

  tokens.forEach((token, index) => {
    upNextList.append(createWaitingItem(token, index));
  });
}

function updateConnectionNotice() {
  const error = servingError || waitingError || assignmentError;
  if (error) {
    const needsIndex = error.code === "failed-precondition" ||
      error.message.toLowerCase().includes("requires an index");
    connectionMessage.textContent = translate(needsIndex ? "missingIndex" : "liveError");
    connectionNotice.hidden = false;
  } else if (servingReady && waitingReady) {
    connectionNotice.hidden = true;
  } else {
    connectionMessage.textContent = translate("connecting");
    connectionNotice.hidden = false;
  }
}

window.setInterval(() => {
  currentLanguageIndex = (currentLanguageIndex + 1) % DISPLAY_LANGUAGES.length;
  currentLanguage = DISPLAY_LANGUAGES[currentLanguageIndex];
  applyLanguage();
}, LANGUAGE_ROTATION_INTERVAL);

applyLanguage();
renderCounters();
renderUpNext();
window.setInterval(updateClock, 1000);

const servingQuery = query(
  collection(db, "queue"),
  where("status", "==", "serving")
);
const waitingQuery = query(
  collection(db, "queue"),
  where("status", "==", "waiting"),
  orderBy("tokenNumber", "asc")
);

onSnapshot(servingQuery, { includeMetadataChanges: true }, (snapshot) => {
  const incomingTokens = snapshot.docs
    .map((queueDoc) => ({ id: queueDoc.id, ...queueDoc.data() }))
    .filter((token) => Number(token.assignedCounter) >= 1 &&
      Number(token.assignedCounter) <= 4 &&
      Number.isFinite(Number(token.tokenNumber)));
  if (!servingBaselineReady) {
    if (!snapshot.metadata.fromCache) {
      incomingTokens.forEach((token) => seenServingTokenIds.add(token.id));
      servingBaselineReady = true;
    }
  } else {
    incomingTokens
      .filter((token) => !seenServingTokenIds.has(token.id))
      .sort((left, right) =>
        (left.calledAt?.toMillis?.() ?? 0) - (right.calledAt?.toMillis?.() ?? 0)
      )
      .forEach((token) => {
        seenServingTokenIds.add(token.id);
        if (voiceEnabled) {
          speakCallAnnouncement(token);
        } else {
          pendingAnnouncements.push(token);
          setVoiceStatus("voiceEnableFirst");
        }
      });
  }
  servingTokens = incomingTokens;
  servingReady = true;
  servingError = null;
  renderCounters();
  updateConnectionNotice();
}, (error) => {
  console.error("Could not load active queue calls.", error);
  servingError = error;
  updateConnectionNotice();
});

voiceButton.addEventListener("click", enableVoiceAnnouncements);
if (speechSupported) {
  window.speechSynthesis.addEventListener?.("voiceschanged", refreshVoiceLanguageWarning);
}

onSnapshot(collection(db, "publicCounterAssignments"), (snapshot) => {
  const assignments = new Map(snapshot.docs.map((counterDoc) => [
    counterDoc.id,
    counterDoc.data()
  ]));
  counterAssignments = COUNTERS.map((counter) => {
    const stored = assignments.get(counter.id);
    return stored && Array.isArray(stored.supportedTasks)
      ? { ...counter, supportedTasks: stored.supportedTasks }
      : counter;
  });
  assignmentError = null;
  renderCounters();
  renderUpNext();
  updateConnectionNotice();
}, (error) => {
  console.error("Could not load counter service assignments.", error);
  assignmentError = error;
  updateConnectionNotice();
});

onSnapshot(waitingQuery, (snapshot) => {
  waitingTokens = snapshot.docs
    .map((queueDoc) => queueDoc.data())
    .filter((token) => typeof token.taskId === "string" &&
      Number.isFinite(Number(token.tokenNumber)));
  waitingReady = true;
  waitingError = null;
  renderUpNext();
  updateConnectionNotice();
}, (error) => {
  console.error("Could not load the upcoming queue.", error);
  waitingError = error;
  updateConnectionNotice();
});
