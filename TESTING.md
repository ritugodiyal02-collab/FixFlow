# FixFlow test data and end-to-end validation

This guide describes the dedicated, deterministic test fixtures used before
end-to-end validation. The fixtures live in `backend/app/test_seed.py` and are
kept separate from the normal demo seed (`backend/app/seed.py`).

All fixture records use stable `TEST-`-prefixed IDs. That prefix is the only
marker needed: the current SQLite schema stores customers, technicians,
managers, appliances, appliance models and suppliers as JSON columns (there are
no tables for them), so no database-model changes were needed.

## Seeing the seeded data in the UI

The seeder writes only to SQLite. The UI reads from SQLite **through the
FastAPI backend**, and only when the frontend is in backend data mode:

1. Seed the database that the backend will open. Run from `backend/` so the
   CWD-relative `sqlite:///./fixflow.db` resolves to `backend/fixflow.db`:

   ```bash
   cd backend
   .venv/Scripts/python.exe -m app.test_seed
   ```

2. Start the API from that same `backend/` directory (otherwise it opens a
   different, empty DB):

   ```bash
   .venv/Scripts/python.exe -m uvicorn app.main:app --reload --port 8000
   ```

   Voice may report "unavailable" without Google ADC credentials; the normal
   job/approval/revisit APIs still work.

3. Confirm `.env.local` in the repo root selects backend mode (this is already
   the case in this checkout):

   ```ini
   VITE_DATA_SOURCE="backend"
   VITE_API_BASE_URL="http://localhost:8000"
   VITE_WS_BASE_URL="ws://localhost:8000"
   ```

   Vite reads env vars at startup, so **restart `npm run dev`** after changing
   this file. Keep the dev server on port 3000 or 3001 — the backend CORS
   policy only allows those ports.

4. Open `http://localhost:3000` and choose a role on the login screen:
   - **Technician** (`tech-01`, Rohan Verma) lands on `/technician/jobs` and
     lists all eight `TEST-JOB-*` jobs. Open one to see its visits, stock
     checks, purchase requests and audit trail.
   - **Manager** (`mgr-01`) lands on `/manager/dashboard` and shows the three
     pending `TEST-PR-*` approvals on the approvals screen.

   If you seeded after the page was already open, press the page's
   **Refresh Data** / reload button.

5. For voice scenarios, use the Technician role and open a job assigned to
   `tech-01` (all fixtures are). Live voice additionally needs Google
   application-default credentials and browser microphone access on localhost.

If you see the old mock jobs instead of `TEST-*` jobs, the frontend is still in
mock mode (check `.env.local` and restart the dev server). If you get network
errors, check that uvicorn is running on port 8000 and that the dev server is on
3000/3001. If the DB looks empty, you seeded from the wrong directory.

## Seeding

Run all commands from `backend/` (the SQLite URL is CWD-relative) using the
backend virtual environment:

```bat
:: PowerShell / CMD
.venv\Scripts\python.exe -m app.test_seed
.venv\Scripts\python.exe -m app.test_seed --reset
```

```bash
# Git Bash / POSIX — use forward slashes; backslashes are eaten by the shell
.venv/Scripts/python.exe -m app.test_seed
.venv/Scripts/python.exe -m app.test_seed --reset
```

On Linux/macOS use `.venv/bin/python`.

- `python -m app.test_seed` is idempotent: it inserts only missing `TEST-` IDs
  and never overwrites an existing record or an active workflow state.
- `python -m app.test_seed --reset` deletes **only** the dedicated fixtures
  (all child rows for the `TEST-` jobs, then the `TEST-` jobs and parts) and
  immediately seeds them again. Demo/production records such as `JOB-AC-2041`,
  `JOB-RF-1088`, `CMP-VLT-15T-R32` and `CMP-LG-RF322-INV` are never deleted or
  modified.

Running the tests:

```bash
.venv/Scripts/python.exe -m unittest tests.test_test_seed -v
.venv/Scripts/python.exe -m unittest discover -s tests
```

## Test jobs and their purposes

Every fixture job is assigned to the demo technician `tech-01` so a live voice
session can bind to it (`demoRole=technician`, WS path `/ws/voice/{jobId}`).

| Job ID | Scenario | Initial status | What to run |
| --- | --- | --- | --- |
| `TEST-JOB-01-HAPPY` | 1. Happy path — compressor shortage and complete repair | `ASSIGNED` | Voice: report incomplete with the zero-stock Voltas compressor -> pending PR -> manager approves -> schedule revisit -> complete the job. |
| `TEST-JOB-02-REGIONAL` | 2. Regional language conversation — assigned AC repair | `ASSIGNED` | Start a voice session on this job and run the AC compressor flow in a regional language (e.g. Gujarati or Tamil). The appliance is a Voltas 1.5T split AC; `tech-01` supports multi-language detection. |
| `TEST-JOB-03-STOCK` | 3. Available inventory + revisit availability | `INCOMPLETE_PART_REQUIRED` | The compatible alternative compressor is in stock (zero shortage), so `check_stock` reports `IN_STOCK`, no purchase is required, and revisit slots are available/eligible. |
| `TEST-JOB-04-AMBIGUOUS` | 4. Ambiguous component — multiple matching parts | `ASSIGNED` | Ask about a "compressor": both the zero-stock OEM SKU and the in-stock alternative are compatible, so the assistant must ask a clarification question. |
| `TEST-JOB-05-REJECT` | 5. Purchase rejection — pending manager approval | `AWAITING_APPROVAL` | As manager `mgr-01` (`X-Demo-Role: manager`), reject `TEST-PR-05-REJECT` with a note of at least 3 characters. |
| `TEST-JOB-06-DUPLICATE` | 6. Duplicate action — existing pending purchase request | `AWAITING_APPROVAL` | Retry `create_purchase_request` for the compressor; the existing pending PR prevents a duplicate (`duplicatePrevented: true`). |
| `TEST-JOB-07-VOICE` | 7. Network interruption — active voice job | `IN_PROGRESS` | Active job with no pending approval blockers: open `/ws/voice/TEST-JOB-07-VOICE?demoRole=technician` and test reconnect/interruption recovery. |
| `TEST-JOB-08-UNAUTHORIZED` | 8. Unauthorized action — technician attempts manager approval | `AWAITING_APPROVAL` | Call `POST /api/approvals/TEST-PR-08-UNAUTHORIZED/decision` as a technician; the `X-Demo-Role` header must cause HTTP 403. |

## Demo identities used by the fixtures

These are hardcoded demo identities, not real authentication. Do not treat the
client-side role as trusted.

- Technician: `tech-01` — Rohan Verma, Bengaluru East, supports multi-language voice reporting (including English, Hindi, and regional languages).
  This is the backend's `DEMO_TECHNICIAN`; the voice WebSocket only binds to
  jobs assigned to this ID.
- Second technician (for negative tests): `tech-02` — Priya Nair (Synthetic).
- Manager: `mgr-01` — Anita Rao (Synthetic) in the seed data. The frontend's
  login card shows the same `mgr-01` ID with the display name "Priya Nair";
  only the ID/role matter for the API. Manager-only approvals require the
  `X-Demo-Role: manager` header, which the UI sends automatically.
- Second manager: `mgr-02` — Vikram Shetty (Synthetic).
- Customers: `TEST-CUST-01` … `TEST-CUST-08`, clearly synthetic Indian names,
  phone numbers and Bengaluru localities (e.g. Aditi Sharma, Rahul Menon,
  Kavya Iyer, Arjun Nair).
- Suppliers (embedded in inventory parts): `TEST-SUP-DHV-01` (Deccan HVAC
  Spares), `TEST-SUP-ACD-02` (Apex Cooling Distributors), `TEST-SUP-KRC-03`
  (Kaveri Refrigeration Components) — all marked Synthetic with quote prefixes
  `QT-TEST-DHV`, `QT-TEST-ACD`, `QT-TEST-KRC`.

## Initial inventory state

All parts are category `AC`, live in `Bengaluru Central Depot (Test Fixture)`,
and use `TEST-` SKUs so they cannot collide with demo SKUs.

| Part ID | SKU | Purpose | Qty | Price (INR) | Compatibility |
| --- | --- | --- | ---: | ---: | --- |
| `TEST-PART-VLT-COMP-ZERO` | `TEST-CMP-VLT-15T-R32` | Voltas 1.5T compressor, zero stock | 0 | 7850 | Voltas / `183V Vectra Elite 1.5T` |
| `TEST-PART-VLT-COMP-ALT` | `TEST-CMP-VLT-15T-ALT` | Compatible alternative with sufficient stock | 4 | 7420 | Voltas / `183V Vectra Elite 1.5T` |
| `TEST-PART-VLT-FAN-MOTOR` | `TEST-MTR-VLT-15W-FAN` | Outdoor fan motor | 3 | 2350 | Voltas / `183V Vectra Elite 1.5T` |
| `TEST-PART-VLT-INV-PCB` | `TEST-PCB-VLT-15T-OUT` | Inverter PCB | 0 | 5400 | Voltas / `183V Vectra Elite 1.5T` |
| `TEST-PART-UNI-CAPACITOR` | `TEST-CAP-UNI-35UF-AC` | Capacitor (multi-brand) | 6 | 480 | Voltas, Daikin, Blue Star / three models |

Compatibility is established only through the schema's
`compatible_brands`/`compatible_models` lists and verified with the real
`part_is_compatible()` helper. The alternative compressor is a synthetic
OEM-equivalent asserting the same brand and model as the zero-stock compressor;
no compatibility table or relationship was invented.

Purchase-request fixtures are `TEST-PR-05-REJECT`, `TEST-PR-06-DUPLICATE` and
`TEST-PR-08-UNAUTHORIZED`, each `PENDING_APPROVAL`, linked to its matching
`TEST-VR-*` visit and the zero-stock compressor part. Stock-check and audit
fixtures (`TEST-IC-*`, `TEST-AUD-*`) use stable IDs too.

Revisit slots are not database rows: they come from the static
`SLOT_TEMPLATES` catalogue in `backend/app/revisit_service.py`. `TEST-JOB-03-STOCK`
is the eligible fixture (in-stock check with zero shortage and no pending PR),
so `GET /api/jobs/TEST-JOB-03-STOCK/revisit-slots` returns available slots.

## Agentic voice workflow verification

The voice assistant now keeps Gemini Live active while a report preview is
open. Microphone audio is never gated by a pending confirmation; only unrelated
mutations (visit save, status change, purchase request, stock check) are
blocked server-side until the preview is resolved. Voice corrections use the
`update_report_field` tool, which edits the active preview in place and never
saves it. Manual field edits use the same preview state. Purchase requests are
also staged and require explicit on-screen confirmation before persistence.

Intent guardrails run server-side: naming a component does **not** authorise an
inventory lookup. `check_stock` is permitted only after an explicit stock
request or a confirmed replacement. `get_diagnosis_plan` supplies guided checks
one at a time and remembers earlier answers. `search_inventory` lists only
compatible parts with SKUs, specifications and actual stock; when several match,
`select_inventory_part` records the technician's chosen SKU without saving.

When a technician describes work already done, a report is staged automatically
with a natural acknowledgement of the outcome. The acknowledgement is never a
confirmation: nothing is saved until the on-screen confirm control arrives with
the matching confirmation ID. Conversation writes convert Pydantic payloads with
`model_dump(mode="json")` and roll back safely on failure, so a persistence
error cannot leave the WebSocket session in a failed transaction state.

Conversation context is persisted in the `conversation_contexts` table. On
reconnect the new Live session receives a summary containing workflow state,
previous visits, purchase requests and recent tool results. A stale pending
confirmation is marked for review and is never auto-executed.

Verification commands (from `backend/`):

```bash
.venv/Scripts/python.exe -m unittest discover -s tests
.venv/Scripts/python.exe -m unittest tests.test_voice -v
.venv/Scripts/python.exe -m unittest tests.test_conversation -v
.venv/Scripts/python.exe -m unittest tests.test_migrations -v
.venv/Scripts/python.exe -m app.migrations
```

From the repo root:

```bash
npm run lint
npx tsx --test src/**/*.test.ts
npm run build
```

Suggested UI check: seed fixtures, start the API and dev server, open
`TEST-JOB-04-AMBIGUOUS` as `tech-01`, start the assistant and say "compressor is
faulty" - the assistant should ask diagnostic questions, not call `check_stock`.
Then say "please check stock"; correct the staged report by voice and by typing;
confirm once and verify a single visit is persisted.

## Resetting fixtures

```bat
.venv\Scripts\python.exe -m app.test_seed --reset
```

This deletes only `TEST-` jobs, `TEST-` parts, and all child rows belonging to
the `TEST-` jobs (visits, inventory checks, purchase requests, audits,
revisits), then reseeds them from scratch. It never deletes demo records and
never overwrites a partially completed workflow: a plain `test_seed` run skips
any fixture ID that already exists.
