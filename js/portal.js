const PORTAL_TRANSLATIONS = {
  en: {
    pageTitle: "Abans | Queue Management",
    language: "Language",
    brandCaption: "QUEUE MANAGEMENT",
    tagline: "SERVICE, MADE SIMPLE",
    welcome: "WELCOME TO ABANS",
    titleFirst: "Your visit,",
    titleSecond: "in the right order.",
    intro: "Take a moment to check in. We’ll guide you to the right service queue and keep your place in line.",
    customerLabel: "FOR CUSTOMERS",
    customerTitle: "Join the queue",
    customerDescription: "Check in and select the service you need.",
    operatorLabel: "FOR OUR TEAM",
    operatorTitle: "Counter dashboard",
    operatorDescription: "Call and manage customers at your counter.",
    displayLabel: "FOR THE WAITING AREA",
    displayTitle: "TV queue display",
    displayDescription: "Show live counter calls on a shared screen.",
    footer: "HERE FOR YOU"
  },
  si: {
    pageTitle: "Abans | පෝලිම් කළමනාකරණය",
    language: "භාෂාව",
    brandCaption: "පෝලිම් කළමනාකරණය",
    tagline: "සේවය, සරලව",
    welcome: "ABANS වෙත සාදරයෙන් පිළිගනිමු",
    titleFirst: "ඔබගේ පැමිණීම,",
    titleSecond: "නිවැරදි පෝලිම් අනුපිළිවෙළින්.",
    intro: "ලියාපදිංචි වී ඔබට අවශ්‍ය සේවාව තෝරන්න. ඔබගේ පෝලිම් ස්ථානය රඳවා ගැනීමට අපි උදව් කරන්නෙමු.",
    customerLabel: "පාරිභෝගිකයින් සඳහා",
    customerTitle: "පෝලිමට එක්වන්න",
    customerDescription: "ලියාපදිංචි වී ඔබට අවශ්‍ය සේවාව තෝරන්න.",
    operatorLabel: "අපගේ කණ්ඩායම සඳහා",
    operatorTitle: "කවුන්ටර් පුවරුව",
    operatorDescription: "ඔබගේ කවුන්ටරයේ පාරිභෝගිකයන් කැඳවා පෝලිම කළමනාකරණය කරන්න.",
    displayLabel: "රැඳී සිටින ප්‍රදේශය සඳහා",
    displayTitle: "රූපවාහිනී පෝලිම් දර්ශනය",
    displayDescription: "සජීවී කවුන්ටර් ඇමතුම් තිරයක පෙන්වන්න.",
    footer: "ඔබ වෙනුවෙන්"
  },
  ta: {
    pageTitle: "Abans | வரிசை மேலாண்மை",
    language: "மொழி",
    brandCaption: "வரிசை மேலாண்மை",
    tagline: "சேவை எளிமையாக",
    welcome: "ABANS-க்கு வரவேற்கிறோம்",
    titleFirst: "உங்கள் வருகை,",
    titleSecond: "சரியான வரிசையில்.",
    intro: "பதிவு செய்து உங்களுக்குத் தேவையான சேவையைத் தேர்ந்தெடுக்கவும். உங்கள் வரிசை இடத்தை நாங்கள் பாதுகாப்போம்.",
    customerLabel: "வாடிக்கையாளர்களுக்கு",
    customerTitle: "வரிசையில் சேரவும்",
    customerDescription: "பதிவு செய்து தேவையான சேவையைத் தேர்ந்தெடுக்கவும்.",
    operatorLabel: "எங்கள் குழுவுக்கு",
    operatorTitle: "கவுண்டர் பலகை",
    operatorDescription: "உங்கள் கவுண்டரில் வாடிக்கையாளர்களை அழைத்து வரிசையை நிர்வகிக்கவும்.",
    displayLabel: "காத்திருப்பு பகுதிக்கு",
    displayTitle: "தொலைக்காட்சி வரிசைக் காட்சி",
    displayDescription: "நேரடி கவுண்டர் அழைப்புகளைப் பொதுத் திரையில் காட்டவும்.",
    footer: "உங்களுக்காக"
  }
};

const languageSelect = document.querySelector("#portal-language-select");

function applyLanguage() {
  const language = languageSelect.value;
  const translations = PORTAL_TRANSLATIONS[language] ?? PORTAL_TRANSLATIONS.en;
  document.documentElement.lang = language;
  document.title = translations.pageTitle;
  languageSelect.setAttribute("aria-label", translations.language);
  document.querySelectorAll("[data-portal-i18n]").forEach((element) => {
    element.textContent = translations[element.dataset.portalI18n];
  });
}

languageSelect.addEventListener("change", applyLanguage);
applyLanguage();
