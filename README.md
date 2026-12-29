# Bathla Task Manager

A lightweight, Jira-style task tracker for Bathla employees — assign-by, assign-to,
deadlines, active vs. past tasks, and self-assignment. Hosted as a static site on
GitHub Pages, with real per-employee login and a live database via Firebase (free tier).

## Why Firebase

GitHub Pages only serves static files — there's no server to run a login system or
database on. Firebase provides both (Authentication + Firestore) on its free Spark
plan, while the actual web pages stay on GitHub Pages. The Firebase config values in
`js/firebase-init.js` are public client identifiers, not secrets — the real security
boundary is `firestore.rules` (below) plus Firebase Authentication, not hiding that file.

## One-time setup

### 1. Create the Firebase project

1. Go to [console.firebase.google.com](https://console.firebase.google.com) → **Add project**.
2. Name it (e.g. `bathla-task-manager`). Google Analytics is optional — you can skip it.

### 2. Enable email/password login

1. In the Firebase console: **Build → Authentication → Get started**.
2. Under **Sign-in method**, enable **Email/Password**.

### 3. Create Firestore database

1. **Build → Firestore Database → Create database**.
2. Choose **Start in production mode** (not test mode) and pick a region close to you.
3. Once created, go to the **Rules** tab, delete the default contents, and paste in
   the contents of [`firestore.rules`](./firestore.rules) from this repo. Click **Publish**.

### 4. Register the web app and get your config

1. In the Firebase console: **Project settings** (gear icon) → scroll to **Your apps** → click the **</>** (web) icon.
2. Give it a nickname (e.g. "Task Manager Web"), no need to set up Firebase Hosting.
3. Copy the `firebaseConfig` object it gives you.
4. Open [`js/firebase-init.js`](./js/firebase-init.js) in this repo and replace the
   `REPLACE_ME` placeholders with your actual values. Commit and push.

### 5. Add employees

There is **no public sign-up page** by design — only an admin can create accounts,
so random visitors to your public GitHub Pages site can't register themselves:

1. Firebase console → **Authentication → Users → Add user**.
2. Enter the employee's email and a temporary password. Repeat for each employee.
3. Share each employee's email + temporary password with them directly (not in GitHub).
4. Tell them to log in once, then use **"Forgot password?"** on the login page to set
   their own password (recommended — so you, the admin, no longer know their password).

The first time each employee logs in, the app automatically creates their profile
(name guessed from their email) so they show up in the "Assign to" dropdown. They can't
currently rename themselves in the UI — if you want that, it's a small addition
(edit the `users/{uid}` document's `name` field directly in Firestore for now).

### 6. Enable GitHub Pages

1. This repo → **Settings → Pages**.
2. Source: **Deploy from a branch**, branch: **main**, folder: **/ (root)**.
3. Save. Your site will be live at `https://tannitadigpati7-bit.github.io/bathla-task-manager/`
   within a minute or two.

## How it works

- **Login** (`index.html`) — employees sign in with the email/password you created for
  them in Firebase. No self-registration.
- **Dashboard** (`dashboard.html`) — create tasks (title, description, assignee,
  deadline), see active and past tasks, filter by "assigned to me" / "assigned by me",
  mark tasks complete, reopen them, or delete ones you created. Employees can assign
  tasks to themselves or to any other employee.
- Data lives in two Firestore collections:
  - `users/{uid}` — `{ name, email, createdAt }`, one doc per employee, created
    automatically on first login.
  - `tasks/{taskId}` — `{ title, description, assignedByUid, assignedByName,
    assignedToUid, assignedToName, deadline, status, createdAt, completedAt }`.
- Everything updates live across employees (Firestore real-time listeners) — no refresh needed.

## Security notes

- `firestore.rules` restricts: anyone signed in can read tasks and the employee
  directory; you can only create a task as yourself; only the assigner or assignee
  can update a task (complete/reopen); only the original assigner can delete it.
- Because sign-up is admin-only (step 5), there's no open door for outsiders to
  create an account on your public repo's live site.
- If an employee leaves, delete their user in Firebase console → Authentication,
  and optionally delete their `users/{uid}` Firestore doc.

## Making someone an admin

Admins can log a task as "assigned by" someone other than themselves (e.g. entering
a task on a manager's behalf). Everyone else can only create tasks as themselves —
this is enforced in `firestore.rules`, not just hidden in the UI.

1. Firebase console → **Authentication → Users**, find the account, copy its **User UID**.
2. In `firestore.rules`, add it inside the `isAdmin()` function's list, e.g.:
   ```
   function isAdmin() {
     return request.auth.uid in [
       "abc123yourActualUid"
     ];
   }
   ```
   Publish the updated rules in the Firestore **Rules** tab.
3. In `js/dashboard.js`, add the same UID to the `ADMIN_UIDS` array near the top of the file.
4. Commit and push both files.

Admins get an extra "Assigned by" dropdown in the task form. Every task still records
`createdByUid` — the account that actually entered it — so there's always a real
audit trail even for tasks logged on someone else's behalf.

## Google Calendar sync setup

Employees can click "Connect Google Calendar" on the dashboard to sync their active
tasks to their own primary Google Calendar as all-day events on the deadline date.
Sync is live while the dashboard tab is open, and reconciles (catches up on anything
that changed) the moment the tab is reopened — see the main conversation for why a
tab needs to be open at all (GitHub Pages has no server to push updates in the
background).

This needs a Google OAuth Client ID, one-time setup in Google Cloud Console:

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and select
   the same project Firebase created for you (it's the same project — Firebase
   projects are Google Cloud projects).
2. **APIs & Services → Library** → search **"Google Calendar API"** → **Enable**.
3. **APIs & Services → OAuth consent screen**:
   - User type: **Internal** (available because this project's org is `bathla.com`
     Google Workspace — this skips Google's public-app verification process and
     restricts login to `@bathla.com` accounts only).
   - Fill in an app name (e.g. "Bathla Task Manager") and support email. Save.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**.
   - Authorized JavaScript origins: add
     `https://tannitadigpati7-bit.github.io`.
   - Create, then copy the **Client ID** (ends in `.apps.googleusercontent.com`).
5. Open [`js/google-config.js`](./js/google-config.js) in this repo and replace
   `REPLACE_ME.apps.googleusercontent.com` with that Client ID. Commit and push.

Because the consent screen is set to Internal, only `@bathla.com` Google accounts
can grant access — nobody outside the organization can connect a calendar.

Each employee's calendar connection and the mapping of task → calendar event are
stored under `users/{uid}/calendarLinks/{taskId}`, readable/writable only by that
employee (see `firestore.rules`). Completing a task removes its calendar event;
reopening it recreates one.

## Local development

No build step — open `index.html` directly, or serve the folder with any static
server (e.g. `npx serve .`), after filling in `js/firebase-init.js`.
