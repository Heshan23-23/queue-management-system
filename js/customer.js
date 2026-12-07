import { getTaskName, TASKS } from "./tasks-config.js?v=multilingual";
import { CUSTOMER_TRANSLATIONS } from "./customer-translations.js";

const form = document.querySelector("#customer-form");
const detailsStep = document.querySelector("#details-step");
const servicesStep = document.querySelector("#services-step");
const successStep = document.querySelector("#success-step");
const serviceOptions = document.querySelector("#service-options");
const continueButton = document.querySelector("#continue-button");
const backButton = document.querySelector("#back-button");
const submitButton = document.querySelector("#submit-button");
const printButton = document.querySelector("#print-button");
const nextCustomerButton = document.querySelector("#next-customer-button");
const languageSelect = document.querySelector("#language-select");
const detailsError = document.querySelector("#details-error");
const servicesError = document.querySelector("#services-error");
const notification = document.querySelector("#notification");
const stepDetails = document.querySelector("#step-details");
const stepServices = document.querySelector("#step-services");
const nameInput = document.querySelector("#customer-name");
const nicInput = document.querySelector("#customer-nic");
const mobileInput = document.querySelector("#customer-mobile");

let currentLanguage = languageSelect.value;
let currentTickets = [];
let receiptIssuedAt;

const DATE_LOCALES = {
  en: "en-LK",
  si: "si-LK",
  ta: "ta-LK"
};

function translate(key) {
  return CUSTOMER_TRANSLATIONS[currentLanguage][key];
}

function showNotification(message, kind = "info") {
  notification.textContent = message;
  notification.dataset.kind = kind;
  notification.hidden = false;
}

function showError(element, message) {
  element.textContent = message;
  element.hidden = false;
}

function clearErrors() {
  detailsError.hidden = true;
  servicesError.hidden = true;
}

function renderServices() {
  const selectedTasks = new Set(
    [...serviceOptions.querySelectorAll('input[name="task"]:checked')]
      .map((input) => input.value)
  );
  serviceOptions.replaceChildren();
  TASKS.forEach((task, index) => {
    const label = document.createElement("label");
    label.className = "service-option";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.name = "task";
    checkbox.value = task.id;
    checkbox.checked = selectedTasks.has(task.id);
    checkbox.setAttribute("aria-label", getTaskName(task.id, currentLanguage));
    const number = document.createElement("span");
    number.className = "service-number";
    number.textContent = String(index + 1).padStart(2, "0");
    const name = document.createElement("span");
    name.className = "service-name";
    name.textContent = currentLanguage === "en"
      ? task.name.replace(/^Task \d+:\s*/, "")
      : getTaskName(task.id, currentLanguage);
    const check = document.createElement("span");
    check.className = "service-check";
    check.setAttribute("aria-hidden", "true");
    label.append(checkbox, number, name, check);
    serviceOptions.append(label);
  });
}

function applyLanguage() {
  document.documentElement.lang = currentLanguage;
  document.title = translate("pageTitle");
  document.querySelectorAll("[data-i18n]").forEach((element) => {
    element.textContent = translate(element.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((element) => {
    element.placeholder = translate(element.dataset.i18nPlaceholder);
  });
  document.querySelectorAll("[data-i18n-aria-label]").forEach((element) => {
    element.setAttribute("aria-label", translate(element.dataset.i18nAriaLabel));
  });
  languageSelect.setAttribute("aria-label", translate("language"));
  renderServices();
  if (currentTickets.length > 0) renderTickets(currentTickets);
  if (receiptIssuedAt) updateReceiptDate(receiptIssuedAt);
}

function updateReceiptDate(date) {
  const receiptDate = document.querySelector("#receipt-date");
  receiptDate.dateTime = date.toISOString();
  receiptDate.textContent = new Intl.DateTimeFormat(DATE_LOCALES[currentLanguage], {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function normalizedNic(value) {
  return value.trim().toUpperCase();
}

function normalizedMobile(value) {
  return value.replace(/[\s()-]/g, "");
}

function validateDetails() {
  clearErrors();
  if (nameInput.value.trim().length < 2) {
    showError(detailsError, translate("invalidName"));
    nameInput.focus();
    return false;
  }

  const nic = normalizedNic(nicInput.value);
  if (!/^(?:\d{12}|\d{9}[VX])$/.test(nic)) {
    showError(detailsError, translate("invalidNic"));
    nicInput.focus();
    return false;
  }

  const mobile = normalizedMobile(mobileInput.value);
  if (!/^(?:0|\+94)7\d{8}$/.test(mobile)) {
    showError(detailsError, translate("invalidMobile"));
    mobileInput.focus();
    return false;
  }

  nicInput.value = nic;
  mobileInput.value = mobile;
  return true;
}

function showServices() {
  if (!validateDetails()) return;
  detailsStep.hidden = true;
  servicesStep.hidden = false;
  stepDetails.classList.remove("is-active");
  stepDetails.classList.add("is-complete");
  stepServices.classList.add("is-active");
  servicesError.hidden = true;
  window.scrollTo({ top: 0, behavior: "smooth" });
  serviceOptions.querySelector("input")?.focus({ preventScroll: true });
}

function showDetails() {
  servicesStep.hidden = true;
  detailsStep.hidden = false;
  stepDetails.classList.add("is-active");
  stepDetails.classList.remove("is-complete");
  stepServices.classList.remove("is-active");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function selectedTaskIds() {
  return [...serviceOptions.querySelectorAll('input[name="task"]:checked')]
    .map((input) => input.value);
}

function renderTickets(tickets) {
  const ticketList = document.querySelector("#ticket-list");
  ticketList.replaceChildren();
  tickets.forEach(({ tokenNumber, taskId }) => {
    const ticket = document.createElement("article");
    ticket.className = "ticket-card";
    const ticketNumber = document.createElement("div");
    ticketNumber.className = "ticket-number";
    ticketNumber.textContent = String(tokenNumber);
    const ticketInfo = document.createElement("div");
    ticketInfo.className = "ticket-info";
    const label = document.createElement("span");
    label.className = "token-label";
    label.textContent = translate("yourToken");
    const task = document.createElement("strong");
    task.textContent = getTaskName(taskId, currentLanguage);
    ticketInfo.append(label, task);
    ticket.append(ticketNumber, ticketInfo);
    ticketList.append(ticket);
  });
}

async function createQueueTickets(event) {
  event.preventDefault();
  if (servicesStep.hidden) {
    showServices();
    return;
  }
  clearErrors();
  const taskIds = selectedTaskIds();
  if (taskIds.length === 0) {
    showError(servicesError, translate("chooseTask"));
    return;
  }

  submitButton.disabled = true;
  document.querySelector("#submit-label").textContent = translate("addingToQueue");
  try {
    const [{ collection, doc, runTransaction, serverTimestamp }, { db }] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"),
      import("./firebase-config.js")
    ]);
    const customerRef = doc(collection(db, "customers"));
    const sequenceRef = doc(db, "system", "queueSequence");
    const queueRefs = taskIds.map(() => doc(collection(db, "queue")));
    const selectedTasks = taskIds.map((taskId) => {
      const task = TASKS.find((item) => item.id === taskId);
      if (!task) throw new Error(translate("unavailableTask"));
      return task;
    });
    const customer = {
      name: nameInput.value.trim(),
      nic: normalizedNic(nicInput.value),
      mobile: normalizedMobile(mobileInput.value)
    };
    let firstTokenNumber;

    await runTransaction(db, async (transaction) => {
      const sequenceSnapshot = await transaction.get(sequenceRef);
      const firstToken = sequenceSnapshot.exists()
        ? sequenceSnapshot.data().nextTokenNumber
        : 1;
      if (!Number.isSafeInteger(firstToken) || firstToken < 1 ||
          !Number.isSafeInteger(firstToken + selectedTasks.length)) {
        throw new Error(translate("invalidSequence"));
      }
      firstTokenNumber = firstToken;

      transaction.set(customerRef, {
        ...customer,
        createdAt: serverTimestamp()
      });

      selectedTasks.forEach((task, index) => {
        const tokenNumber = firstToken + index;

        transaction.set(queueRefs[index], {
          tokenNumber,
          taskId: task.id,
          taskName: task.name,
          status: "waiting",
          assignedCounter: null,
          customerId: customerRef.id,
          createdAt: serverTimestamp(),
          calledAt: null
        });
      });

      transaction.set(sequenceRef, {
        nextTokenNumber: firstToken + taskIds.length
      });
    });

    if (!Number.isSafeInteger(firstTokenNumber)) {
      throw new Error(translate("noToken"));
    }
    currentTickets = selectedTasks.map((task, index) => ({
      tokenNumber: firstTokenNumber + index,
      taskId: task.id
    }));
    renderTickets(currentTickets);
    document.querySelector("#success-name").textContent = customer.name;
    document.querySelector("#receipt-name").textContent = customer.name;
    receiptIssuedAt = new Date();
    updateReceiptDate(receiptIssuedAt);
    form.hidden = true;
    successStep.hidden = false;
    document.body.classList.add("queue-receipt-ready");
    stepServices.classList.remove("is-active");
    stepServices.classList.add("is-complete");
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    showNotification(`${translate("queueFailure")} ${error.message}`, "error");
  } finally {
    submitButton.disabled = false;
    document.querySelector("#submit-label").textContent = translate("joinQueue");
  }
}

function startNextCustomer() {
  form.reset();
  form.hidden = false;
  detailsStep.hidden = false;
  servicesStep.hidden = true;
  successStep.hidden = true;
  currentTickets = [];
  receiptIssuedAt = undefined;
  document.querySelector("#ticket-list").replaceChildren();
  document.querySelector("#success-name").textContent = "";
  document.querySelector("#receipt-name").textContent = "";
  document.querySelector("#receipt-date").textContent = "";
  document.body.classList.remove("queue-receipt-ready");
  stepDetails.classList.add("is-active");
  stepDetails.classList.remove("is-complete");
  stepServices.classList.remove("is-active", "is-complete");
  clearErrors();
  notification.hidden = true;
  submitButton.disabled = false;
  document.querySelector("#submit-label").textContent = translate("joinQueue");
  window.scrollTo({ top: 0, behavior: "smooth" });
  nameInput.focus({ preventScroll: true });
}

applyLanguage();
continueButton.addEventListener("click", showServices);
backButton.addEventListener("click", showDetails);
languageSelect.addEventListener("change", () => {
  currentLanguage = languageSelect.value;
  clearErrors();
  applyLanguage();
});
printButton.addEventListener("click", () => window.print());
nextCustomerButton.addEventListener("click", startNextCustomer);
form.addEventListener("submit", createQueueTickets);
