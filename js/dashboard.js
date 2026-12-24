import { auth, db } from "./firebase-init.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection, addDoc, updateDoc, deleteDoc, doc,
  onSnapshot, query, orderBy, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { ensureUserProfile } from "./user-profile.js";

// Keep this list in sync with the isAdmin() UID list in firestore.rules.
// Only these accounts get the "Assigned by" override in the task form.
const ADMIN_UIDS = [
  "YLiHE2o94BelO6QyvjGV3zecI5H3",
  "mWCTItSENtWxHyw5iXlGBzrIIz52",
  "82UNxYflzbZN4a190MRiRP2f5aw1",
];

let currentUser = null;
let usersById = new Map();
let allTasks = [];
let activeFilter = "all";
let isAdmin = false;

const currentUserNameEl = document.getElementById("current-user-name");
const logoutBtn = document.getElementById("logout-btn");
const editNameBtn = document.getElementById("edit-name-btn");
const toggleFormBtn = document.getElementById("toggle-form-btn");
const taskForm = document.getElementById("task-form");
const taskError = document.getElementById("task-error");
const taskSubmitBtn = document.getElementById("task-submit-btn");
const assignedByRow = document.getElementById("assigned-by-row");
const assignerSelect = document.getElementById("task-assigner");
const assigneeSelect = document.getElementById("task-assignee");
const activeList = document.getElementById("active-task-list");
const pastList = document.getElementById("past-task-list");
const tabs = document.querySelectorAll(".tab");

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
});

logoutBtn.addEventListener("click", () => signOut(auth));

editNameBtn.addEventListener("click", async () => {
  const me = usersById.get(currentUser.uid);
  const newName = prompt("Your display name:", me ? me.name : "");
  if (!newName || !newName.trim()) return;
  try {
    await updateDoc(doc(db, "users", currentUser.uid), { name: newName.trim() });
  } catch (err) {
    alert("Could not update name: " + err.message);
  }
});

toggleFormBtn.addEventListener("click", () => {
  taskForm.classList.toggle("hidden");
});

tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    tabs.forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    activeFilter = tab.dataset.filter;
    render();
  });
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
      currentUserNameEl.textContent = me ? me.name : currentUser.email;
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
  }, (err) => {
    activeList.innerHTML = `<div class="empty-state">Failed to load tasks: ${err.message}</div>`;
  });
}

taskForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  taskError.textContent = "";
  taskSubmitBtn.disabled = true;

  const title = document.getElementById("task-title").value.trim();
  const description = document.getElementById("task-desc").value.trim();
  const assigneeUid = assigneeSelect.value;
  const deadline = document.getElementById("task-deadline").value;

  if (!title || !assigneeUid || !deadline) {
    taskError.textContent = "Please fill in all required fields.";
    taskSubmitBtn.disabled = false;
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
    taskForm.reset();
    assigneeSelect.value = currentUser.uid;
    if (isAdmin) assignerSelect.value = currentUser.uid;
    taskForm.classList.add("hidden");
  } catch (err) {
    taskError.textContent = "Could not create task: " + err.message;
  } finally {
    taskSubmitBtn.disabled = false;
  }
});

function isOverdue(task) {
  if (task.status !== "active") return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return new Date(task.deadline) < today;
}

function matchesFilter(task) {
  if (activeFilter === "to-me") return task.assignedToUid === currentUser.uid;
  if (activeFilter === "by-me") return task.assignedByUid === currentUser.uid;
  return true;
}

function canModify(task) {
  return isAdmin
    || task.assignedByUid === currentUser.uid
    || task.assignedToUid === currentUser.uid
    || task.createdByUid === currentUser.uid;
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

function taskCardHtml(task) {
  const overdue = isOverdue(task);
  const done = task.status === "done";
  const tagClass = done ? "done" : overdue ? "overdue" : "";
  const tagText = done ? "Completed" : overdue ? "Overdue" : `Due ${formatDate(task.deadline)}`;

  let actions = "";
  if (!done && canModify(task)) {
    actions += `<button class="btn-small success" data-action="complete" data-id="${task.id}">Mark complete</button>`;
  }
  if (done && canModify(task)) {
    actions += `<button class="btn-small" data-action="reopen" data-id="${task.id}">Reopen</button>`;
  }
  if (canDelete(task)) {
    actions += `<button class="btn-small danger" data-action="delete" data-id="${task.id}">Delete</button>`;
  }

  return `
    <div class="task-card ${overdue ? "overdue" : ""}">
      <div class="task-top">
        <div>
          <p class="task-title">${escapeHtml(task.title)}</p>
          ${task.description ? `<p class="task-desc">${escapeHtml(task.description)}</p>` : ""}
        </div>
        <span class="deadline-tag ${tagClass}">${tagText}</span>
      </div>
      <div class="task-meta">
        <span>Assigned by <b>${escapeHtml(task.assignedByName)}</b></span>
        <span>Assigned to <b>${escapeHtml(task.assignedToName)}</b></span>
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

  activeList.innerHTML = active.length
    ? active.map(taskCardHtml).join("")
    : '<div class="empty-state">No active tasks.</div>';

  pastList.innerHTML = past.length
    ? past.map(taskCardHtml).join("")
    : '<div class="empty-state">No past tasks.</div>';
}

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const id = btn.dataset.id;
  const action = btn.dataset.action;
  const ref = doc(db, "tasks", id);

  try {
    if (action === "complete") {
      await updateDoc(ref, { status: "done", completedAt: serverTimestamp() });
    } else if (action === "reopen") {
      await updateDoc(ref, { status: "active", completedAt: null });
    } else if (action === "delete") {
      if (confirm("Delete this task permanently?")) {
        await deleteDoc(ref);
      }
    }
  } catch (err) {
    alert("Action failed: " + err.message);
  }
});
