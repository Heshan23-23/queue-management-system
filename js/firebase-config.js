import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyB3__ZlmGvTTy1eArjllUlEuBdKCtwsjow",
  authDomain: "queue-management-system-d7bd9.firebaseapp.com",
  projectId: "queue-management-system-d7bd9",
  storageBucket: "queue-management-system-d7bd9.firebasestorage.app",
  messagingSenderId: "172895666448",
  appId: "1:172895666448:web:ad7961153d8a176df86595",
  measurementId: "G-VLWMQBG861"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
