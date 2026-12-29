import { auth, db } from "./firebase-init.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection, addDoc, updateDoc, deleteDoc, doc,
  onSnapshot, query, orderBy, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { ensureUserProfile } from "./user-profile.js";
import { initThemeToggle } from "./theme.js";
import {
  connectGoogleCalendar, trySilentReconnect, isConnectedThisSession,
  disconnectThisSession, reconcileCalendar, setConnectedFlag, getConnectedFlag
} from "./calendar-sync.js";

initThemeToggle();

// Keep this list in sync with the isAdmin() UID list in firestore.rules.
// Only these accounts get the "Assigned by" override in the task form.
const ADMIN_UIDS = [
  "YLiHE2o94BelO6QyvjGV3zecI5H3",
  "mWCTItSENtWxHyw5iXlGBzrIIz52",
  "82UNxYflzbZN4a190MRiRP2f5aw1",
];

const AVATAR_COLORS = ["#d8a33d", "#8c1f36", "#2e7d32", "#2d3f52", "#e0b04d", "#b8ac92", "#a52f4d", "#4a6075"];

let currentUser = null;
let usersById = new Map();
let allTasks = [];
let activeFilter = "all";
let searchTerm = "";
let isAdmin = false;

const currentUserNameEl = document.getElementById("current-user-name");
const currentUserAvatarEl = document.getElementById("current-user-avatar");
const logoutBtn = document.getElementById("logout-btn");
const editNameBtn = document.getElementById("edit-name-btn");
const calendarBtn = document.getElementById("calendar-btn");
const toggleFormBtn = document.getElementById("toggle-form-btn");
const taskModalBackdrop = document.getElementById("task-modal-backdrop");
const taskCancelBtn = document.getElementById("task-cancel-btn");
const taskForm = document.getElementById("task-form");
const taskError = document.getElementById("task-error");
const taskSubmitBtn = document.getElementById("task-submit-btn");
const assignedByRow = document.getElementById("assigned-by-row");
const assignerSelect = document.getElementById("task-assigner");
const assigneeSelect = document.getElementById("task-assignee");
const activeList = document.getElementById("active-task-list");
const pastList = document.getElementById("past-task-list");
const activeCountEl = document.getElementById("active-count");
const pastCountEl = document.getElementById("past-count");
const tabs = document.querySelectorAll(".tab");
const searchInput = document.getElementById("search-input");
const toastStack = document.getElementById("toast-stack");
const confirmBackdrop = document.getElementById("confirm-modal-backdrop");
const confirmTitle = document.getElementById("confirm-modal-title");
const confirmOkBtn = document.getElementById("confirm-modal-ok");
const confirmCancelBtn = document.getElementById("confirm-modal-cancel");

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.href = "index.html";
    return;
  }
  currentUser = user;
  isAdmin = ADMIN_UIDS.includes(user.uid);
  assignedByRow.style.display = isAdmin ? "" : "none";
  try {
    await ensureUserProfile(user);
  } catch (err) {
    console.error("Could not create/verify profile:", err);
  }
  subscribeUsers();
  subscribeTasks();
  initCalendarConnection();
});

async function initCalendarConnection() {
  const wasConnected = await getConnectedFlag(currentUser.uid).catch(() => false);
  if (wasConnected) {
    const reconnected = await trySilentReconnect();
    if (reconnected) {
      updateCalendarButton();
      syncCalendarNow();
    } else {
      // Consent lapsed or this is a new browser — fall back to needing a click.
      await setConnectedFlag(currentUser.uid, false).catch(() => {});
      updateCalendarButton();
    }
  } else {
    updateCalendarButton();
  }
}

function updateCalendarButton() {
  calendarBtn.textContent = isConnectedThisSession()
    ? "Calendar connected ✓"
    : "Connect Google Calendar";
}

function syncCalendarNow() {
  if (!isConnectedThisSession() || !currentUser) return;
  reconcileCalendar(currentUser.uid, allTasks).catch((err) => {
    console.error("Calendar sync failed:", err);
  });
}

calendarBtn.addEventListener("click", async () => {
  if (isConnectedThisSession()) {
    disconnectThisSession();
    await setConnectedFlag(currentUser.uid, false).catch(() => {});
    updateCalendarButton();
    showToast("Google Calendar disconnected for this session.");
    return;
  }
  try {
    await connectGoogleCalendar();
    await setConnectedFlag(currentUser.uid, true);
    updateCalendarButton();
    syncCalendarNow();
    showToast("Google Calendar connected — syncing your tasks.", "success");
  } catch (err) {
    showToast("Could not connect Google Calendar: " + err.message, "error");
  }
});

logoutBtn.addEventListener("click", () => signOut(auth));

editNameBtn.addEventListener("click", async () => {
  const me = usersById.get(currentUser.uid);
  const newName = prompt("Your display name:", me ? me.name : "");
  if (!newName || !newName.trim()) return;
  try {
    await updateDoc(doc(db, "users", currentUser.uid), { name: newName.trim() });
    showToast("Name updated.", "success");
  } catch (err) {
    showToast("Could not update name: " + err.message, "error");
  }
});

toggleFormBtn.addEventListener("click", () => openTaskModal());
taskCancelBtn.addEventListener("click", () => closeTaskModal());
taskModalBackdrop.addEventListener("click", (e) => {
  if (e.target === taskModalBackdrop) closeTaskModal();
});

function openTaskModal() {
  taskModalBackdrop.classList.remove("hidden");
  document.getElementById("task-title").focus();
}
function closeTaskModal() {
  taskModalBackdrop.classList.add("hidden");
  taskForm.reset();
  taskError.textContent = "";
  assigneeSelect.value = currentUser.uid;
  if (isAdmin) assignerSelect.value = currentUser.uid;
}

tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    tabs.forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    activeFilter = tab.dataset.filter;
    render();
  });
});

searchInput.addEventListener("input", () => {
  searchTerm = searchInput.value.trim().toLowerCase();
  render();
});

function subscribeUsers() {
  const q = query(collection(db, "users"), orderBy("name"));
  onSnapshot(q, (snap) => {
    usersById = new Map();
    assigneeSelect.innerHTML = "";
    assignerSelect.innerHTML = "";
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      usersById.set(docSnap.id, data);

      const assigneeOpt = document.createElement("option");
      assigneeOpt.value = docSnap.id;
      assigneeOpt.textContent = docSnap.id === currentUser.uid ? `${data.name} (me)` : data.name;
      assigneeSelect.appendChild(assigneeOpt);

      if (isAdmin) {
        const assignerOpt = document.createElement("option");
        assignerOpt.value = docSnap.id;
        assignerOpt.textContent = docSnap.id === currentUser.uid ? `${data.name} (me)` : data.name;
        assignerSelect.appendChild(assignerOpt);
      }
    });
    if (currentUser) {
      assigneeSelect.value = currentUser.uid;
      if (isAdmin) assignerSelect.value = currentUser.uid;
      const me = usersById.get(currentUser.uid);
      const myName = me ? me.name : currentUser.email;
      currentUserNameEl.textContent = myName;
      currentUserAvatarEl.textContent = initialsOf(myName);
      currentUserAvatarEl.style.background = colorFor(currentUser.uid);
    }
    render();
  });
}

function subscribeTasks() {
  const q = query(collection(db, "tasks"), orderBy("deadline"));
  onSnapshot(q, (snap) => {
    allTasks = [];
    snap.forEach((docSnap) => allTasks.push({ id: docSnap.id, ...docSnap.data() }));
    render();
    syncCalendarNow();
  }, (err) => {
    activeList.innerHTML = `<div class="empty-state">Failed to load tasks: ${escapeHtml(err.message)}</div>`;
  });
}

taskForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  taskError.textContent = "";
  taskSubmitBtn.disabled = true;
  taskSubmitBtn.innerHTML = '<span class="spinner"></span>Creating…';

  const title = document.getElementById("task-title").value.trim();
  const description = document.getElementById("task-desc").value.trim();
  const assigneeUid = assigneeSelect.value;
  const deadline = document.getElementById("task-deadline").value;

  if (!title || !assigneeUid || !deadline) {
    taskError.textContent = "Please fill in all required fields.";
    taskSubmitBtn.disabled = false;
    taskSubmitBtn.textContent = "Create task";
    return;
  }

  const assignee = usersById.get(assigneeUid);
  const me = usersById.get(currentUser.uid);

  // Normally the assigner is always whoever is creating the task. Only an
  // admin account (ADMIN_UIDS) can log a task as assigned by someone else;
  // createdByUid always records who actually entered it, so there's still
  // a true audit trail even when assignedByUid is overridden.
  let assignedByUid = currentUser.uid;
  let assignedByName = me ? me.name : currentUser.email;
  if (isAdmin) {
    const chosenAssigner = usersById.get(assignerSelect.value);
    if (chosenAssigner) {
      assignedByUid = assignerSelect.value;
      assignedByName = chosenAssigner.name;
    }
  }

  try {
    await addDoc(collection(db, "tasks"), {
      title,
      description,
      createdByUid: currentUser.uid,
      assignedByUid,
      assignedByName,
      assignedToUid: assigneeUid,
      assignedToName: assignee ? assignee.name : "Unknown",
      deadline,
      status: "active",
      createdAt: serverTimestamp(),
      completedAt: null
    });
    closeTaskModal();
    showToast("Task created.", "success");
  } catch (err) {
    taskError.textContent = "Could not create task: " + err.message;
  } finally {
    taskSubmitBtn.disabled = false;
    taskSubmitBtn.textContent = "Create task";
  }
});

function isOverdue(task) {
  if (task.status !== "active") return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return new Date(task.deadline) < today;
}

function isDueSoon(task) {
  if (task.status !== "active" || isOverdue(task)) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = (new Date(task.deadline) - today) / 86400000;
  return diffDays <= 2;
}

function matchesFilter(task) {
  if (activeFilter === "to-me" && task.assignedToUid !== currentUser.uid) return false;
  if (activeFilter === "by-me" && task.assignedByUid !== currentUser.uid) return false;
  if (searchTerm) {
    const haystack = `${task.title} ${task.description || ""} ${task.assignedToName} ${task.assignedByName}`.toLowerCase();
    if (!haystack.includes(searchTerm)) return false;
  }
  return true;
}

// Only the person a task is assigned to (or an admin) can mark it
// complete/reopen it — the assigner can't close out someone else's task.
function canModify(task) {
  return isAdmin || task.assignedToUid === currentUser.uid;
}

function canDelete(task) {
  return isAdmin
    || task.assignedByUid === currentUser.uid
    || task.createdByUid === currentUser.uid;
}

function formatDate(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function formatCreatedAt(createdAt) {
  // createdAt is a Firestore Timestamp; it reads as null for a brief instant
  // right after creation (before the server confirms it), so fall back to
  // "just now" instead of hiding the field.
  if (!createdAt) return "just now";
  const d = createdAt.toDate ? createdAt.toDate() : new Date(createdAt);
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function relativeDueLabel(task) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(task.deadline + "T00:00:00");
  const diffDays = Math.round((due - today) / 86400000);
  if (diffDays === 0) return "Due today";
  if (diffDays === 1) return "Due tomorrow";
  if (diffDays === -1) return "1 day overdue";
  if (diffDays < -1) return `${Math.abs(diffDays)} days overdue`;
  return `Due ${formatDate(task.deadline)}`;
}

function initialsOf(name) {
  if (!name) return "?";
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join("");
}

function colorFor(uid) {
  let hash = 0;
  for (let i = 0; i < uid.length; i++) hash = (hash * 31 + uid.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

function avatarHtml(uid, name) {
  return `<span class="avatar sm" style="background:${colorFor(uid)}">${escapeHtml(initialsOf(name))}</span>`;
}

function taskCardHtml(task) {
  const overdue = isOverdue(task);
  const soon = isDueSoon(task);
  const done = task.status === "done";
  const tagClass = done ? "done" : overdue ? "overdue" : soon ? "soon" : "";
  const tagText = done ? "Completed" : relativeDueLabel(task);

  let actions = "";
  if (!done && canModify(task)) {
    actions += `<button class="btn-small success" data-action="complete" data-id="${task.id}">Mark complete</button>`;
  }
  if (done && canModify(task)) {
    actions += `<button class="btn-small" data-action="reopen" data-id="${task.id}">Reopen</button>`;
  }
  if (canDelete(task)) {
    actions += `<button class="btn-small danger" data-action="delete" data-id="${task.id}" data-title="${escapeHtml(task.title)}">Delete</button>`;
  }

  return `
    <div class="task-card ${overdue ? "overdue" : ""} ${done ? "done" : ""}">
      <div class="task-top">
        <div>
          <p class="task-title">${escapeHtml(task.title)}</p>
          ${task.description ? `<p class="task-desc">${escapeHtml(task.description)}</p>` : ""}
        </div>
        <span class="deadline-tag ${tagClass}">${tagText}</span>
      </div>
      <div class="task-meta">
        <span class="meta-item">${avatarHtml(task.assignedByUid, task.assignedByName)} Assigned by <b>${escapeHtml(task.assignedByName)}</b></span>
        <span class="meta-item">${avatarHtml(task.assignedToUid, task.assignedToName)} Assigned to <b>${escapeHtml(task.assignedToName)}</b></span>
        <span class="meta-item">Assigned on <b>${formatCreatedAt(task.createdAt)}</b></span>
      </div>
      <div class="task-actions">${actions}</div>
    </div>
  `;
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str || "";
  return div.innerHTML;
}

function render() {
  if (!currentUser) return;

  const filtered = allTasks.filter(matchesFilter);
  const active = filtered.filter((t) => t.status !== "done")
    .sort((a, b) => (a.deadline > b.deadline ? 1 : -1));
  const past = filtered.filter((t) => t.status === "done")
    .sort((a, b) => (a.deadline < b.deadline ? 1 : -1));

  activeCountEl.textContent = active.length;
  pastCountEl.textContent = past.length;

  activeList.innerHTML = active.length
    ? active.map(taskCardHtml).join("")
    : '<div class="empty-state"><span class="empty-icon">✓</span>No active tasks.</div>';

  pastList.innerHTML = past.length
    ? past.map(taskCardHtml).join("")
    : '<div class="empty-state"><span class="empty-icon">○</span>No past tasks.</div>';
}

let pendingDeleteId = null;

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const id = btn.dataset.id;
  const action = btn.dataset.action;
  const ref = doc(db, "tasks", id);

  try {
    if (action === "complete") {
      await updateDoc(ref, { status: "done", completedAt: serverTimestamp() });
      showToast("Task marked complete.", "success");
    } else if (action === "reopen") {
      await updateDoc(ref, { status: "active", completedAt: null });
      showToast("Task reopened.", "success");
    } else if (action === "delete") {
      pendingDeleteId = id;
      confirmTitle.textContent = `Delete "${btn.dataset.title}"?`;
      confirmBackdrop.classList.remove("hidden");
    }
  } catch (err) {
    showToast("Action failed: " + err.message, "error");
  }
});

confirmCancelBtn.addEventListener("click", () => {
  pendingDeleteId = null;
  confirmBackdrop.classList.add("hidden");
});
confirmBackdrop.addEventListener("click", (e) => {
  if (e.target === confirmBackdrop) {
    pendingDeleteId = null;
    confirmBackdrop.classList.add("hidden");
  }
});
confirmOkBtn.addEventListener("click", async () => {
  if (!pendingDeleteId) return;
  const id = pendingDeleteId;
  pendingDeleteId = null;
  confirmBackdrop.classList.add("hidden");
  try {
    await deleteDoc(doc(db, "tasks", id));
    showToast("Task deleted.", "success");
  } catch (err) {
    showToast("Could not delete task: " + err.message, "error");
  }
});

function showToast(message, type = "") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  toastStack.appendChild(el);
  setTimeout(() => {
    el.style.transition = "opacity 0.3s ease";
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 300);
  }, 3200);
}
