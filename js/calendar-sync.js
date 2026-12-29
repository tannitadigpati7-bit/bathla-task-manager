import { db } from "./firebase-init.js";
import { GOOGLE_CLIENT_ID } from "./google-config.js";
import {
  doc, getDoc, setDoc, deleteDoc, updateDoc,
  collection, getDocs
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const SCOPE = "https://www.googleapis.com/auth/calendar.events";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

let tokenClient = null;
let accessToken = null;
let tokenExpiresAt = 0;
let gisLoaded = null;

function loadGis() {
  if (gisLoaded) return gisLoaded;
  gisLoaded = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = resolve;
    script.onerror = () => reject(new Error("Could not load Google Identity Services."));
    document.head.appendChild(script);
  });
  return gisLoaded;
}

async function ensureTokenClient() {
  await loadGis();
  if (!tokenClient) {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPE,
      callback: () => {} // overridden per-call below
    });
  }
  return tokenClient;
}

function requestToken({ silent }) {
  return new Promise(async (resolve, reject) => {
    const client = await ensureTokenClient();
    client.callback = (resp) => {
      if (resp.error) {
        reject(new Error(resp.error));
        return;
      }
      accessToken = resp.access_token;
      tokenExpiresAt = Date.now() + (resp.expires_in ? resp.expires_in * 1000 : 3500 * 1000);
      resolve(accessToken);
    };
    client.requestAccessToken({ prompt: silent ? "" : "consent" });
  });
}

// Tries to reconnect without showing a popup — works only if this browser
// still has an active Google session and previously granted consent.
export async function trySilentReconnect() {
  try {
    await requestToken({ silent: true });
    return true;
  } catch {
    return false;
  }
}

export async function connectGoogleCalendar() {
  await requestToken({ silent: false });
}

export function isConnectedThisSession() {
  return !!accessToken;
}

export function disconnectThisSession() {
  accessToken = null;
  tokenExpiresAt = 0;
}

async function getValidToken() {
  if (accessToken && Date.now() < tokenExpiresAt - 60000) return accessToken;
  await requestToken({ silent: true });
  return accessToken;
}

async function apiFetch(path, options = {}) {
  const token = await getValidToken();
  const res = await fetch(`${CALENDAR_API}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    const body = await res.text();
    throw new Error(`Calendar API error ${res.status}: ${body}`);
  }
  return res;
}

function addDays(dateStr, days) {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function eventBodyForTask(task) {
  return {
    summary: `[Bathla] ${task.title}`,
    description: `${task.description || ""}\n\nAssigned by: ${task.assignedByName}\nAssigned to: ${task.assignedToName}`.trim(),
    start: { date: task.deadline },
    end: { date: addDays(task.deadline, 1) }
  };
}

function linkRef(uid, taskId) {
  return doc(db, "users", uid, "calendarLinks", taskId);
}

async function getLinkedEventId(uid, taskId) {
  const snap = await getDoc(linkRef(uid, taskId));
  return snap.exists() ? snap.data().eventId : null;
}

async function upsertEvent(uid, task) {
  const existingEventId = await getLinkedEventId(uid, task.id);
  const body = eventBodyForTask(task);

  if (existingEventId) {
    const res = await apiFetch(`/${existingEventId}`, {
      method: "PATCH",
      body: JSON.stringify(body)
    });
    if (res.status === 404 || res.status === 410) {
      // Event was deleted on the Google Calendar side; recreate it.
      await createEvent(uid, task, body);
    }
  } else {
    await createEvent(uid, task, body);
  }
}

async function createEvent(uid, task, body) {
  const res = await apiFetch("", { method: "POST", body: JSON.stringify(body) });
  const data = await res.json();
  await setDoc(linkRef(uid, task.id), { eventId: data.id, deadline: task.deadline });
}

async function removeEvent(uid, taskId) {
  const eventId = await getLinkedEventId(uid, taskId);
  if (!eventId) return;
  await apiFetch(`/${eventId}`, { method: "DELETE" }).catch(() => {});
  await deleteDoc(linkRef(uid, taskId)).catch(() => {});
}

// Reconciles one employee's Google Calendar against their current tasks:
// active tasks assigned to them get an event created/updated; anything
// else (completed, reassigned away, deleted) gets its event removed.
export async function reconcileCalendar(uid, allTasks) {
  if (!isConnectedThisSession()) return;

  const myActiveTasks = allTasks.filter(
    (t) => t.assignedToUid === uid && t.status === "active"
  );
  const myActiveIds = new Set(myActiveTasks.map((t) => t.id));

  const linksSnap = await getDocs(collection(db, "users", uid, "calendarLinks"));
  const linkedIds = new Set(linksSnap.docs.map((d) => d.id));

  await Promise.all(myActiveTasks.map((task) => upsertEvent(uid, task).catch((e) => console.error(e))));

  const toRemove = [...linkedIds].filter((id) => !myActiveIds.has(id));
  await Promise.all(toRemove.map((id) => removeEvent(uid, id).catch((e) => console.error(e))));
}

export async function syncSingleTask(uid, task) {
  if (!isConnectedThisSession()) return;
  if (task.assignedToUid !== uid) return;
  if (task.status === "active") {
    await upsertEvent(uid, task).catch((e) => console.error(e));
  } else {
    await removeEvent(uid, task.id).catch((e) => console.error(e));
  }
}

export async function setConnectedFlag(uid, connected) {
  await updateDoc(doc(db, "users", uid), { googleCalendarConnected: connected });
}

export async function getConnectedFlag(uid) {
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() ? !!snap.data().googleCalendarConnected : false;
}
