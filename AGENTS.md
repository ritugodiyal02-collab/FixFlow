# FixFlow

Voice-first field-service demo: React 19 + Vite + TypeScript frontend, Python 3.12 + FastAPI backend with SQLite. The frontend can run entirely on mock data or against the FastAPI backend.

## Commands

Frontend commands run from the repo root. Use npm: `package-lock.json` is current; `bun.lock` is stale.

- `npm install`
- `npm run dev` — Vite on `http://localhost:3000`; backend CORS only allows ports 3000/3001.
- `npm run lint` — `tsc --noEmit`; there is no ESLint, formatter, or CI config.
- `npm run build` — keep the Vite plugin that copies `src/assets` to `dist/src/assets`; it preserves root-relative asset URLs.
- Frontend tests have no npm script: `npx tsx --test src/**/*.test.ts`.
  Single file: `npx tsx --test src/services/backendService.test.ts`. Uses `node:test` and `@/` imports resolved by tsx.

Backend commands run from `backend/` with `backend/.venv` — **not** the repo-root `.venv`, which lacks `google-auth`/`google-genai`.

- Install: `.venv/Scripts/python.exe -m pip install -r requirements.txt`
- All tests: `.venv/Scripts/python.exe -m unittest discover -s tests`
- One test: `.venv/Scripts/python.exe -m unittest tests.test_validation.VisitValidationTests.test_short_diagnosis_is_rejected -v`
- Seed demo DB: `.venv/Scripts/python.exe -m app.seed`
- API: `.venv/Scripts/python.exe -m uvicorn app.main:app --reload --port 8000`

On POSIX use `.venv/bin/python`. Test imports do not need Google credentials; starting uvicorn does, because `backend/app/main.py` initializes a Vertex AI client in its lifespan (`gcloud auth application-default login`). The backend reads only OS env vars (`GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, `GEMINI_LIVE_MODEL`); it does not load `.env`.

## Data modes and persistence

- `src/services/index.ts` picks one implementation at load: `dataServices` is the backend implementation only when `VITE_DATA_SOURCE=backend`; otherwise it is the in-memory mock. UI code imports `dataServices`; do not import the backend/mock implementations directly.
- Mock mode is browser-memory only: changes are lost on reload and never reach SQLite. `resetMockStore()` exists for tests.
- Backend mode needs `.env.local` (template: `.env.example`): `VITE_DATA_SOURCE=backend`, `VITE_API_BASE_URL=http://localhost:8000`, `VITE_WS_BASE_URL=ws://localhost:8000`.
- In backend mode, revisit scheduling and SLA alerts are deliberate stubs (`BACKEND_UNAVAILABLE` / `[]` in `backendService.ts`); only mock mode implements them today.
- The DB URL is CWD-relative (`sqlite:///./fixflow.db`). Run seed/API from `backend/` to use `backend/fixflow.db`; running from the repo root creates a separate, unseeded `fixflow.db`. `main.py` creates tables but never seeds.

## Auth and voice (demo-only)

- Auth is a sessionStorage role selector with hardcoded `tech-01` / `mgr-01` users; it is not security or authorization. Do not treat the client role as trusted.
- Manager approval requires header `X-Demo-Role: manager`. The voice WebSocket requires `?demoRole=technician`; the backend hardcodes `DEMO_TECHNICIAN` as `tech-01`, and the job must be assigned to that technician.
- Live voice only starts in backend mode with the technician role; browser microphone access requires localhost or HTTPS. WS path: `/ws/voice/{jobId}`.
- The Gemini Live config exposes exactly six session-bound tools; keep `job_id` out of tool parameters and never add approve/reject tools. Mutations must be confirmed on-screen before persisting.

## Business rules are duplicated

Frontend mock rules and backend rules must stay in sync:

- Frontend: `src/services/visitValidation.ts`, `inventoryProcurement.ts`, `revisitScheduling.ts`, `mock/mockService.ts`.
- Backend: `backend/app/validation.py`, `visit_service.py`, `read_service.py`.

Key invariants: part quantity 1–20; visit text fields at least 5 characters; `INCOMPLETE` requires reason, part name, and quantity; completion is blocked unless the latest visit is `COMPLETED` and no purchase request is `PENDING_APPROVAL`; rejection needs a note of at least 3 characters; duplicate pending purchase requests are prevented.

## Source-of-truth notes

`public/assets/aistudio/FixFlow_Requirements_and_Development_Handoff_5b4205e5.md` is the product baseline, but its proposed Firestore/ADK architecture is not implemented (the code uses SQLite and the Gemini SDK directly). Trust code/config over that document. `fixflow-data-review.txt` is a captured review dump, not source.
