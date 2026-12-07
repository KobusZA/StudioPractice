// The HTTP surface. Thin on purpose: a handler authenticates, then asks an
// org-scoped store for something. Firm routes never name an org id - see
// store.js. /api/admin is the exception: a platform administrator names the
// company they are looking at, and those handlers do not go through the store.

import {
  getCompany, grantCompanyAccess, listCompanies, revokeCompanyAccess, setCompanyMemberRole,
} from "./admin.js";
import {
  AuthError, RateLimiter, SESSION_COOKIE, SESSION_TTL_MS,
  enterCompany, getUserSettings, inviteMember, refreshOfflineLease, resolveSession, revokeSession,
  setSessionCompany, signIn, signUp, updateUserSettings,
  platformAdminEmailsFrom,
} from "./auth.js";
import {
  ConflictError, DuplicateCodeError, IssuedError, PermissionError, ValidationError, openStore,
} from "./store.js";
import { capabilitiesFor } from "./permissions.js";
import {
  ACTIVITY_TYPES, BILLING_BASES, PROJECT_STATUSES, WRITE_DOWN_REASONS,
} from "./defaults.js";
import { withTransaction } from "./db.js";
import { MAX_UNDERLAY_BYTES, pngFromDataUrl } from "./assets.js";
import {
  HttpError, clearedCookie, createRouter, parseCookies, readJsonBody, readRawBody, sendBytes, sendJson, sessionCookie,
} from "./http.js";
import { generateVisualization, MAX_VISUALIZE_PROMPT } from "./visualize.js";
import { validDate } from "./team-report.js";

/**
 * `env` is a parameter rather than a read of `process.env` inside so that the
 * cookie rule below can be tested, which matters more than it looks: `Secure`
 * is a property of the *connection*, not of the build. A production image
 * reached over plain HTTP - a compose stack on a laptop, a container behind a
 * proxy that terminates TLS elsewhere - sets a cookie the browser then refuses
 * to store, and sign-in fails with nothing in any log to say why. So NODE_ENV is
 * the default, `COOKIE_SECURE` is the explicit answer when the two disagree, and
 * the runbook says to set it to 1 the moment there is HTTPS in front.
 */
export function createApi(pool, options = {}, env = process.env) {
  const secureCookies = options.secureCookies
    ?? envFlag(env.COOKIE_SECURE, env.NODE_ENV === "production");
  const allowedOrigins = options.allowedOrigins
    ?? String(env.ALLOWED_ORIGINS || "").split(",").filter(Boolean);
  const rateLimiter = options.rateLimiter ?? new RateLimiter();
  const openaiApiKey = options.openaiApiKey ?? env.OPENAI_API_KEY;
  const openaiFetch = options.openaiFetch ?? globalThis.fetch.bind(globalThis);
  // A Set, not a copy: a test can add an email after the server is already up
  // and the next sign-in sees it. Production passes the parsed env once.
  const platformAdminEmails = options.platformAdminEmails
    ?? platformAdminEmailsFrom(env.PLATFORM_ADMIN_EMAILS);

  const match = createRouter([
    ["POST", "/api/auth/sign-up", handleSignUp],
    ["POST", "/api/auth/sign-in", handleSignIn],
    ["POST", "/api/auth/sign-out", handleSignOut],
    ["GET", "/api/auth/session", handleSession],
    ["POST", "/api/auth/company", handleSetCompany],

    // Personal, not the firm's: follows the person's sign-in, not their
    // company. See getUserSettings/updateUserSettings in auth.js.
    ["GET", "/api/user/settings", handleGetUserSettings],
    ["PUT", "/api/user/settings", handlePutUserSettings],

    // Across every firm. The caller's own membership is irrelevant here; the
    // gate is platform_admin, checked in requirePlatformAdmin.
    ["GET", "/api/admin/companies", handleAdminListCompanies],
    ["GET", "/api/admin/companies/:orgId", handleAdminGetCompany],
    ["POST", "/api/admin/companies/:orgId/jobs/:projectId/open", handleAdminOpenJob],
    ["POST", "/api/admin/companies/:orgId/members", handleAdminGrantAccess],
    ["PATCH", "/api/admin/companies/:orgId/members/:userId", handleAdminSetMemberRole],
    ["DELETE", "/api/admin/companies/:orgId/members/:userId", handleAdminRevokeAccess],

    // A firm's own people. Owner-only to add. An existing account is attached
    // rather than refused, so one person can belong to several companies.
    ["GET", "/api/team", handleListTeam],
    ["POST", "/api/team", handleInviteTeamMember],
    ["GET", "/api/team/roster", handleTeamRoster],
    ["PATCH", "/api/team/:userId", handleUpdateTeamMember],
    ["DELETE", "/api/team/:userId", handleRemoveTeamMember],

    ["GET", "/api/projects", handleListProjects],
    ["POST", "/api/projects", handleCreateProject],
    ["GET", "/api/projects/:id", handleOpenProject],
    ["PATCH", "/api/projects/:id", handleRenameProject],
    ["DELETE", "/api/projects/:id", handleDeleteProject],
    ["POST", "/api/projects/:id/duplicate", handleDuplicateProject],
    ["POST", "/api/projects/:id/restore", handleRestoreProject],

    ["POST", "/api/projects/:id/drawing", handleAttachDrawing],
    ["POST", "/api/projects/:id/assets", handlePutUnderlay],
    ["POST", "/api/projects/:id/assets/lookup", handleLookupUnderlay],
    ["GET", "/api/assets/:id", handleGetUnderlay],
    ["GET", "/api/drawings/:id", handleGetDrawing],
    ["PUT", "/api/drawings/:id", handlePutDrawing],

    // Practice operations. The register is a separate create path from
    // /api/projects on purpose: that one is the planner's, and it requires a
    // document because a canvas with no drawing cannot be saved. A strata
    // report has no geometry and must not have to invent an empty one.
    ["GET", "/api/practice/reference", handleReference],
    ["GET", "/api/practice/drawing-previews", handleDrawingPreviews],
    ["GET", "/api/register", handleListRegister],
    ["POST", "/api/register", handleCreateRegisterProject],
    ["GET", "/api/register/:id", handleGetRegisterProject],
    ["PATCH", "/api/register/:id", handleUpdateRegisterProject],
    ["GET", "/api/projects/:id/financials", handleFinancials],
    ["GET", "/api/projects/:id/fee-schedule", handleGetFeeSchedule],
    ["PUT", "/api/projects/:id/fee-schedule", handleSetFeeSchedule],
    ["GET", "/api/projects/:id/phases", handleListProjectPhases],
    ["POST", "/api/projects/:id/phase", handleSetProjectPhase],
    ["GET", "/api/projects/:id/tasks", handleListProjectTasks],
    ["POST", "/api/projects/:id/tasks", handleAddProjectTask],
    ["PATCH", "/api/tasks/:id", handleUpdateProjectTask],
    ["GET", "/api/fee-templates/:code", handleGetFeeTemplate],
    ["PUT", "/api/fee-templates/:code", handlePutFeeTemplate],
    ["POST", "/api/fee-templates/:code/reset", handleResetFeeTemplate],

    // What a BOQ prices a drawing against. Read by the planner when a job is
    // opened, written only by an owner (the store refuses anyone else).
    ["GET", "/api/rate-books", handleListRateBooks],
    ["POST", "/api/rate-books", handleCreateRateBook],
    ["GET", "/api/rate-books/:id", handleGetRateBook],
    ["PUT", "/api/rate-books/:id", handlePutRateBook],
    ["POST", "/api/rate-books/:id/duplicate", handleDuplicateRateBook],
    ["POST", "/api/rate-books/:id/default", handleSetDefaultRateBook],
    ["DELETE", "/api/rate-books/:id", handleDeleteRateBook],

    ["GET", "/api/org/settings", handleGetOrgSettings],
    ["PUT", "/api/org/settings", handlePutOrgSettings],

    ["GET", "/api/team/report", handleTeamReport],
    ["GET", "/api/time-entries", handleListTimeEntries],
    ["POST", "/api/time-entries", handleCreateTimeEntry],
    ["DELETE", "/api/time-entries/:id", handleDeleteTimeEntry],

    ["GET", "/api/projects/:id/certificates", handleListCertificates],
    ["POST", "/api/projects/:id/certificates", handleCreateCertificate],
    ["GET", "/api/certificates/:id", handleGetCertificate],
    ["POST", "/api/certificates/:id/lines", handleAddScheduleLine],
    ["POST", "/api/certificates/:id/lines-from-time", handleAddLinesFromTime],
    ["POST", "/api/certificates/:id/lines-from-tasks", handleAddLinesFromTasks],
    ["POST", "/api/certificates/:id/write-downs", handleAddWriteDown],
    ["POST", "/api/certificates/:id/issue", handleIssueCertificate],

    ["GET", "/api/projects/:id/visualizations", handleListVisualizations],
    ["POST", "/api/projects/:id/visualizations", handlePutVisualization],
    ["DELETE", "/api/projects/:id/visualizations/:assetId", handleDeleteVisualization],
    ["POST", "/api/visualize", handleVisualize],
  ]);

  const context = {
    pool, secureCookies, allowedOrigins, rateLimiter, openaiApiKey, openaiFetch,
    platformAdminEmails,
  };

  /** Returns true when it handled the request, so a static handler can follow. */
  return async function api(req, res) {
    const url = new URL(req.url, "http://localhost");
    if (!url.pathname.startsWith("/api/")) return false;

    applyCors(req, res, allowedOrigins);
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return true;
    }

    const route = match(req.method, url.pathname);
    if (!route) {
      sendJson(res, 404, { error: "No such endpoint" });
      return true;
    }

    try {
      await route.handler({ req, res, url, params: route.params, ...context });
    } catch (error) {
      if (error instanceof ConflictError) {
        // The row moved under this writer. Send theirs, because the user is
        // about to choose between two documents and cannot choose blind.
        sendJson(res, 409, {
          error: "This drawing changed elsewhere",
          revision: error.current.revision,
          drawing: error.current,
        });
      } else if (error instanceof DuplicateCodeError) {
        // Named, because "that code is already in use" sends someone to the
        // register and a bare 409 sends them to look for a bug.
        sendJson(res, 409, { error: error.message, code: error.projectCode });
      } else if (error instanceof IssuedError) {
        sendJson(res, 409, {
          error: "That certificate has been issued and cannot be changed",
          certificateId: error.certificateId,
        });
      } else if (error instanceof PermissionError) {
        // Reachable, so 403 rather than the 404 an out-of-org id gets - the
        // caller is right that the record exists, just not allowed the write.
        sendJson(res, 403, { error: error.message });
      } else if (error instanceof ValidationError) {
        sendJson(res, 400, { error: error.message });
      } else if (error instanceof HttpError) {
        sendJson(res, error.status, { error: error.message, ...error.extra });
      } else if (error instanceof AuthError) {
        sendJson(res, error.status, { error: error.message, code: error.code });
      } else {
        // Never the message: a driver error can carry a query, and a query here
        // carries another firm's ids.
        console.error("unhandled", error);
        sendJson(res, 500, { error: "Something went wrong" });
      }
    }
    return true;
  };
}

// --- auth ------------------------------------------------------------------

async function handleSignUp({ req, res, pool, secureCookies, platformAdminEmails }) {
  const body = (await readJsonBody(req)) || {};
  const account = await signUp(pool, { ...body, platformAdminEmails });
  setSession(res, account.token, secureCookies);
  sendJson(res, 201, sessionPayload(account));
}

async function handleSignIn({ req, res, pool, secureCookies, rateLimiter, platformAdminEmails }) {
  const body = (await readJsonBody(req)) || {};
  // Keyed by address and email together: one shared office IP must not lock
  // out a colleague, and one leaked address must not be attackable from a
  // thousand hosts.
  const key = `${clientAddress(req)}|${String(body.email || "").toLowerCase()}`;
  if (!rateLimiter.check(key)) {
    throw new AuthError(429, "Too many sign-in attempts. Try again shortly.");
  }
  const account = await signIn(pool, { ...body, platformAdminEmails });
  rateLimiter.clear(key);
  setSession(res, account.token, secureCookies);
  sendJson(res, 200, sessionPayload(account));
}

async function handleSetCompany({ req, res, pool }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const orgId = typeof body.orgId === "string" ? body.orgId.trim() : "";
  if (!orgId) throw new AuthError(400, "A company is required");
  await setSessionCompany(pool, { sessionId: session.sessionId, userId: session.userId, orgId });
  const next = await currentSession(pool, req);
  const offlineUntil = await refreshOfflineLease(pool, next.sessionId);
  sendJson(res, 200, { signedIn: true, ...sessionPayload({ ...next, offlineUntil }) });
}

async function handleSignOut({ req, res, pool, secureCookies }) {
  await revokeSession(pool, parseCookies(req.headers.cookie)[SESSION_COOKIE]);
  res.setHeader("Set-Cookie", clearedCookie(SESSION_COOKIE, { secure: secureCookies }));
  sendJson(res, 200, { signedIn: false });
}

async function handleSession({ req, res, pool }) {
  const session = await currentSession(pool, req);
  if (!session) return sendJson(res, 200, { signedIn: false });
  // Being here, online, is what renews the offline lease (§6).
  const offlineUntil = await refreshOfflineLease(pool, session.sessionId);
  sendJson(res, 200, { signedIn: true, ...sessionPayload({ ...session, offlineUntil }) });
}

async function handleGetUserSettings({ req, res, pool }) {
  const session = await requireSession(pool, req);
  sendJson(res, 200, { settings: await getUserSettings(pool, session.userId) });
}

async function handlePutUserSettings({ req, res, pool }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const settings = await updateUserSettings(pool, session.userId, body);
  sendJson(res, 200, { settings });
}

// --- platform admin ----------------------------------------------------

async function handleAdminListCompanies({ req, res, pool, url }) {
  await requirePlatformAdmin(pool, req);
  const limitParam = url.searchParams.get("limit");
  let limit = null;
  if (limitParam !== null) {
    const n = Number(limitParam);
    if (!Number.isInteger(n) || n < 1 || n > 100) throw new HttpError(400, "limit is 1 to 100");
    limit = n;
  }
  const offset = Number(url.searchParams.get("offset") || 0);
  if (!Number.isInteger(offset) || offset < 0) throw new HttpError(400, "offset is a whole number");
  sendJson(res, 200, await listCompanies(pool, {
    q: url.searchParams.get("q") || "",
    limit,
    offset,
  }));
}

async function handleAdminGetCompany({ req, res, pool, params }) {
  await requirePlatformAdmin(pool, req);
  const company = await getCompany(pool, params.orgId);
  if (!company) throw new HttpError(404, "No such company");
  sendJson(res, 200, { company });
}

/** Open one of this company's jobs in the practice. Moves the sign-in there. */
async function handleAdminOpenJob({ req, res, pool, params }) {
  const session = await requirePlatformAdmin(pool, req);
  await enterCompany(pool, {
    sessionId: session.sessionId,
    userId: session.userId,
    orgId: params.orgId,
    projectId: params.projectId,
  });
  const next = await currentSession(pool, req);
  const offlineUntil = await refreshOfflineLease(pool, next.sessionId);
  sendJson(res, 200, { signedIn: true, ...sessionPayload({ ...next, offlineUntil }) });
}

async function handleAdminGrantAccess({ req, res, pool, params }) {
  const session = await requirePlatformAdmin(pool, req);
  const body = (await readJsonBody(req)) || {};
  const member = await grantCompanyAccess(pool, {
    orgId: params.orgId,
    invitedBy: session.userId,
    email: body.email,
    password: body.password,
    role: body.role || undefined,
  });
  sendJson(res, 201, { member });
}

async function handleAdminSetMemberRole({ req, res, pool, params }) {
  await requirePlatformAdmin(pool, req);
  const body = (await readJsonBody(req)) || {};
  const member = await setCompanyMemberRole(pool, {
    orgId: params.orgId,
    userId: params.userId,
    role: body.role,
  });
  sendJson(res, 200, { member });
}

async function handleAdminRevokeAccess({ req, res, pool, params }) {
  await requirePlatformAdmin(pool, req);
  const member = await revokeCompanyAccess(pool, {
    orgId: params.orgId,
    userId: params.userId,
  });
  sendJson(res, 200, { member });
}

// --- the team ----------------------------------------------------------

async function handleListTeam({ req, res, pool }) {
  const store = await requireStore(pool, req);
  sendJson(res, 200, { members: await store.listTeam() });
}

async function handleTeamRoster({ req, res, pool }) {
  const store = await requireStore(pool, req);
  sendJson(res, 200, { members: await store.teamRoster() });
}

async function handleUpdateTeamMember({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const body = (await readJsonBody(req)) || {};
  if (!(await store.updateTeamMember(params.userId, body))) throw new HttpError(404, "No such team member");
  sendJson(res, 200, { members: await store.teamRoster() });
}

async function handleRemoveTeamMember({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  if (!(await store.removeTeamMember(params.userId))) throw new HttpError(404, "No such team member");
  sendJson(res, 200, { members: await store.teamRoster() });
}

/**
 * Adding a second person to a firm. Owner-only - checked here, not left to
 * `inviteMember` alone, because the store layer has no concept of "who is
 * allowed to call this method" and this is the one write in the whole API
 * whose caller-role check has nothing to do with the record being touched
 * (there is no project/certificate id to scope against; the check is purely
 * "is this session an owner").
 */
async function handleInviteTeamMember({ req, res, pool }) {
  const session = await requireSession(pool, req);
  if (session.role !== "owner") {
    throw new AuthError(403, "Only an owner can add a team member");
  }
  const body = (await readJsonBody(req)) || {};
  const member = await inviteMember(pool, {
    orgId: session.orgId,
    invitedBy: session.userId,
    email: body.email,
    password: body.password,
    role: body.role || undefined,
  });
  sendJson(res, 201, { member });
}

// --- the library -----------------------------------------------------------

async function handleListProjects({ req, res, pool, url }) {
  const store = await requireStore(pool, req);
  const includeDeleted = url.searchParams.get("deleted") === "1";
  sendJson(res, 200, { projects: await store.listProjects({ includeDeleted }) });
}

async function handleCreateProject({ req, res, pool }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const doc = requireDoc(body.doc);
  // A job and its drawing are one unit: a project with no drawing would open
  // to an empty canvas that cannot be saved.
  const created = await withTransaction(pool, (client) => (
    openStore(client, session).createProject({
      name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : null,
      packId: body.packId ?? doc.packId ?? null,
      doc,
      drawingId: typeof doc.id === "string" && doc.id ? doc.id : undefined,
    })
  ));
  sendJson(res, 201, { project: created });
}

/**
 * Open: the project, its drawing, and the revision the client must send back on
 * its first save. Marks the job as opened, which is what the library orders by.
 */
async function handleOpenProject({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const project = await store.getProject(params.id);
  if (!project) throw new HttpError(404, "No such project");
  // `drawing: null` rather than a 404. Most of the disciplines this practice
  // works in never produce one, and a register job that 404s on open is a job
  // the rest of the application cannot reach at all. The planner reads this
  // and asks to attach a drawing; everything else ignores it.
  const drawing = await store.getDrawingForProject(params.id);
  await store.touchOpened(params.id);
  const headers = drawing ? { ETag: revisionTag(drawing.revision) } : {};
  sendJson(res, 200, { project, drawing: drawing ?? null }, headers);
}

/** A canvas for a job that did not start with one. */
async function handleAttachDrawing({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const doc = requireDoc(body.doc);
  const drawing = await withTransaction(pool, (client) => (
    openStore(client, session).createDrawingForProject(params.id, {
      doc,
      packId: body.packId ?? doc.packId ?? null,
      drawingId: typeof doc.id === "string" && doc.id ? doc.id : undefined,
    })
  ));
  if (!drawing) throw new HttpError(404, "No such project");
  sendJson(res, 201, { drawing }, { ETag: revisionTag(drawing.revision) });
}

async function handleRenameProject({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  if (!("name" in body)) throw new HttpError(400, "A name is required");
  const renamed = await withTransaction(pool, (client) => (
    openStore(client, session).renameProject(params.id, body.name)
  ));
  if (!renamed) throw new HttpError(404, "No such project");
  // The drawing's revision moved, because doc.name lives in the document. The
  // client adopts the one returned here or its next autosave collides with its
  // own rename.
  sendJson(res, 200, { project: renamed });
}

async function handleDuplicateProject({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const copy = await withTransaction(pool, (client) => (
    openStore(client, session).duplicateProject(params.id)
  ));
  if (!copy) throw new HttpError(404, "No such project");
  sendJson(res, 201, { project: copy });
}

/**
 * Soft delete. The HTTP verb is DELETE because that is what the client is
 * asking for; the statement underneath is an UPDATE, and the response says so
 * by offering the restore path.
 */
async function handleDeleteProject({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const deleted = await withTransaction(pool, (client) => (
    openStore(client, session).deleteProject(params.id)
  ));
  if (!deleted) throw new HttpError(404, "No such project");
  sendJson(res, 200, { deleted: deleted.id, restore: `/api/projects/${deleted.id}/restore` });
}

async function handleRestoreProject({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const restored = await withTransaction(pool, (client) => (
    openStore(client, session).restoreProject(params.id)
  ));
  if (!restored) throw new HttpError(404, "No such deleted project");
  sendJson(res, 200, { project: restored });
}

// --- the underlay file -----------------------------------------------------

/**
 * The plan PDF or image, stored beside the drawing rather than inside it.
 * The drawing's next save names the id this returns; until that save lands,
 * the previous file stays, so a failed save does not blank the sheet.
 */
async function handlePutUnderlay({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const bytes = await readRawBody(req, {
    limit: MAX_UNDERLAY_BYTES,
    message: "That file is larger than 128 MB",
  });
  const asset = await withTransaction(pool, (client) => (
    openStore(client, session).putUnderlayAsset(params.id, {
      mime: req.headers["content-type"],
      bytes,
    })
  ));
  if (!asset) throw new HttpError(404, "No such project");
  sendJson(res, 201, { asset });
}

/**
 * Ask before uploading: `{ sha256, mime }` -> `{ asset }`, the live file on this
 * job with those bytes, or `{ asset: null }` and the client sends them.
 */
async function handleLookupUnderlay({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const asset = await withTransaction(pool, (client) => (
    openStore(client, session).findUnderlayByHash(params.id, { sha256: body.sha256, mime: body.mime })
  ));
  sendJson(res, 200, { asset: asset ?? null });
}

/** Bytes, not JSON. The drawing's placement is what says where they go. */
async function handleGetUnderlay({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const asset = await store.getUnderlayAsset(params.id);
  if (!asset) throw new HttpError(404, "No such file");
  sendBytes(res, 200, asset.bytes, asset.mime);
}

// --- the drawing -----------------------------------------------------------

async function handleGetDrawing({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const drawing = await store.getDrawing(params.id);
  if (!drawing) throw new HttpError(404, "No such drawing");
  sendJson(res, 200, { drawing }, { ETag: revisionTag(drawing.revision) });
}

/**
 * The autosave target. `If-Match` is required rather than optional: a write
 * with no stated expectation is a write that would overwrite a colleague's
 * work without either of them finding out, and 428 tells the client to go and
 * read the revision it should have kept.
 */
async function handlePutDrawing({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const ifMatch = parseIfMatch(req.headers["if-match"]);
  if (ifMatch === null) {
    throw new HttpError(428, "An If-Match revision is required to save a drawing");
  }
  const body = (await readJsonBody(req)) || {};
  const doc = requireDoc(body.doc);
  if (doc.id && doc.id !== params.id) {
    // The document's own identity is the drawing's identity (§2). A mismatch
    // means the client is about to write one job over another.
    throw new HttpError(400, "That document's id does not match this drawing");
  }
  const saved = await withTransaction(pool, (client) => (
    openStore(client, session).putDrawing(params.id, { doc, packId: body.packId, ifMatch })
  ));
  if (!saved) throw new HttpError(404, "No such drawing");
  sendJson(res, 200, { drawing: saved }, { ETag: revisionTag(saved.revision) });
}

// --- the register ----------------------------------------------------------

/**
 * Everything the practice-ops screens need to render a form, in one call: the
 * firm's own type list and tariff bands from its rows, and the closed
 * vocabularies from the source module. Sent together because a register form
 * that arrives before its type dropdown does is a form that offers free text,
 * which is how the workbook ended up with `DISPUTE`, `Dispute` and `dispute`.
 */
async function handleReference({ req, res, pool }) {
  const store = await requireStore(pool, req);
  sendJson(res, 200, {
    projectTypes: await store.listProjectTypes(),
    rateBands: await store.listRateBands(),
    activityTypes: ACTIVITY_TYPES,
    writeDownReasons: WRITE_DOWN_REASONS,
    billingBases: BILLING_BASES,
    projectStatuses: PROJECT_STATUSES,
  });
}

async function handleListRegister({ req, res, pool, url }) {
  const store = await requireStore(pool, req);
  const includeDeleted = url.searchParams.get("deleted") === "1";
  sendJson(res, 200, { projects: await store.listRegister({ includeDeleted }) });
}

async function handleGetRegisterProject({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const project = await store.getRegisterProject(params.id);
  if (!project) throw new HttpError(404, "No such project");
  sendJson(res, 200, { project });
}

async function handleCreateRegisterProject({ req, res, pool }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const project = await withTransaction(pool, (client) => (
    openStore(client, session).createRegisterProject(body)
  ));
  sendJson(res, 201, { project });
}

async function handleUpdateRegisterProject({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const project = await withTransaction(pool, (client) => (
    openStore(client, session).updateRegisterProject(params.id, body)
  ));
  if (!project) throw new HttpError(404, "No such project");
  sendJson(res, 200, { project });
}

async function handleFinancials({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const financials = await store.projectFinancials(params.id);
  if (!financials) throw new HttpError(404, "No such project");
  sendJson(res, 200, { financials });
}

async function handleGetFeeSchedule({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const project = await store.getProject(params.id);
  if (!project) throw new HttpError(404, "No such project");
  sendJson(res, 200, { feeSchedule: await store.listFeeSchedule(params.id) });
}

/**
 * PUT, not PATCH, and no per-line route. The schedule is the agreed breakdown
 * of one fee, and a client that could add a phase without restating the rest
 * would be able to leave a revision half applied - phases that no longer sum
 * to the number the firm quoted.
 */
async function handleSetFeeSchedule({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  // Guarded at the route rather than inside `setFeeSchedule` itself: that
  // store method is also how `instantiateTemplate` clones a template's
  // phases onto a new job, which must keep working for whoever is allowed to
  // register a job at all. The explicit "revise the schedule" request this
  // route answers is the thing that is owner-only, not the method.
  if (!capabilitiesFor(session.role).canViewBilled) {
    throw new AuthError(403, "Only an owner can revise the fee schedule");
  }
  const body = (await readJsonBody(req)) || {};
  const feeSchedule = await withTransaction(pool, (client) => (
    openStore(client, session).setFeeSchedule(params.id, body.lines)
  ));
  if (!feeSchedule) throw new HttpError(404, "No such project");
  sendJson(res, 200, { feeSchedule });
}

/**
 * Every drawing in the firm, reduced to its outlines. One request rather than
 * one per job: the practice page shows them together, and a gallery that
 * needs forty round trips to fill is a gallery that arrives one tile at a
 * time.
 */
async function handleDrawingPreviews({ req, res, pool }) {
  const store = await requireStore(pool, req);
  sendJson(res, 200, { previews: await store.listDrawingPreviews() });
}

async function handleListProjectPhases({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const phases = await store.listProjectPhases(params.id);
  if (!phases) throw new HttpError(404, "No such project");
  sendJson(res, 200, phases);
}

/**
 * POST and not PATCH: entering a phase is an event, and the record of them is
 * append-only. Moving back to an earlier phase is another event rather than a
 * correction, because "we went back to public participation in August" is
 * exactly the fact a fee query turns on.
 */
async function handleSetProjectPhase({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const phases = await withTransaction(pool, (client) => (
    openStore(client, session).setProjectPhase(params.id, body)
  ));
  if (!phases) throw new HttpError(404, "No such project");
  sendJson(res, 201, phases);
}

async function handleListProjectTasks({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const project = await store.getProject(params.id);
  if (!project) throw new HttpError(404, "No such project");
  sendJson(res, 200, { tasks: await store.listProjectTasks(params.id) });
}

async function handleAddProjectTask({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const tasks = await withTransaction(pool, (client) => (
    openStore(client, session).addProjectTask(params.id, body)
  ));
  if (!tasks) throw new HttpError(404, "No such project");
  sendJson(res, 201, { tasks });
}

/**
 * Status, assignee, note. There is no DELETE: striking a task is a status, so
 * that the list still shows somebody looked at it and decided it was not
 * needed - which is the question asked when the fee is queried.
 */
async function handleUpdateProjectTask({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const tasks = await withTransaction(pool, (client) => (
    openStore(client, session).updateProjectTask(params.id, body)
  ));
  if (!tasks) throw new HttpError(404, "No such task");
  sendJson(res, 200, { tasks });
}

async function handleGetFeeTemplate({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  sendJson(res, 200, { template: await store.getFeeTemplate(params.code) });
}

/** Owner-only (the store refuses anyone else): replaces a type's template. */
async function handlePutFeeTemplate({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const template = await withTransaction(pool, (client) => (
    openStore(client, session).replaceFeeTemplate(params.code, body)
  ));
  if (!template) throw new HttpError(404, "No such project type");
  sendJson(res, 200, { template });
}

async function handleResetFeeTemplate({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const template = await withTransaction(pool, (client) => (
    openStore(client, session).resetFeeTemplate(params.code)
  ));
  if (!template) throw new HttpError(404, "No such project type");
  sendJson(res, 200, { template });
}

// --- the rate book -----------------------------------------------------------

async function handleListRateBooks({ req, res, pool }) {
  const store = await requireStore(pool, req);
  sendJson(res, 200, { rateBooks: await store.listRateBooks() });
}

async function handleGetRateBook({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const rateBook = await store.getRateBook(params.id);
  if (!rateBook) throw new HttpError(404, "No such rate book");
  sendJson(res, 200, { rateBook });
}

async function handleCreateRateBook({ req, res, pool }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const rateBook = await withTransaction(pool, (client) => (
    openStore(client, session).createRateBook(body)
  ));
  sendJson(res, 201, { rateBook });
}

/** Owner-only (the store refuses anyone else): replaces a book's lines. */
async function handlePutRateBook({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const rateBook = await withTransaction(pool, (client) => (
    openStore(client, session).replaceRateBook(params.id, body)
  ));
  if (!rateBook) throw new HttpError(404, "No such rate book");
  sendJson(res, 200, { rateBook });
}

async function handleDuplicateRateBook({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const rateBook = await withTransaction(pool, (client) => (
    openStore(client, session).duplicateRateBook(params.id, body)
  ));
  if (!rateBook) throw new HttpError(404, "No such rate book");
  sendJson(res, 201, { rateBook });
}

async function handleSetDefaultRateBook({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const rateBooks = await withTransaction(pool, (client) => (
    openStore(client, session).setDefaultRateBook(params.id)
  ));
  if (!rateBooks) throw new HttpError(404, "No such rate book");
  sendJson(res, 200, { rateBooks });
}

async function handleDeleteRateBook({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const deleted = await withTransaction(pool, (client) => (
    openStore(client, session).deleteRateBook(params.id)
  ));
  if (!deleted) throw new HttpError(404, "No such rate book");
  sendJson(res, 200, deleted);
}

// --- the firm's letterhead ---------------------------------------------------

async function handleGetOrgSettings({ req, res, pool }) {
  const store = await requireStore(pool, req);
  sendJson(res, 200, { settings: await store.getOrgSettings() });
}

async function handlePutOrgSettings({ req, res, pool }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const settings = await withTransaction(pool, (client) => (
    openStore(client, session).updateOrgSettings(body)
  ));
  sendJson(res, 200, { settings });
}

// --- the timesheet ---------------------------------------------------------

/**
 * Defaults to the month so far. `to` is clamped to today inside the report:
 * a month that is half over must not score anyone against a full one.
 */
async function handleTeamReport({ req, res, pool, url }) {
  const store = await requireStore(pool, req);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(new Date());
  const from = blankToNull(url.searchParams.get("from")) ?? `${today.slice(0, 8)}01`;
  const to = blankToNull(url.searchParams.get("to")) ?? today;
  if (!validDate(from) || !validDate(to)) throw new HttpError(400, "from and to are dates, YYYY-MM-DD");
  if (from > to) throw new HttpError(400, "from is after to");
  sendJson(res, 200, { report: await store.teamReport({ from, to, today }) });
}

async function handleListTimeEntries({ req, res, pool, url }) {
  const store = await requireStore(pool, req);
  sendJson(res, 200, {
    entries: await store.listTimeEntries({
      projectId: blankToNull(url.searchParams.get("project")),
      personId: blankToNull(url.searchParams.get("person")),
      from: blankToNull(url.searchParams.get("from")),
      to: blankToNull(url.searchParams.get("to")),
    }),
  });
}

/**
 * Logging time. The response carries the project's financials back with the
 * entry, so the timesheet can show burn against the fee as the row lands
 * rather than on a page somebody visits once a month. That warning, at that
 * moment, is worth more than the overview it would otherwise appear on.
 */
async function handleCreateTimeEntry({ req, res, pool }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const result = await withTransaction(pool, async (client) => {
    const store = openStore(client, session);
    const entry = await store.createTimeEntry(body);
    if (!entry) return null;
    return { entry, financials: await store.projectFinancials(entry.projectId) };
  });
  if (!result) throw new HttpError(404, "No such project");
  sendJson(res, 201, result);
}

async function handleDeleteTimeEntry({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const deleted = await withTransaction(pool, (client) => (
    openStore(client, session).deleteTimeEntry(params.id)
  ));
  if (!deleted) throw new HttpError(404, "No such time entry");
  sendJson(res, 200, { deleted: deleted.id });
}

// --- certificates ----------------------------------------------------------

async function handleListCertificates({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const project = await store.getProject(params.id);
  if (!project) throw new HttpError(404, "No such project");
  sendJson(res, 200, { certificates: await store.listCertificates(params.id) });
}

async function handleCreateCertificate({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const certificate = await withTransaction(pool, (client) => (
    openStore(client, session).createCertificate(params.id, {
      periodStart: blankToNull(body.periodStart),
      periodEnd: blankToNull(body.periodEnd),
    })
  ));
  if (!certificate) throw new HttpError(404, "No such project");
  sendJson(res, 201, { certificate });
}

async function handleGetCertificate({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const certificate = await store.getCertificate(params.id);
  if (!certificate) throw new HttpError(404, "No such certificate");
  sendJson(res, 200, { certificate });
}

async function handleAddScheduleLine({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const certificate = await withTransaction(pool, (client) => (
    openStore(client, session).addScheduleLine(params.id, body)
  ));
  if (!certificate) throw new HttpError(404, "No such certificate");
  sendJson(res, 200, { certificate });
}

async function handleAddLinesFromTime({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const certificate = await withTransaction(pool, (client) => (
    openStore(client, session).addCertificateLinesFromTime(params.id, {
      from: blankToNull(body.from),
      to: blankToNull(body.to),
      userId: blankToNull(body.userId),
    })
  ));
  if (!certificate) throw new HttpError(404, "No such certificate");
  sendJson(res, 200, { certificate });
}

async function handleAddLinesFromTasks({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const certificate = await withTransaction(pool, (client) => (
    openStore(client, session).addScheduleLinesFromTasks(params.id, body.tasks)
  ));
  if (!certificate) throw new HttpError(404, "No such certificate");
  sendJson(res, 200, { certificate });
}

async function handleAddWriteDown({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req)) || {};
  const certificate = await withTransaction(pool, (client) => (
    openStore(client, session).addWriteDown(params.id, body)
  ));
  if (!certificate) throw new HttpError(404, "No such certificate");
  sendJson(res, 200, { certificate });
}

async function handleIssueCertificate({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const certificate = await withTransaction(pool, (client) => (
    openStore(client, session).issueCertificate(params.id)
  ));
  if (!certificate) throw new HttpError(404, "No such certificate");
  sendJson(res, 200, { certificate });
}

// --- kept pictures ---------------------------------------------------------
//
// A generated view is a deliverable of the job, not part of the drawing. The
// drawing save never names it, so it is not released when the sheet changes.
// Download stays in the browser. This is the copy that is still there after
// the 3D panel is closed.

async function handleListVisualizations({ req, res, pool, params }) {
  const store = await requireStore(pool, req);
  const visualizations = await store.listVisualizations(params.id);
  if (!visualizations) throw new HttpError(404, "No such project");
  sendJson(res, 200, { visualizations });
}

async function handlePutVisualization({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const body = (await readJsonBody(req, { limit: 20 * 1024 * 1024 })) || {};
  let bytes;
  try {
    bytes = pngFromDataUrl(body.image);
  } catch (error) {
    if (error.status === 400) throw new HttpError(400, error.message);
    throw error;
  }
  if (!bytes) throw new HttpError(400, "A PNG picture is required");
  const note = visualizationNote(body.prompt);
  const kept = await withTransaction(pool, (client) => (
    openStore(client, session).putVisualization(params.id, { bytes, note })
  ));
  if (!kept) throw new HttpError(404, "No such project");
  sendJson(res, kept.alreadyKept ? 200 : 201, kept);
}

async function handleDeleteVisualization({ req, res, pool, params }) {
  const session = await requireSession(pool, req);
  const deleted = await withTransaction(pool, (client) => (
    openStore(client, session).deleteVisualization(params.id, params.assetId)
  ));
  if (!deleted) throw new HttpError(404, "No such picture");
  sendJson(res, 200, { deleted: deleted.id });
}

function visualizationNote(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/\r\n/g, "\n").trim();
  if (!text) return null;
  if (text.length > MAX_VISUALIZE_PROMPT) {
    throw new HttpError(400, `The prompt is too long. Keep it under ${MAX_VISUALIZE_PROMPT} characters.`);
  }
  return text;
}

// --- visualization ---------------------------------------------------------

async function handleVisualize({ req, res, pool, rateLimiter, openaiApiKey, openaiFetch }) {
  const session = await requireSession(pool, req);
  if (!String(openaiApiKey || "").trim()) {
    throw new HttpError(503, "Generate model needs an OpenAI API key. Set OPENAI_API_KEY on the server and restart.");
  }
  if (!rateLimiter.check(`visualize|${session.userId}`)) {
    throw new AuthError(429, "Too many visualization requests. Try again shortly.");
  }
  // Three massing PNGs, base64, plus the prompt. The usual 8 MB cap is the drawing.
  const body = (await readJsonBody(req, { limit: 32 * 1024 * 1024 })) || {};
  try {
    const image = await generateVisualization({
      apiKey: openaiApiKey,
      image: body.image,
      images: body.images,
      prompt: body.prompt,
      fetch: openaiFetch,
    });
    sendJson(res, 200, { image });
  } catch (error) {
    if (error.status === 400) throw new HttpError(400, error.message || "A drawing image is required");
    if (error.status === 503) throw new HttpError(503, error.message);
    if (error.status === 402) throw new HttpError(402, error.message);
    console.error(
      "visualize failed",
      error.status || 502,
      error.code || "",
      error.param || "",
      error.message || "",
    );
    throw new HttpError(502, "The visualization could not be generated");
  }
}

// --- shared ----------------------------------------------------------------

/**
 * An empty form field is "no filter", not a value.
 *
 * A blank date input posts `""`, and `"" ?? null` is still `""`, which reaches
 * Postgres as `''::date` and fails the whole statement. The visible symptom is
 * a button that appears to do nothing - which is exactly how "pull unbilled
 * time" behaved before this existed.
 */
function blankToNull(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text === "" ? null : text;
}

/** `1`/`true` on, `0`/`false` off, unset falls back - never a truthy string. */
function envFlag(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const raw = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(raw)) return true;
  if (["0", "false", "no", "off"].includes(raw)) return false;
  return fallback;
}

function sessionPayload(session) {
  return {
    userId: session.userId,
    email: session.email,
    orgId: session.orgId ?? null,
    orgName: session.orgName ?? null,
    role: session.role ?? null,
    companies: Array.isArray(session.companies) ? session.companies : [],
    // Sent alongside the role, not looked up separately by the client: the
    // web app hides money by capability, not by hardcoding "role ===
    // 'owner'" in a dozen places that would all have to change together the
    // day a third role exists.
    capabilities: capabilitiesFor(session.role),
    platformAdmin: Boolean(session.platformAdmin),
    visiting: Boolean(session.visiting),
    memberSince: session.memberSince ? new Date(session.memberSince).toISOString() : null,
    offlineUntil: session.offlineUntil ?? null,
  };
}

function setSession(res, token, secure) {
  res.setHeader("Set-Cookie", sessionCookie(SESSION_COOKIE, token, {
    maxAgeMs: SESSION_TTL_MS,
    secure,
  }));
}

function currentSession(pool, req) {
  return resolveSession(pool, parseCookies(req.headers.cookie)[SESSION_COOKIE]);
}

async function requireSession(pool, req) {
  const session = await currentSession(pool, req);
  if (!session) throw new AuthError(401, "Sign in to continue");
  return session;
}

/** The only way a handler gets at a firm's rows. */
async function requirePlatformAdmin(pool, req) {
  const session = await requireSession(pool, req);
  if (!session.platformAdmin) {
    throw new AuthError(403, "Platform administrator access is required");
  }
  return session;
}

async function requireStore(pool, req) {
  const session = await requireSession(pool, req);
  // A platform administrator may have no firm of their own. Practice routes
  // stay firm routes until they open a job, which is what puts a company on
  // this sign-in.
  if (!session.orgId) throw new AuthError(403, "That account is not a member of a firm");
  return openStore(pool, session);
}

function requireDoc(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    throw new HttpError(400, "A document object is required");
  }
  return doc;
}

/**
 * `If-Match: "7"`, `If-Match: 7`, or `W/"7"`. Returns null when the header is
 * absent or unusable - not 0, which is a revision a caller could legitimately
 * have held. `*` is rejected: it means "any existing version", which is the
 * blind overwrite this header exists to prevent.
 */
function parseIfMatch(header) {
  if (header === undefined || header === null) return null;
  const raw = String(header).trim().replace(/^W\//, "").replace(/^"|"$/g, "");
  if (!/^\d+$/.test(raw)) return null;
  return raw;
}

function revisionTag(revision) {
  return `"${revision}"`;
}

function clientAddress(req) {
  // Only trusted behind a proxy that sets it; direct exposure means this header
  // is client-controlled and the socket address is the honest value.
  const forwarded = process.env.TRUST_PROXY === "1" && req.headers["x-forwarded-for"];
  if (forwarded) return String(forwarded).split(",")[0].trim();
  return req.socket.remoteAddress || "unknown";
}

/**
 * The planner is served from this same origin in the normal case, so CORS is
 * off unless an origin is explicitly allowed - which is for developing the
 * client on a different port. An allowlist, never a reflected `*`, because
 * these responses carry a credentialed cookie.
 */
function applyCors(req, res, allowedOrigins) {
  const origin = req.headers.origin;
  if (!origin || !allowedOrigins.includes(origin)) return;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,PUT,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,If-Match");
  res.setHeader("Access-Control-Expose-Headers", "ETag");
  res.setHeader("Vary", "Origin");
}
