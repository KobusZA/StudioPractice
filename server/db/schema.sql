-- The system of record. See ../../CLOUD-DOCUMENTS-PLAN.md §3.
--
-- Two rules hold for every table here and every table added later, and both are
-- cheap now and impossible to retrofit:
--
--   1. Nothing is hard-deleted. `deleted_at` only, so a mis-click is
--      recoverable without a version UI and a record that mattered legally
--      cannot vanish. No code path in src/ issues a DELETE FROM, and a test
--      asserts that.
--   2. Every row carries `created_by` and `created_at`. A quote or a legal
--      document without an author and a date is not a record, and authorship
--      cannot be reconstructed for rows written without it.
--
-- Ids are text, not uuid, because the client generates them: model.js's nid()
-- mints a drawing's id before it has ever been written anywhere, which is what
-- lets a document have an identity offline. The server scopes an id to the org
-- and rejects a collision rather than handing out identities itself.

create table if not exists org (
  id          text primary key,
  name        text not null,
  created_by  text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

-- What a payment certificate prints above the line table. Every column is
-- nullable and nothing is seeded: these are one firm's own particulars, and a
-- certificate with a blank banking block is a visible gap, not a guessed one.
alter table org add column if not exists trading_name     text;
alter table org add column if not exists address_lines    text;
alter table org add column if not exists vat_number       text;
alter table org add column if not exists company_reg      text;
alter table org add column if not exists bank_name        text;
alter table org add column if not exists bank_branch      text;
alter table org add column if not exists bank_branch_code text;
alter table org add column if not exists bank_account_no  text;
alter table org add column if not exists contact_name     text;
alter table org add column if not exists contact_cell     text;
alter table org add column if not exists contact_email    text;
alter table org add column if not exists pop_email        text;

create table if not exists app_user (
  id             text primary key,
  email          text not null,
  -- scrypt, formatted by auth.js. Never a reversible encoding.
  password_hash  text not null,
  -- The first user of an org is created in the same transaction as the org and
  -- is its own author. Self-reference rather than a null, so the column can
  -- stay NOT NULL everywhere and nothing has to special-case the first row.
  created_by     text not null,
  created_at     timestamptz not null default now(),
  deleted_at     timestamptz
);

-- Case-insensitive uniqueness, and only over live rows: a soft-deleted account
-- must not block the address from being used again.
create unique index if not exists app_user_email_live
  on app_user (lower(email)) where deleted_at is null;

-- Operator of this installation, not a role inside a firm. A firm owner sees
-- one company; this flag is what /admin reads to see every company. Nothing
-- seeds it. server.js turns on the emails in PLATFORM_ADMIN_EMAILS at boot,
-- and sign-in does the same for an account created after that boot.
alter table app_user add column if not exists platform_admin boolean not null default false;

-- The drawing app's rail favourites: which shortcuts this person has chosen to
-- keep one click away, in the order they chose them. Opaque to the server on
-- purpose - a plain array of ids the client already knows how to interpret,
-- the same way a drawing's own document is opaque jsonb (SCHEMA.md). Stored on
-- the person, not the firm or the job, so it is the same rail wherever they
-- sign in. Null until they pick their first one; the client supplies its own
-- default in that case rather than this column seeding one.
alter table app_user add column if not exists rail_favourites jsonb;

-- One person, several companies. Each row is their role in one firm. Nothing
-- in src/ reads an org from a column on the user; the company a request is
-- working in is the session's choice among these rows.
create table if not exists membership (
  id          text primary key,
  user_id     text not null references app_user (id),
  org_id      text not null references org (id),
  role        text not null,
  created_by  text not null,
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create unique index if not exists membership_user_org_live
  on membership (user_id, org_id) where deleted_at is null;

-- Owner-only personal details about a team member.
alter table membership add column if not exists full_name  text;
alter table membership add column if not exists phone      text;
alter table membership add column if not exists job_title  text;
alter table membership add column if not exists start_date date;
alter table membership add column if not exists notes      text;

create table if not exists session (
  id             text primary key,
  -- The token itself is never stored. A stolen database dump must not be a
  -- drawer full of live sessions, and the server only ever needs to recognise a
  -- token the browser presents, not reproduce one.
  token_hash     text not null unique,
  user_id        text not null references app_user (id),
  expires_at     timestamptz not null,
  -- The offline lease of §6. Refreshed on every successful online use; past it,
  -- a pinned job lists but will not open. Unused until step 7 - the column is
  -- here so the session table is not migrated for it later.
  offline_until  timestamptz,
  -- Which of this person's companies this sign-in is working in. Null only for
  -- an operator who belongs to none. A request still has to find a live
  -- membership for it; the column is the choice, not the permission.
  org_id         text,
  created_by     text not null,
  created_at     timestamptz not null default now(),
  deleted_at     timestamptz
);

create index if not exists session_user_live
  on session (user_id) where deleted_at is null;

alter table session add column if not exists org_id text;

-- The job. Client, job number, quotes, legal documents, supplier correspondence
-- and a timeline all hang off this row later; that is the whole reason it is
-- separate from the drawing it currently owns exactly one of (§14).
create table if not exists project (
  id                 text primary key,
  org_id             text not null references org (id),
  name               text,
  opened_at          timestamptz,
  offline_pinned_at  timestamptz,
  created_by         text not null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz
);

create index if not exists project_org_live
  on project (org_id, updated_at desc) where deleted_at is null;

-- The drawing. `doc` is exactly normalizeDoc()'s output - the same payload the
-- file-based spec would have written to disk, now a jsonb column.
create table if not exists drawing (
  id           text primary key,
  project_id   text not null references project (id),
  pack_id      text,
  -- Bumped on every accepted write, and the value the client sends back as
  -- If-Match. A mismatch is a 409 the user resolves; never a silent merge.
  revision     bigint not null default 1,
  doc          jsonb not null,
  created_by   text not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);

-- One row per job for now; the schema does not forbid two.
create index if not exists drawing_project_live
  on drawing (project_id) where deleted_at is null;

-- Recovery only, and written on a coalescing schedule rather than every
-- keystroke: a canvas autosaves every 1.5s and storing each of those would be a
-- log of mouse movements, not a history worth keeping. Only the latest drawing
-- is readable through the API; these rows exist so a bad save is recoverable.
create table if not exists drawing_revision (
  drawing_id  text not null references drawing (id),
  revision    bigint not null,
  doc         jsonb not null,
  created_by  text not null,
  created_at  timestamptz not null default now(),
  primary key (drawing_id, revision)
);

-- Site notes are their own rows and deliberately not a key inside `doc` (§6):
-- two devices' notes both arrive and cannot conflict, which is the entire
-- reason note-taking is allowed offline while geometry editing is not.
-- Unserved until step 8.
create table if not exists project_note (
  id          text primary key,
  project_id  text not null references project (id),
  author_id   text not null references app_user (id),
  level       text,
  x           double precision,
  y           double precision,
  body        text not null,
  created_by  text not null,
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create index if not exists project_note_project_live
  on project_note (project_id, created_at) where deleted_at is null;

-- `underlay` is the first `kind`, not the only one this is built for: quote
-- PDFs, signed drawings and supplier attachments are the same row with a
-- different kind. The drawing stores the placement and this row's id, never
-- the bytes: an autosave must not copy a scanned sheet into every revision.
create table if not exists asset (
  id          text primary key,
  org_id      text not null references org (id),
  project_id  text references project (id),
  kind        text not null,
  mime        text not null,
  bytes       bytea not null,
  created_by  text not null,
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create index if not exists asset_project_live
  on asset (project_id, kind) where deleted_at is null;

-- SHA-256 of the bytes, hex. A second upload of the same file on the same job
-- returns the row that already exists instead of storing a copy.
alter table asset add column if not exists sha256 text;

create index if not exists asset_project_sha
  on asset (project_id, sha256) where deleted_at is null and sha256 is not null;

-- The instruction that produced a kept visualization. Null on a plan file.
-- The picture itself stays in `bytes`; a drawing save must not have to name
-- it, and must not release it, because it is not part of the sheet.
alter table asset add column if not exists note text;

-- ---------------------------------------------------------------------------
-- Practice operations. See .cursor/skills/practice-ops/SKILL.md.
--
-- The register extends `project` rather than sitting beside it, which is what
-- §14 of CLOUD-DOCUMENTS-PLAN.md left room for: the job is already separate
-- from the drawing it owns, so a strata report with no drawing at all is the
-- same row with one fewer child. Time, certificates and write-downs hang off
-- that one unambiguous target.
-- ---------------------------------------------------------------------------

alter table project add column if not exists code                 text;
alter table project add column if not exists client_name          text;
alter table project add column if not exists client_email         text;
alter table project add column if not exists client_cell          text;
alter table project add column if not exists client_address       text;
alter table project add column if not exists property_description text;
alter table project add column if not exists type_code            text;
alter table project add column if not exists budget_estimate      numeric(14, 2);
-- What the firm expects the job to cost it, in total: staff, consultants,
-- printing, council fees it carries, anything. Typed in, not derived from
-- hours, because most of those costs never pass through the timesheet. Null
-- is "nobody has said", which is the normal state of an older job. Profit and
-- margin are worked out against the quote, never stored, so they cannot drift
-- from it when the quote is revised.
alter table project add column if not exists projected_cost       numeric(14, 2);
-- What the template said the fee was on the day the job was registered. The
-- job's fee schedule is a copy the firm is free to revise, so without this
-- there is no way to see how far a job has drifted from the price its type
-- usually carries. Null for a job with no template behind it, and for jobs
-- registered before this column existed: not knowable, so not guessed.
alter table project add column if not exists template_quote       numeric(14, 2);
alter table project add column if not exists lead_user_id         text references app_user (id);

alter table project add column if not exists billing_basis text
  check (billing_basis in ('fixed_fee', 'time_and_materials'));

alter table project add column if not exists status text not null default 'open'
  check (status in ('open', 'on_hold', 'halted', 'complete'));

-- Normalised in the index, not by hoping the caller trimmed. The source
-- workbook carried `P078` twice and `C036 ` beside `CO36.9`, and a duplicate
-- code is found during reporting - months later, against real money - unless
-- the write itself refuses it.
create unique index if not exists project_code_live
  on project (org_id, upper(btrim(code)))
  where deleted_at is null and code is not null;

-- The controlled list behind the register's type field. Twelve disciplines are
-- claimed; five arrived with content and four as empty sheets, so a type with
-- no tasks is a first-class state rather than an unfinished one: a placeholder
-- is selectable, and everything downstream of it still works.
create table if not exists project_type (
  id                     text primary key,
  org_id                 text not null references org (id),
  code                   text not null,
  name                   text not null,
  billing_basis_default  text not null default 'fixed_fee',
  is_placeholder         boolean not null default false,
  created_by             text not null,
  created_at             timestamptz not null default now(),
  deleted_at             timestamptz
);

create unique index if not exists project_type_code_live
  on project_type (org_id, upper(btrim(code))) where deleted_at is null;

-- 0 means "no template behind this type", which is a real and permanent state
-- for the four sheets that arrived empty, not an unfinished migration. The
-- number is bumped when a firm edits its own template, so a job instantiated
-- last year can say which version of the phase list it was built from.
alter table project_type add column if not exists template_version integer not null default 0;

-- What a job of this type is expected to cost, as a fraction of its fee
-- (0.65 = the firm expects to spend 65 cents of every rand it quotes). A
-- fraction rather than a rand figure so it still means something after a
-- phase is re-priced for a bigger job. Null is "the firm has not said", and
-- is what every type starts as: the workbook carries no cost data, so there
-- is nothing to seed and nothing should be invented. Copied onto a job's
-- `projected_cost` when the job is registered, never linked.
alter table project_type add column if not exists default_cost_pct numeric(7, 4);

-- The fee template: what this discipline charges for, in the order it happens.
--
-- Three shapes came out of the workbook and this is the one schema for all
-- three. `REZONING` and `CONSENT USE` are phases with numbered tasks and a fee
-- on the phase; `TOWNSHIP establishment` is stages with a fee on each task and
-- the stage total as their sum; `STRATAREPORT` is a single phase. The
-- degenerate cases are not special-cased - a one-phase template is a template
-- with one phase.
create table if not exists fee_template_phase (
  id                text primary key,
  project_type_id   text not null references project_type (id),
  seq               integer not null,
  name              text not null,
  -- This phase's share of the template's professional fee, as a fraction.
  -- Stored rather than recomputed so that editing one phase's fee does not
  -- silently restate what every other phase is worth.
  default_pct_split numeric(7, 4),
  default_fee       numeric(14, 2),
  created_by        text not null,
  created_at        timestamptz not null default now(),
  deleted_at        timestamptz
);

create index if not exists fee_template_phase_type_live
  on fee_template_phase (project_type_id, seq) where deleted_at is null;

-- `rate_band_code` and `default_hours` are nullable and, for now, null on every
-- seeded row. The workbook's hour columns disagree with their own phase
-- subtotals - task 1 of CONSENT USE reads "4 hours @ R3 600" beside cells
-- holding 2 and 1 - and transcribing them would put a number nobody can source
-- behind an estimate. The columns exist because the firm will author them.
create table if not exists fee_template_task (
  id             text primary key,
  phase_id       text not null references fee_template_phase (id),
  seq            integer not null,
  description    text not null,
  rate_band_code text,
  default_hours  numeric(8, 2),
  default_fee    numeric(14, 2),
  created_by     text not null,
  created_at     timestamptz not null default now(),
  deleted_at     timestamptz
);

create index if not exists fee_template_task_phase_live
  on fee_template_task (phase_id, seq) where deleted_at is null;

-- A job's own copy of the task list, cloned at registration.
--
-- A copy rather than a reference: the template is the firm's current thinking
-- and jobs run for years, so a job that pointed at the live template would
-- silently acquire phases nobody quoted it for. `template_task_id` is null for
-- a task somebody added by hand.
--
-- Striking a task is `status = 'not_required'`, kept and displayed. Deleting it
-- would lose the only record that somebody looked at it and decided it was not
-- needed, which is the question asked when the fee is queried.
create table if not exists project_task (
  id               text primary key,
  project_id       text not null references project (id),
  template_task_id text references fee_template_task (id),
  seq              integer not null,
  phase_label      text,
  description      text not null,
  default_fee      numeric(14, 2),
  status           text not null default 'not_started'
                   check (status in ('not_started', 'in_progress', 'done', 'not_required')),
  assignee_id      text references app_user (id),
  note             text,
  created_by       text not null,
  created_at       timestamptz not null default now(),
  deleted_at       timestamptz
);

create index if not exists project_task_project_live
  on project_task (project_id, seq) where deleted_at is null;

-- Rates are versioned, never corrected. The workbook prices the same minute at
-- R32/min in one column and off a R1 920/hr ladder in another, and the four
-- fee-template bands disagree with both. Those are the firm's numbers; a table
-- that can hold all of them is the requirement, not a table that picks one.
create table if not exists rate_band (
  id              text primary key,
  org_id          text not null references org (id),
  code            text not null,
  label           text not null,
  hourly_rate     numeric(12, 2) not null,
  effective_from  date not null default current_date,
  created_by      text not null,
  created_at      timestamptz not null default now(),
  deleted_at      timestamptz
);

create unique index if not exists rate_band_code_live
  on rate_band (org_id, upper(btrim(code)), effective_from) where deleted_at is null;

-- Captured value, and the only place it is ever written.
--
-- `captured_amount` is set once, at insert, from the rule named in
-- `pricing_rule` and the rate in `rate_applied`. No statement in src/ updates
-- it and a test asserts that. This is the settled decision the spreadsheet got
-- wrong: there, overspend was handled by typing a smaller number over the
-- original (column K), which destroys the only evidence that the work took
-- longer than it was worth. Here the row stands and a write_down says so.
--
-- A mistyped entry is soft-deleted and re-entered. That is a different claim
-- from editing one: the deletion is dated and attributed, and the sum drops it.
create table if not exists time_entry (
  id               text primary key,
  project_id       text not null references project (id),
  user_id          text not null references app_user (id),
  entry_date       date not null,
  started_at       time,
  ended_at         time,
  minutes          integer not null check (minutes >= 0),
  activity_type    text not null,
  -- What prints on the certificate. The workbook preferred this over the
  -- activity dropdown, because "Phone call" is not a line a client will pay.
  description      text not null,
  phase_ref        text,
  prints_qty       integer not null default 0,
  travel_km        numeric(10, 2) not null default 0,
  rate_band_code   text,
  rate_applied     numeric(12, 2),
  pricing_rule     text not null,
  captured_amount  numeric(14, 2) not null,
  created_by       text not null,
  created_at       timestamptz not null default now(),
  deleted_at       timestamptz
);

create index if not exists time_entry_project_live
  on time_entry (project_id, entry_date) where deleted_at is null;

create index if not exists time_entry_user_live
  on time_entry (user_id, entry_date) where deleted_at is null;

-- The agreed quote, broken down. Not the same thing as a certificate: a
-- certificate says what is being claimed this month, and until this table
-- existed there was no stored record of what was promised in the first place,
-- so an overrun was only ever visible as one total against another.
--
-- A schedule is revised as a whole document rather than line by line, which is
-- how a fee proposal is actually reissued, so `setFeeSchedule` soft-deletes the
-- previous set and inserts the new one. The superseded rows stay: what was
-- quoted in March is the answer to a question somebody will ask in September.
create table if not exists fee_schedule_line (
  id          text primary key,
  project_id  text not null references project (id),
  seq         integer not null,
  label       text not null,
  quoted      numeric(14, 2) not null,
  created_by  text not null,
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create index if not exists fee_schedule_line_project_live
  on fee_schedule_line (project_id, seq) where deleted_at is null;

-- Where the job has got to in its own statutory process.
--
-- A log rather than a column on `project`, because "which phase" and "since
-- when" are one fact: a denormalised current phase would be free to disagree
-- with the history that produced it, and "how long has this been sitting at
-- council" is the question an overrun is usually the answer to. The current
-- phase is the newest row; a job with no rows has no phase, which is null and
-- not "phase 1".
--
-- Nothing infers this. A phase whose tasks are all ticked is not advanced for
-- you, because "the tasks are done" and "we have moved on" are different
-- claims and only a person can make the second one. Where the two disagree,
-- that disagreement is reported rather than resolved.
create table if not exists project_phase_event (
  id          text primary key,
  project_id  text not null references project (id),
  phase_ref   text not null,
  note        text,
  entered_at  timestamptz not null default now(),
  created_by  text not null,
  created_at  timestamptz not null default now()
);

create index if not exists project_phase_event_project
  on project_phase_event (project_id, entered_at desc, created_at desc);

create table if not exists payment_certificate (
  id            text primary key,
  project_id    text not null references project (id),
  seq           integer not null,
  period_start  date,
  period_end    date,
  status        text not null default 'draft' check (status in ('draft', 'issued')),
  -- Stored per certificate rather than read from a constant at render time. A
  -- reissued document must show the rate that applied when it was issued.
  vat_rate      numeric(5, 4) not null default 0.15,
  issued_at     timestamptz,
  created_by    text not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);

create unique index if not exists payment_certificate_seq_live
  on payment_certificate (project_id, seq) where deleted_at is null;

create table if not exists certificate_line (
  id              text primary key,
  certificate_id  text not null references payment_certificate (id),
  seq             integer not null,
  -- 'schedule' is hand-typed, 'phase' is billed off a project_task cloned from
  -- a template. Distinguishable on purpose: one of the two can be reconciled
  -- against the fee schedule and the other can only be read.
  source          text not null check (source in ('schedule', 'time', 'disbursement', 'phase')),
  description     text not null,
  phase_ref       text,
  pct             numeric(7, 4),
  units           numeric(12, 4),
  amount          numeric(14, 2) not null,
  time_entry_id   text references time_entry (id),
  project_task_id text references project_task (id),
  created_by      text not null,
  created_at      timestamptz not null default now(),
  deleted_at      timestamptz
);

create index if not exists certificate_line_cert_live
  on certificate_line (certificate_id, seq) where deleted_at is null;

-- `create table if not exists` above leaves an older database with the older
-- three-value constraint, so the widened one is restated here. Dropped by name
-- and re-added rather than altered, because a check constraint cannot be
-- changed in place; both statements are idempotent, which is what lets
-- migrate.js run on every boot.
alter table certificate_line drop constraint if exists certificate_line_source_check;
alter table certificate_line add constraint certificate_line_source_check
  check (source in ('schedule', 'time', 'disbursement', 'phase'));

alter table certificate_line add column if not exists project_task_id text
  references project_task (id);

-- A phase is billed once, for the same reason an hour is: billing the same
-- task on two certificates is invisible in a total, and the converse - a task
-- marked done that nobody ever charged for - is only answerable if the link
-- is a column rather than a matched description.
--
-- Not partial on `source`, because a task can only ever be reached one way.
create unique index if not exists certificate_line_project_task_live
  on certificate_line (project_task_id)
  where deleted_at is null and project_task_id is not null;

-- An hour is billed once. Without this, re-running a date range that overlaps
-- a certificate already issued bills the overlap again, and the error is
-- invisible in a total. It also makes the converse answerable: captured time
-- carrying no line is time nobody ever charged for.
create unique index if not exists certificate_line_time_entry_live
  on certificate_line (time_entry_id)
  where deleted_at is null and time_entry_id is not null;

-- The write-down. Explicit, attributed, and attached to the certificate it
-- reduces - not a smaller number typed over an honest one.
create table if not exists write_down (
  id              text primary key,
  certificate_id  text not null references payment_certificate (id),
  phase_ref       text,
  amount          numeric(14, 2) not null check (amount > 0),
  pct             numeric(7, 4),
  -- `legacy_unspecified` is reserved for rows imported from the workbook,
  -- where the discount survived but the reason for it did not. It is a value
  -- rather than a null so the column can stay NOT NULL and so the gap is
  -- reportable: a write-down nobody can explain is exactly the thing the
  -- customer asked to be shown.
  reason_code     text not null check (reason_code in (
                    'scope_creep', 'under_quoted', 'our_error',
                    'client_relationship', 'goodwill', 'legacy_unspecified')),
  note            text,
  created_by      text not null,
  created_at      timestamptz not null default now(),
  deleted_at      timestamptz
);

create index if not exists write_down_cert_live
  on write_down (certificate_id) where deleted_at is null;

-- `fee_ceiling`: work past a fixed, capped fee that the client will never be
-- charged for. Restated the way certificate_line_source_check is, because
-- `create table if not exists` leaves an older database with the older list.
alter table write_down drop constraint if exists write_down_reason_code_check;
alter table write_down add constraint write_down_reason_code_check
  check (reason_code in (
    'scope_creep', 'under_quoted', 'our_error',
    'client_relationship', 'goodwill', 'legacy_unspecified', 'fee_ceiling'));

-- A job whose quoted fee is a cap: what is certified stops at the quote, and
-- hours past it are written down (reason `fee_ceiling`) rather than billed.
-- An explicit flag, not inferred from billing_basis: some fixed-fee jobs are
-- renegotiated when scope moves and some time-and-materials jobs carry a
-- not-to-exceed, and only the firm knows which this is.
alter table project add column if not exists fee_ceiling boolean not null default false;

-- What a BOQ prices a drawing against. The drawing app measures quantities and
-- joins them against a book of rates, and until now that book was a file in the
-- repository: one mock catalogue, in rand, shared by every firm and every job.
--
-- A separate document rather than prices inside the pack or the saved drawing
-- (web/v2/SCHEMA.md #4). Pricing escalates far more often than the catalogue of
-- what can be drawn, and several books coexist - a client's negotiated rates,
-- last year's, next year's - so a drawing carries a reference and the money
-- lives here.
create table if not exists rate_book (
  id              text primary key,
  org_id          text not null references org (id),
  name            text not null,
  currency        text not null default 'ZAR',
  symbol          text not null default 'R',
  effective_from  date not null default current_date,
  is_default      boolean not null default false,
  note            text,
  created_by      text not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz
);

create unique index if not exists rate_book_name_live
  on rate_book (org_id, upper(btrim(name))) where deleted_at is null;

-- One line prices one thing. `model` is a SKU id from the pack; a line with no
-- model is the category's fallback, used when the SKU itself has no price of
-- its own (schedule.js's findRate() tries the SKU first, the category second).
--
-- The `unit` list is exactly what qtyForUnit() in web/v2/schedule.js reads. A
-- unit outside it would not fail: it would silently measure as a count, and a
-- wall priced per item is a number nobody would question until it was built.
create table if not exists rate_book_line (
  id            text primary key,
  rate_book_id  text not null references rate_book (id),
  seq           integer not null,
  model         text,
  category      text,
  description   text,
  unit          text not null check (unit in ('ea', 'm', 'm2', 'm3')),
  rate          numeric(14, 2) not null check (rate >= 0),
  created_by    text not null,
  created_at    timestamptz not null default now(),
  deleted_at    timestamptz
);

-- One book cannot price the same SKU twice, or state two fallbacks for one
-- category. A BOQ that picks whichever row the planner happened to return
-- first is a quote nobody can reproduce.
create unique index if not exists rate_book_line_model_live
  on rate_book_line (rate_book_id, upper(btrim(model)))
  where deleted_at is null and model is not null;

create unique index if not exists rate_book_line_category_live
  on rate_book_line (rate_book_id, upper(btrim(category)))
  where deleted_at is null and model is null and category is not null;

-- Which book priced this job. Null is "the firm's default as it stands today"
-- and is what every job registered before this column existed stays: that job
-- genuinely was not priced against a recorded book, and naming one now would
-- claim a provenance the record does not have.
alter table project add column if not exists rate_book_id text references rate_book (id);
