const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const session = require('express-session');
const mongoose = require('mongoose');
const configureAuth = require('../config/auth');
const User = require('../models/User');
const Project = require('../models/Project');
const PartLot = require('../models/PartLot');
const updatePartQuantity = require('../routes/updatePartQuantity');
const deleteProject = require('../routes/deleteProject');
const adminRouter = require('../routes/admin');
const verifySession = require('../middleware/verifySession');
const verifyRoles = require('../middleware/verifyRoles');
const verifyProjectAccess = require('../middleware/verifyProjectAccess');
const { verifyCsrf } = require('../middleware/verifyCsrf');

const env = {
  ALLOW_GUEST_ACCESS: 'false',
  GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'test-client-secret',
  GOOGLE_CALLBACK_URL: 'http://localhost:3000/auth/google/callback',
  SESSION_SECRET: 'a-test-session-secret-at-least-32-characters'
};

async function setup(t, overrides = {}) {
  const users = new Map();
  const projects = new Map();
  const userModel = {
    async findOneAndUpdate(filter, update) {
      let user = [...users.values()].find(item => item.googleId === filter.googleId);
      if (!user) user = new User({ googleId: filter.googleId, ...update.$setOnInsert });
      Object.assign(user, update.$set);
      await user.validate();
      users.set(user._id.toString(), user);
      return user;
    },
    async findById(id) { return users.get(id) || null; }
  };
  t.mock.method(Project, 'findById', async id => projects.get(id) || null);
  const store = new session.MemoryStore();
  const app = express();
  app.use(express.json());
  const passport = configureAuth(app, { env: { ...env, ...overrides }, store, userModel });
  app.use('/admin', adminRouter);
  app.use('/projects', verifySession, verifyRoles('admin', 'user'), verifyCsrf);
  app.use('/projects/:projectId', verifyProjectAccess);
  app.get('/projects', (req, res) => res.json({
    projects: [...projects.values()].filter(project => project.userId.toString() === req.userId.toString())
  }));
  app.post('/projects', (req, res) => res.status(201).json({ userId: req.userId }));
  app.get('/projects/:projectId', (req, res) => res.json(req.project));
  app.put('/projects/:projectId', (req, res) => res.json({ userId: req.userId }));
  app.put('/projects/:projectId/part-lots/:partLotId', updatePartQuantity);
  app.delete('/projects/:projectId', deleteProject);
  app.use((error, req, res, next) => res.status(500).json({ error: 'Test server failure' }));

  // Only the HTTPS token exchange is mocked. The real Passport strategy still
  // validates state, nonce, issuer, audience, expiration and creates the session.
  const codes = new Map();
  let tokenExchanges = 0;
  if (passport._strategy('google')) passport._strategy('google')._oauth2.getOAuthAccessToken = (code, params, done) => {
    tokenExchanges++;
    const claims = codes.get(code);
    if (!claims) return done(new Error('Unknown test authorization code'));
    const token = ['test-header', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'test-signature'].join('.');
    done(null, 'test-access-token', undefined, { id_token: token });
  };

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    store.clear();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  function browser() {
    let cookie = '';
    return {
      get cookie() { return cookie; },
      async request(path, options = {}) {
        const headers = new Headers(options.headers);
        if (cookie && !headers.has('Cookie')) headers.set('Cookie', cookie);
        const response = await fetch(base + path, { ...options, headers, redirect: 'manual' });
        for (const value of response.headers.getSetCookie()) {
          if (value.startsWith('partout.sid=')) cookie = value.split(';')[0];
        }
        return response;
      }
    };
  }
  async function begin(client) {
    const response = await client.request('/auth/google');
    assert.equal(response.status, 302);
    const url = new URL(response.headers.get('Location'));
    return { response, url, state: url.searchParams.get('state'), nonce: url.searchParams.get('nonce') };
  }
  async function finish(client, flow, claims = {}) {
    const code = `code-${codes.size}`;
    codes.set(code, {
      iss: 'https://accounts.google.com',
      aud: env.GOOGLE_CLIENT_ID,
      sub: 'google-user-1',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      nonce: flow.nonce,
      email: 'person@example.com',
      name: 'Test Person',
      ...claims
    });
    return client.request(`/auth/google/callback?code=${code}&state=${encodeURIComponent(flow.state)}`);
  }
  async function login(client, claims) {
    const flow = await begin(client);
    const response = await finish(client, flow, claims);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('Location'), '/');
    return (await client.request('/auth/me')).json();
  }
  return { users, projects, store, browser, begin, finish, login, tokenExchanges: () => tokenExchanges };
}

test('signed-out requests are rejected and do not create sessions', async t => {
  const h = await setup(t);
  const client = h.browser();
  for (const [method, path] of [
    ['GET', '/auth/me'], ['GET', '/projects'], ['POST', '/projects'],
    ['PUT', '/projects/507f1f77bcf86cd799439011'], ['POST', '/auth/logout'],
    ['GET', '/admin/projects'], ['DELETE', '/projects/507f1f77bcf86cd799439011']
  ]) {
    const response = await client.request(path, { method });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('Set-Cookie'), null);
  }
});

test('Google redirect requests basic scopes, state and nonce with a protected cookie', async t => {
  const h = await setup(t);
  const { response, url, state, nonce } = await h.begin(h.browser());
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('redirect_uri'), env.GOOGLE_CALLBACK_URL);
  assert.equal(url.searchParams.get('client_id'), env.GOOGLE_CLIENT_ID);
  assert.equal(url.searchParams.get('scope'), 'openid email profile');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.ok(state && nonce);
  assert.equal(url.searchParams.has('client_secret'), false);
  assert.match(response.headers.get('Set-Cookie'), /HttpOnly/);
  assert.match(response.headers.get('Set-Cookie'), /SameSite=Lax/);
});

test('missing or incorrect OAuth state is rejected before exchanging the code', async t => {
  const h = await setup(t);
  const client = h.browser();
  const flow = await h.begin(client);
  const failed = await h.finish(client, { ...flow, state: 'forged-state' });
  assert.equal(failed.headers.get('Location'), '/?authError=google');
  const withoutCookie = await h.finish(h.browser(), flow);
  assert.equal(withoutCookie.headers.get('Location'), '/?authError=google');
  assert.equal(h.tokenExchanges(), 0);
  assert.equal(h.users.size, 0);
});

test('cancelled and incomplete callbacks return a safe sign-in error', async t => {
  const h = await setup(t);
  for (const query of ['', '?error=access_denied', '?code=unknown']) {
    const response = await h.browser().request('/auth/google/callback' + query);
    assert.equal(response.headers.get('Location'), '/?authError=google');
  }
  assert.equal(h.users.size, 0);
});

test('login creates a local user, rotates the session, and returns only public account fields', async t => {
  const h = await setup(t);
  const client = h.browser();
  const flow = await h.begin(client);
  const oldCookie = client.cookie;
  assert.equal((await h.finish(client, flow)).headers.get('Location'), '/');
  assert.notEqual(client.cookie, oldCookie);
  const response = await client.request('/auth/me');
  const { user, csrfToken } = await response.json();
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(user.role, 'user');
  assert.equal(user.displayName, 'Test Person');
  assert.deepEqual(Object.keys(user).sort(), ['displayName', 'email', 'id', 'role']);
  assert.match(csrfToken, /^[a-f0-9]{64}$/);
  assert.ok(mongoose.Types.ObjectId.isValid(user.id));
  assert.equal(h.users.get(user.id).username, 'google_google-user-1');
  const stale = await h.browser().request('/auth/me', { headers: { Cookie: oldCookie } });
  assert.equal(stale.status, 401);
  const replay = await h.finish(client, flow);
  assert.equal(replay.headers.get('Location'), '/?authError=google');
});

test('repeat login preserves the local ID and role; equal emails do not link different Google accounts', async t => {
  const h = await setup(t);
  const client = h.browser();
  const first = await h.login(client);
  h.users.get(first.user.id).role = 'admin';
  const again = await h.login(client, { name: 'New Name', email: 'changed@example.com' });
  assert.equal(again.user.id, first.user.id);
  assert.equal(again.user.role, 'admin');
  assert.equal(again.user.displayName, 'New Name');
  const other = await h.login(h.browser(), { sub: 'google-user-2', email: 'changed@example.com' });
  assert.notEqual(other.user.id, first.user.id);
  assert.equal(other.user.role, 'user');
  assert.equal(h.users.size, 2);
});

test('invalid issuer, audience, expiration or nonce prevents login', async t => {
  const h = await setup(t);
  for (const claims of [
    { iss: 'https://attacker.example' }, { aud: 'another-client' },
    { exp: Math.floor(Date.now() / 1000) - 60 }, { nonce: 'wrong-nonce' }
  ]) {
    const client = h.browser();
    const flow = await h.begin(client);
    const response = await h.finish(client, flow, claims);
    assert.equal(response.headers.get('Location'), '/?authError=google');
    assert.equal((await client.request('/auth/me')).status, 401);
  }
  assert.equal(h.users.size, 0);
});

test('mutations need the session CSRF token and logout invalidates the old cookie', async t => {
  const h = await setup(t);
  const client = h.browser();
  const { user, csrfToken } = await h.login(client);
  for (const path of ['/projects', '/auth/logout']) {
    assert.equal((await client.request(path, { method: 'POST' })).status, 403);
    assert.equal((await client.request(path, { method: 'POST', headers: { 'X-CSRF-Token': 'wrong' } })).status, 403);
  }
  const mutation = await client.request('/projects', { method: 'POST', headers: { 'X-CSRF-Token': csrfToken } });
  assert.equal(mutation.status, 201);
  assert.equal((await mutation.json()).userId, user.id);
  const oldCookie = client.cookie;
  const logout = await client.request('/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': csrfToken } });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get('Set-Cookie'), /Expires=Thu, 01 Jan 1970/);
  assert.equal((await client.request('/auth/me')).status, 401);
  assert.equal((await h.browser().request('/projects', { headers: { Cookie: oldCookie } })).status, 401);
});

test('ownership blocks another account from reading or changing a project', async t => {
  const h = await setup(t);
  const owner = h.browser();
  const ownerInfo = await h.login(owner);
  const other = h.browser();
  const otherInfo = await h.login(other, { sub: 'google-user-2' });
  const projectId = new mongoose.Types.ObjectId().toString();
  h.projects.set(projectId, { _id: projectId, userId: ownerInfo.user.id });
  assert.equal((await owner.request(`/projects/${projectId}`)).status, 200);
  assert.equal((await other.request(`/projects/${projectId}`)).status, 403);
  assert.equal((await other.request(`/projects/${projectId}`, {
    method: 'PUT', headers: { 'X-CSRF-Token': otherInfo.csrfToken }
  })).status, 403);
  assert.deepEqual((await (await other.request('/projects')).json()).projects, []);
  assert.equal((await owner.request('/projects/not-an-object-id')).status, 400);
  assert.equal((await owner.request(`/projects/${new mongoose.Types.ObjectId()}`)).status, 404);
});

test('quantity saves persist valid counts and reject invalid or unauthorized changes', async t => {
  const h = await setup(t);
  const client = h.browser();
  const { user, csrfToken } = await h.login(client);
  const projectId = new mongoose.Types.ObjectId().toString();
  h.projects.set(projectId, { _id: projectId, userId: user.id });
  const part = { _id: new mongoose.Types.ObjectId(), projectId, elementId: null, targetQuantity: 3, projectQuantity: 0 };
  const sibling = { ...part, _id: new mongoose.Types.ObjectId() };
  const parts = [part, sibling];
  t.mock.method(PartLot, 'findOne', async filter => {
    const found = parts.find(lot => filter.projectId === lot.projectId && String(filter._id) === String(lot._id));
    return found ? { ...found } : null;
  });
  t.mock.method(PartLot, 'findOneAndUpdate', async (filter, update) => {
    const found = parts.find(lot => filter.projectId === lot.projectId && String(filter._id) === String(lot._id));
    if (!found) return null;
    Object.assign(found, update.$set);
    return { ...found };
  });
  const path = `/projects/${projectId}/part-lots/${part._id}`;
  const options = quantity => ({
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ projectQuantity: quantity })
  });
  for (const quantity of [1, 3, 0]) {
    const response = await client.request(path, options(quantity));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).updatedPartLot.projectQuantity, quantity);
    assert.equal(part.projectQuantity, quantity);
    assert.equal(sibling.projectQuantity, 0);
  }
  for (const quantity of [-1, 1.5, 4, '2', null, undefined]) {
    assert.equal((await client.request(path, options(quantity))).status, 400);
    assert.equal(part.projectQuantity, 0);
  }
  assert.equal((await client.request(`/projects/${projectId}/part-lots/${sibling._id}`, options(2))).status, 200);
  assert.equal(sibling.projectQuantity, 2);
  assert.equal(part.projectQuantity, 0);
  assert.equal((await client.request(`/projects/${projectId}/part-lots/${new mongoose.Types.ObjectId()}`, options(1))).status, 404);
  assert.equal((await client.request(`/projects/${projectId}/part-lots/invalid`, options(1))).status, 400);
  const anotherProjectId = new mongoose.Types.ObjectId().toString();
  h.projects.set(anotherProjectId, { _id: anotherProjectId, userId: user.id });
  assert.equal((await client.request(`/projects/${anotherProjectId}/part-lots/${part._id}`, options(1))).status, 404);
  assert.equal((await client.request(path, { ...options(1), headers: { 'Content-Type': 'application/json' } })).status, 403);
  const other = h.browser();
  const otherInfo = await h.login(other, { sub: 'google-user-2' });
  assert.equal((await other.request(path, {
    ...options(1), headers: { ...options(1).headers, 'X-CSRF-Token': otherInfo.csrfToken }
  })).status, 403);
  assert.equal(part.projectQuantity, 0);
});

test('deleted accounts lose access and roles are reloaded on each request', async t => {
  const h = await setup(t);
  const client = h.browser();
  const { user } = await h.login(client);
  h.users.get(user.id).role = 'blocked';
  assert.equal((await client.request('/projects')).status, 403);
  h.users.delete(user.id);
  assert.equal((await client.request('/auth/me')).status, 401);
});

test('admin dashboard lists all projects with owners and counts, and rejects users and guests', async t => {
  const h = await setup(t, { ALLOW_GUEST_ACCESS: 'true' });
  const admin = h.browser();
  const { user: adminUser } = await h.login(admin);
  const regular = h.browser();
  const { user: owner } = await h.login(regular, { sub: 'google-user-2', name: 'Project Owner' });
  const guest = h.browser();
  const guestInfo = await (await guest.request('/auth/me')).json();
  for (const client of [admin, regular, guest]) {
    assert.equal((await client.request('/admin/projects')).status, 403);
  }
  h.users.get(adminUser.id).role = 'admin';
  for (const userId of [owner.id, guestInfo.user.id]) {
    const id = new mongoose.Types.ObjectId().toString();
    h.projects.set(id, { _id: id, userId, projectName: 'Test project', setId: '1-1' });
  }
  t.mock.method(Project, 'find', () => ({
    select() { return this; }, sort() { return this; },
    async lean() { return [...h.projects.values()]; }
  }));
  t.mock.method(User, 'find', () => ({
    select() { return this; },
    async lean() { return [{ _id: owner.id, displayName: owner.displayName, email: owner.email }]; }
  }));
  t.mock.method(User, 'countDocuments', async () => h.users.size);
  const response = await admin.request('/admin/projects');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const data = await response.json();
  assert.equal(data.userCount, 2);
  assert.equal(data.projectCount, 2);
  assert.deepEqual(data.projects[0].owner, { _id: owner.id, displayName: owner.displayName, email: owner.email });
  assert.equal(data.projects[1].owner, null);
  assert.equal(data.projects[1].userId, guestInfo.user.id);
  // The normal project list remains personal, even for administrators.
  assert.deepEqual((await (await admin.request('/projects')).json()).projects, []);
  h.users.get(adminUser.id).role = 'user';
  assert.equal((await admin.request('/admin/projects')).status, 403);
});

test('admins can inspect and delete other projects with CSRF, but cannot edit their contents', async t => {
  const h = await setup(t, { ALLOW_GUEST_ACCESS: 'true' });
  const admin = h.browser();
  const adminInfo = await h.login(admin);
  h.users.get(adminInfo.user.id).role = 'admin';
  const owner = h.browser();
  const ownerInfo = await h.login(owner, { sub: 'google-user-2' });
  const other = h.browser();
  const otherInfo = await h.login(other, { sub: 'google-user-3' });
  const guest = h.browser();
  const guestInfo = await (await guest.request('/auth/me')).json();
  const projectId = new mongoose.Types.ObjectId().toString();
  const unrelatedId = new mongoose.Types.ObjectId().toString();
  h.projects.set(projectId, { _id: projectId, userId: ownerInfo.user.id });
  h.projects.set(unrelatedId, { _id: unrelatedId, userId: ownerInfo.user.id });
  let parts = [{ projectId }, { projectId: unrelatedId }];
  t.mock.method(Project, 'findByIdAndDelete', async id => {
    const project = h.projects.get(id);
    h.projects.delete(id);
    return project || null;
  });
  t.mock.method(PartLot, 'deleteMany', async filter => {
    parts = parts.filter(part => part.projectId !== filter.projectId);
  });
  const path = `/projects/${projectId}`;
  const adminHeaders = { 'X-CSRF-Token': adminInfo.csrfToken };
  assert.equal((await admin.request(path)).status, 200);
  assert.equal((await admin.request(path, { method: 'PUT', headers: adminHeaders })).status, 403);
  assert.equal((await admin.request(`${path}/part-lots/${new mongoose.Types.ObjectId()}`, {
    method: 'PUT', headers: adminHeaders
  })).status, 403);
  for (const [client, info] of [[other, otherInfo], [guest, guestInfo]]) {
    assert.equal((await client.request(path, {
      method: 'DELETE', headers: { 'X-CSRF-Token': info.csrfToken }
    })).status, 403);
  }
  for (const token of ['', 'wrong']) {
    assert.equal((await admin.request(path, {
      method: 'DELETE', headers: { 'X-CSRF-Token': token }
    })).status, 403);
  }
  assert.equal(h.projects.has(projectId), true);
  assert.equal(parts.length, 2);
  assert.equal((await admin.request('/projects/invalid', { method: 'DELETE', headers: adminHeaders })).status, 400);
  assert.equal((await admin.request(path, { method: 'DELETE', headers: adminHeaders })).status, 200);
  assert.equal(h.projects.has(projectId), false);
  assert.equal(h.projects.has(unrelatedId), true);
  assert.deepEqual(parts, [{ projectId: unrelatedId }]);
  assert.equal((await admin.request(path, { method: 'DELETE', headers: adminHeaders })).status, 404);
  h.users.get(adminInfo.user.id).role = 'user';
  assert.equal((await admin.request(`/projects/${unrelatedId}`, { method: 'DELETE', headers: adminHeaders })).status, 403);
  // An owner can still use the same deletion endpoint for their own project.
  assert.equal((await owner.request(`/projects/${unrelatedId}`, {
    method: 'DELETE', headers: { 'X-CSRF-Token': ownerInfo.csrfToken }
  })).status, 200);
  assert.equal(parts.length, 0);
});

test('production cookies require HTTPS and support an explicitly trusted proxy', async t => {
  const h = await setup(t, {
    NODE_ENV: 'production', TRUST_PROXY: '1', GOOGLE_CALLBACK_URL: 'https://example.com/auth/google/callback'
  });
  const response = await h.browser().request('/auth/google', { headers: { 'X-Forwarded-Proto': 'https' } });
  assert.match(response.headers.get('Set-Cookie'), /Secure/);
  assert.match(response.headers.get('Set-Cookie'), /HttpOnly/);
});

test('optional sign-in allows guest projects with CSRF protection and isolates personal projects', async t => {
  const h = await setup(t, { ALLOW_GUEST_ACCESS: 'true' });
  const guest = h.browser();
  const guestInfo = await (await guest.request('/auth/me')).json();
  assert.equal(guestInfo.isGuest, true);
  assert.equal(guestInfo.user.id, '6ac9ce390ab3d9be664c012f');
  const guestProjectId = new mongoose.Types.ObjectId().toString();
  h.projects.set(guestProjectId, { _id: guestProjectId, userId: guestInfo.user.id });
  assert.equal((await guest.request(`/projects/${guestProjectId}`)).status, 200);
  assert.equal((await guest.request('/projects', { method: 'POST' })).status, 403);
  assert.equal((await guest.request('/projects', {
    method: 'POST', headers: { 'X-CSRF-Token': guestInfo.csrfToken }
  })).status, 201);

  const personal = h.browser();
  const personalInfo = await h.login(personal);
  assert.equal(personalInfo.isGuest, false);
  const personalProjectId = new mongoose.Types.ObjectId().toString();
  h.projects.set(personalProjectId, { _id: personalProjectId, userId: personalInfo.user.id });
  assert.equal((await guest.request(`/projects/${personalProjectId}`)).status, 403);
  assert.equal((await guest.request(`/projects/${personalProjectId}`, {
    method: 'PUT', headers: { 'X-CSRF-Token': guestInfo.csrfToken }
  })).status, 403);
  assert.equal((await personal.request(`/projects/${guestProjectId}`)).status, 403);
  const list = await (await guest.request('/projects')).json();
  assert.deepEqual(list.projects.map(project => project._id), [guestProjectId]);
  assert.equal((await h.browser().request(`/projects/${guestProjectId}`)).status, 200);

  assert.equal((await personal.request('/auth/logout', {
    method: 'POST', headers: { 'X-CSRF-Token': personalInfo.csrfToken }
  })).status, 204);
  const afterLogout = await (await personal.request('/auth/me')).json();
  assert.equal(afterLogout.isGuest, true);
  assert.equal(afterLogout.user.id, guestInfo.user.id);
  assert.equal((await personal.request(`/projects/${personalProjectId}`)).status, 403);
});

test('production ignores the development guest-access flag', async t => {
  const h = await setup(t, {
    ALLOW_GUEST_ACCESS: 'true', NODE_ENV: 'production',
    GOOGLE_CALLBACK_URL: 'https://example.com/auth/google/callback'
  });
  const client = h.browser();
  assert.equal((await client.request('/auth/me')).status, 401);
  assert.equal((await client.request('/projects')).status, 401);
});

test('configuration rejects missing credentials, weak session secrets and production HTTP', () => {
  const app = express();
  const store = new session.MemoryStore();
  assert.throws(() => configureAuth(app, { env: { ALLOW_GUEST_ACCESS: 'false' }, store }), /GOOGLE_CLIENT_ID/);
  assert.throws(() => configureAuth(app, { env: { NODE_ENV: 'production' }, store }), /GOOGLE_CLIENT_ID/);
  assert.throws(() => configureAuth(app, { env: { ...env, SESSION_SECRET: 'short' }, store }), /32 characters/);
  assert.throws(() => configureAuth(app, { env: { ...env, NODE_ENV: 'production' }, store }), /HTTPS/);
});

test('teammates can use projects by default without any Google or session-secret settings', async t => {
  const h = await setup(t, {
    ALLOW_GUEST_ACCESS: undefined,
    GOOGLE_CLIENT_ID: undefined,
    GOOGLE_CLIENT_SECRET: undefined,
    GOOGLE_CALLBACK_URL: undefined,
    SESSION_SECRET: undefined
  });
  const client = h.browser();
  const response = await client.request('/auth/me');
  assert.equal(response.status, 200);
  const info = await response.json();
  assert.equal(info.isGuest, true);
  assert.equal(info.googleSignInAvailable, false);
  assert.equal((await client.request('/projects')).status, 200);
  assert.equal((await client.request('/projects', {
    method: 'POST', headers: { 'X-CSRF-Token': info.csrfToken }
  })).status, 201);
  assert.equal((await client.request('/auth/google')).status, 503);
  assert.equal((await client.request('/auth/google/callback?code=test')).status, 503);
});
