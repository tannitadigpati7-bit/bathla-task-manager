import { auth } from "./firebase-init.js";
import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { ensureUserProfile } from "./user-profile.js";
import { initThemeToggle } from "./theme.js";

initThemeToggle();

const form = document.getElementById("login-form");
const errorMsg = document.getElementById("error-msg");
const loginBtn = document.getElementById("login-btn");
const forgotLink = document.getElementById("forgot-link");

// If already signed in, skip straight to the dashboard.
onAuthStateChanged(auth, (user) => {
  if (user) window.location.href = "dashboard.html";
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorMsg.textContent = "";
  loginBtn.disabled = true;
  loginBtn.innerHTML = '<span class="spinner"></span>Signing in…';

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
