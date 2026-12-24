import { db } from "./firebase-init.js";
import {
  doc, getDoc, setDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// Creates the users/{uid} profile doc the first time we see this account,
// whichever page (login or dashboard) happens to notice it's missing.
export async function ensureUserProfile(user) {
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
