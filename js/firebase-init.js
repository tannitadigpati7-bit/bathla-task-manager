// Fill in these values from Firebase Console → Project settings → General → Your apps → SDK setup.
// These are public client identifiers, not secrets — Firebase security comes from the
// Firestore rules (firestore.rules) and Authentication, not from hiding this config.
// See README.md for the full setup walkthrough.
export const firebaseConfig = {
  apiKey: "AIzaSyCN45uXolg8ass5NP92So8tHLE2CoVqtaI",
  authDomain: "bathla-task-manager.firebaseapp.com",
  projectId: "bathla-task-manager",
  storageBucket: "bathla-task-manager.firebasestorage.app",
  messagingSenderId: "973778334481",
  appId: "1:973778334481:web:1bf43ea894920399c6d2b0"
};

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
