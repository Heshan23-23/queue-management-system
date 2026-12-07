import {
  createUserWithEmailAndPassword,
  deleteUser,
  updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc,
  serverTimestamp,
  setDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auth, db } from "./firebase-config.js?v=operator-auth";
import { OPERATOR_TRANSLATIONS } from "./operator-translations.js?v=operator-auth";

const form = document.querySelector("#operator-registration-form");
const submitButton = document.querySelector("#register-button");
const message = document.querySelector("#registration-message");
const languageSelect = document.querySelector("#register-language-select");
const nameInput = document.querySelector("#register-name");
const employeeIdInput = document.querySelector("#register-employee-id");
const emailInput = document.querySelector("#register-email");
const passwordInput = document.querySelector("#register-password");
const passwordConfirmInput = document.querySelector("#register-password-confirm");

let language = languageSelect.value;

function translate(key, values = {}) {
  const dictionary = OPERATOR_TRANSLATIONS[language] ?? OPERATOR_TRANSLATIONS.en;
  const text = dictionary[key] ?? OPERATOR_TRANSLATIONS.en[key] ?? key;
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

function getRegistrationError(error) {
  const knownErrors = {
    "auth/email-already-in-use": "registerEmailInUse",
    "auth/invalid-email": "registerInvalidEmail",
    "auth/operation-not-allowed": "registerAuthDisabled",
    "auth/weak-password": "registerWeakPassword",
    "permission-denied": "registerPermissionDenied"
  };
  return knownErrors[error.code] ? translate(knownErrors[error.code]) : error.message;
}

function applyLanguage() {
  document.documentElement.lang = language;
  document.title = translate("registerPageTitle");
  document.querySelectorAll("[data-operator-i18n]").forEach((element) => {
    element.textContent = translate(element.dataset.operatorI18n);
  });
  languageSelect.value = language;
  languageSelect.setAttribute("aria-label", translate("language"));
}

async function registerOperator(event) {
  event.preventDefault();
  message.hidden = true;

  const name = nameInput.value.trim().replace(/\s+/g, " ");
  const employeeId = employeeIdInput.value.trim();
  const email = emailInput.value.trim().toLowerCase();
  const password = passwordInput.value;

  if (password !== passwordConfirmInput.value) {
    showMessage(translate("passwordMismatch"), true);
    return;
  }
  if (password.length < 8) {
    showMessage(translate("passwordTooShort"), true);
    return;
  }

  submitButton.disabled = true;
  submitButton.querySelector("span").textContent = translate("registerConnecting");
  let createdUser;
  try {
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    createdUser = credential.user;
    await updateProfile(createdUser, { displayName: name });
    await setDoc(doc(db, "operators", createdUser.uid), {
      name,
      employeeId,
      email: createdUser.email,
      createdAt: serverTimestamp()
    });
    form.reset();
    showMessage(translate("registerSuccess"));
  } catch (error) {
    console.error("Could not register the operator.", error);
    let cleanupError;
    if (createdUser) {
      try {
        await deleteUser(createdUser);
      } catch (cleanupFailure) {
        cleanupError = cleanupFailure;
        console.error("Could not remove the incomplete Firebase Auth account.", cleanupFailure);
      }
    }
    const reason = getRegistrationError(error);
    showMessage(
      translate("registerError", {
        error: cleanupError
          ? `${reason}. The Auth account could not be rolled back: ${cleanupError.message}`
          : reason
      }),
      true
    );
  } finally {
    submitButton.disabled = false;
    submitButton.querySelector("span").textContent = translate("createAccount");
  }
}

languageSelect.addEventListener("change", () => {
  language = languageSelect.value;
  applyLanguage();
});
form.addEventListener("submit", registerOperator);
applyLanguage();
