# Part Out Project
## Prerequisites
1. Create a `.env` file using `.env.example` as a reference. Keep existing keys if you already have one.
2. Run `npm install`
3. Use local MongoDB or configure Atlas below. For local MongoDB at `mongodb://localhost:27017/partOutDB`, run `brew services start mongodb-community` on macOS with Homebrew. The app creates collections/indexes automatically; no database reset is needed.

Teammates can run the app without Google credentials or signing in. Local development opens the shared guest workspace by default. Keep `REBRICKABLE_API_KEY` configured to import sets; `BRICKSET_API_KEY` is needed for Brickset endpoints.

## Shared database with MongoDB Atlas
1. Create an Atlas project and a Free cluster for development. Do not load sample data.
2. Create a database user with `readWrite` access to the `partOutDB` database. This is separate from both your Atlas account and the app's Google accounts.
3. Add the public IP addresses of the computers running the backend to the project's IP access list.
4. Select **Connect → Drivers → Node.js**, then copy the supplied connection string into `MONGODB_URI` in your local `.env`. Replace the username/password placeholders and include `/partOutDB` before the `?` query string. Percent-encode special characters in the username/password. Keep the remaining Atlas-supplied options.
5. Restart `npm run dev`. Both application data and login sessions use `MONGODB_URI`; no new packages or database model changes are needed.

Example shape (use your cluster's actual URI):

```dotenv
MONGODB_URI=mongodb+srv://USERNAME:PASSWORD@YOUR_CLUSTER.mongodb.net/partOutDB?retryWrites=true&w=majority
```

Keep real credentials in `.env`, which is ignored by Git. Each teammate can use their own database user targeting the same cluster and database. With guest access enabled, all signed-out visitors to that database share the same guest projects and can change them. Signed-in users still see only their personal projects.

Switching the URI does not copy local data into Atlas. Start with an empty shared database or migrate the local users, projects, and part lots together to preserve ownership IDs. You will need to sign in again against a new database. The existing `resetSchema.js` script is local-only and does not reset Atlas.

The backend still runs on each developer's machine; deploying a single shared website is a separate step. See [Atlas connection instructions](https://www.mongodb.com/docs/atlas/connect-to-database-deployment/).

## Google sign-in setup (optional locally)
1. In Google Auth Platform, create or reuse a **Web application** OAuth client.
2. Add `http://localhost:3000/auth/google/callback` to its authorized redirect URIs. Keep any Postman callback you still use.
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL` in `.env`.
4. Generate a session secret with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and put the output in `SESSION_SECRET`.
5. The app requests only `openid email profile`. Keep secrets out of Git.

Google accounts are matched by Google's stable subject ID (`googleId`). Each gets a local MongoDB user ID and a default `user` role. Generated `google_<sub>` usernames preserve compatibility with the existing unique username index. Passwords and Google tokens are not stored. Existing projects owned by the old hardcoded user ID are preserved but are not automatically assigned to a new account.

Login uses a 24-hour HttpOnly, SameSite=Lax session cookie, with sessions stored in MongoDB's `sessions` collection. OAuth state and nonce are checked by Passport. User roles are loaded from MongoDB on each authenticated request.

For deployment, use HTTPS and set `NODE_ENV=production` (enables Secure cookies). Register the deployed callback in Google and update `GOOGLE_CALLBACK_URL`. Set `TRUST_PROXY=1` only when behind one trusted reverse proxy that supplies the original request protocol.

## Optional sign-in during development
Guest access is enabled by default outside production, even when `ALLOW_GUEST_ACCESS` is absent from `.env`. Signed-out visitors share one guest workspace, using the original development owner ID, so pre-auth projects appear there. Guests can create, view, rename, update, and delete guest projects, but cannot access projects owned by Google accounts. Signing in switches to personal projects; signing out returns to the guest workspace. Guest projects are not automatically transferred on sign-in.

Google credentials and `SESSION_SECRET` are optional for local guest development. Without complete Google credentials, the sign-in link is hidden. Without `SESSION_SECRET`, a random secret is generated at startup; sessions then expire on restart, but guest projects remain in MongoDB. CSRF protection stays enabled. Set `ALLOW_GUEST_ACCESS=false` to require login locally. Production (`NODE_ENV=production`) always requires login, Google configuration, and a persistent session secret.

## Auth endpoints
| Endpoint | Behavior |
| --- | --- |
| `GET /auth/google` | Starts Google sign-in in the browser. |
| `GET /auth/google/callback` | Completes sign-in and redirects home; failures redirect to `/?authError=google`. |
| `GET /auth/me` | Returns `{ user: { id, displayName, email, role }, isGuest, googleSignInAvailable, csrfToken }`, or 401 when signed out with guest access disabled. |
| `POST /auth/logout` | Requires the session cookie and CSRF token; destroys the session and returns 204. |

All `/projects` endpoints require a signed-in user or the default development guest workspace. Project-specific endpoints check ownership; admins may also view and delete other users' projects. Only owners may rename projects or update quantities. For POST/PUT/PATCH/DELETE requests, send `X-CSRF-Token` using the token returned by `/auth/me`; the frontend does this automatically. Postman must send the app's session cookie and CSRF token too: a Google access token alone does not authenticate to this app.

## App roles and admin dashboard
New Google accounts always receive the `user` role. To assign an admin, first have that person sign in once, then find their document in the database's `users` collection (verify their email and `_id`) and change `role` from `user` to `admin`. These are application roles, separate from Atlas database credentials. There is no public role-selection or promotion endpoint. To remove admin access, change the role back to `user`.

Refresh the app after changing a role. Admins see an **Admin dashboard** link (`/?admin=1`) with registered-user and project totals, all projects including guest projects, owner names/emails/IDs, and delete controls with confirmation. Registered-user totals include admins but exclude the synthetic guest account. Projects with missing owner records are labeled as unknown accounts; guest projects are labeled separately.

`GET /admin/projects` is admin-only. Admins can inspect another owner's parts in a read-only view and delete a project using the existing CSRF-protected `DELETE /projects/:projectId` endpoint, which also deletes its part lots. Their normal project list still contains only their own projects. Roles are loaded on every request, so removing admin access takes effect on the next request even in an existing session.

Quantity updates use `PUT /projects/:projectId/part-lots/:partLotId` with `{ "projectQuantity": 2 }`. Use the part lot's MongoDB `_id` returned by `GET /projects/:projectId/part-lots`, rather than its part ID. Imports store Rebrickable part numbers (IDs) and color IDs for image lookups. Validation happens before database writes; caught write failures trigger cleanup of the new import. Cleanup is not a database transaction and cannot guarantee rollback during a process crash or database outage.

## To Run
1. `npm run dev`
2. Open `http://localhost:3000` in a browser tab and work as a guest. If Google is configured, you can optionally click **Sign in with Google**. For Google login, use the same hostname as your callback (not `127.0.0.1`).
3. Enter a set number (e.g. `30730`) and click "Create Project".

## Tests
Run `npm test`. Auth tests use fake Google token responses and an in-memory user/session store; they do not contact Google or change your database.

Part quantities save automatically when you press **+** or **-**, or pause typing for 400 ms. Each changed row shows **Saving...**, **Saved**, or an error with **Retry save**. Quantities must be whole numbers between zero and the target. The page warns before leaving with unsaved changes.

The parts page shows collected pieces against the total required, with a progress bar updated after successful saves. Completed parts have muted styling and a checkmark, and move to a **Completed** section after the row has no pending edits, keyboard focus, or pointer hover. **Hide completed** hides finished rows; uncheck it to review or correct quantities. Reducing a completed quantity returns that row to the remaining list after saving and leaving the row. Admin read-only views show the same progress and grouping without quantity controls.

For a manual smoke test, sign in, check `/auth/me`, create a project, change a quantity, wait for **Saved**, and reload to confirm the count persists. Try rapid clicks and temporarily disconnect the network to check the error and retry behavior. After logout, confirm the guest workspace returns (or `/projects` returns 401 when `ALLOW_GUEST_ACCESS=false`). Use another Google account in a separate browser session to confirm it cannot view or modify the first account's project.

## To Reset Database
`node resetSchema.js` **deletes all users, projects, and part lots**. This is optional and is not part of normal setup or updating the app.
