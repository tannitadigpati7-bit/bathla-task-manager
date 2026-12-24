import { auth, db } from "./firebase-init.js";
import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  doc, getDoc, setDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const form = document.getElementById("login-form");
const errorMsg = document.getElementById("error-msg");
const loginBtn = document.getElementById("login-btn");
const forgotLink = document.getElementById("forgot-link");

// If already signed in, skip straight to the dashboard.
onAuthStateChanged(auth, (user) => {
  if (user) window.location.href = "dashboard.html";
});

async function ensureUserProfile(user) {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    const fallbackName = user.email.split("@")[0]
      .replace(/[._]/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
    await setDoc(ref, {
      name: fallbackName,
      email: user.email,
      createdAt: serverTimestamp()
    });
  }
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorMsg.textContent = "";
  loginBtn.disabled = true;
  loginBtn.textContent = "Signing in…";

  const email = document.getElementById("email").value.trim();
  const password = document.getElementById("password").value;

  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    await ensureUserProfile(cred.user);
    window.location.href = "dashboard.html";
  } catch (err) {
    errorMsg.textContent = friendlyError(err.code);
    loginBtn.disabled = false;
    loginBtn.textContent = "Sign In";
  }
});

forgotLink.addEventListener("click", async (e) => {
  e.preventDefault();
  const email = document.getElementById("email").value.trim();
  if (!email) {
    errorMsg.textContent = "Enter your email above first, then click 'Forgot password?'.";
    return;
  }
  try {
    await sendPasswordResetEmail(auth, email);
    errorMsg.style.color = "var(--success)";
    errorMsg.textContent = "Password reset email sent.";
  } catch (err) {
    errorMsg.style.color = "var(--danger)";
    errorMsg.textContent = friendlyError(err.code);
  }
});

function friendlyError(code) {
  switch (code) {
    case "auth/invalid-email": return "That email address looks invalid.";
    case "auth/user-disabled": return "This account has been disabled. Contact your admin.";
    case "auth/user-not-found":
    case "auth/wrong-password":
    case "auth/invalid-credential":
      return "Incorrect email or password.";
    case "auth/too-many-requests": return "Too many attempts. Try again later.";
    default: return "Something went wrong. Please try again.";
  }
}
