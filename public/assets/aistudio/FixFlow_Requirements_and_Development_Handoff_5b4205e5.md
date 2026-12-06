# FixFlow --- Prototype Requirements & Development Handoff

**Team:** Ritz\
**Problem statement:** PS02 --- Voice-Driven Agentic Workflow
Automation\
**Team leader:** Ritu Godiyal\
**Status:** Requirements baseline; implementation not yet started\
**Last updated:** 5 December 2026

## 1. Purpose

This document consolidates the FixFlow idea-submission requirements,
decisions and development approach discussed so far. Use it as the
handoff document when starting the implementation in a new session.

FixFlow is a multilingual, voice-driven field-service workflow agent for
appliance repair businesses in India, initially focusing on AC and
refrigerator repairs.

Primary users: - **Field technicians:** report visit outcomes and
initiate follow-up workflows by speaking naturally. - **Service
managers:** review purchase requests, approve or reject them, monitor
incomplete jobs and oversee exceptions.

FixFlow should turn spoken technician updates into verified business
actions. It is not merely a voice chatbot, speech-to-text interface or
another field-service dashboard.

## 2. Hackathon alignment

Selected problem statement: **PS02 --- Voice-Driven Agentic Workflow
Automation**.

The submitted idea deck's central demonstration is an incomplete-repair
recovery workflow:

1.  Technician reports an incomplete repair by voice.
2.  Agent retrieves the job context.
3.  Agent records the visit outcome.
4.  Inventory tool checks the required spare part and reports it
    unavailable.
5.  Agent creates a purchase request and routes it for approval.
6.  Manager approves or rejects the request.
7.  After approval, a revisit is scheduled and the job record is
    updated.

**This end-to-end workflow is the minimum complete product and must take
priority over optional enhancements.**

The submitted deck identifies these success metrics: - Time to record a
visit compared with manual entry. - Number of manual hand-offs. -
Correctness of extracted job and part details. - Successful tool
execution and recovery rate. - Time from field report to confirmed
revisit.

Responsible-execution requirements in the submitted deck: - Role-based
access. - Explicit human approval for purchases. - Validate quantities,
prices, job IDs and part compatibility. - No payment or purchase
execution without authorisation. - Audit trail for every tool call and
approval. - Use synthetic/demo records in the prototype; production
integrations require consent and security review.

### Submission deliverables discussed

-   Working prototype URL.
-   Public GitHub repository URL.
-   1--2 minute demo video.
-   Prototype deck exported as PDF and uploaded to the hackathon
    dashboard.
-   Written **Prototype Brief**: what was built and who it helps.
-   Written **Build Journey**: how the project developed and what was
    learned.

Only features actually implemented and tested should be described as
completed.

## 3. Product scope

### 3.1 Must-have features

**A. Voice-first technician interaction** - Mobile-friendly web
experience. - Browser microphone and realtime voice interaction. -
Gemini Live API as the primary realtime voice interface. - Natural
turn-taking, spoken responses and clarification. - Start with Hindi and
English for testing. - Expand language coverage only after validating
the selected model/API support and quality. - Ask clarifying questions
instead of guessing when instructions are ambiguous.

**B. Context-aware job reporting** - Identify the service job or ask for
the missing job ID. - Retrieve job details and context. - Capture visit
outcome, work performed, observations/diagnosis, required parts and
pending status. - Validate extracted details before committing. -
Persist the visit report and update job status.

**C. Inventory lookup** - Query the prototype inventory dataset. -
Validate part compatibility where data is available. - Return actual
availability and quantity from the backend. - Handle missing,
incompatible or insufficient stock.

**D. Procurement workflow** - Create a purchase request when a required
part is unavailable or insufficient. - Include job reference, part,
quantity and available supplier/quote details. - Route request to a
manager for review. - Do not place an actual supplier order or execute
payment in the prototype. - Record approval/rejection and the
responsible manager.

**E. Revisit coordination** - Collect or retrieve customer and
technician availability. - Propose a suitable slot. - Confirm the slot
where required. - Persist the revisit and update the job. - Handle
unavailability and scheduling conflicts.

**F. Exception handling and audit** - Handle missing job IDs/details,
unavailable parts, rejected approvals, scheduling conflicts, tool
failures and network interruptions. - Retry only safe, idempotent
operations. - Escalate unresolved or sensitive cases to a human. -
Record tool calls, inputs, results, approvals, failures and
timestamps. - UI must show persisted backend state, not unverified model
claims.

### 3.2 Secondary differentiators

Hackathon feedback suggested adding a standout feature such as guided
fault diagnosis or proactive SLA-breach alerts.

**Recommended secondary feature: proactive SLA monitoring** - Detect
jobs approaching or exceeding their deadline. - Identify delay reason
from available workflow data. - Notify the manager. - Recommend
corrective action. - Track whether the alert was resolved.

Add this only after the primary workflow is reliable.

**Alternative enhancement: guided fault diagnosis** - Ask diagnostic
questions based on reported symptoms. - Capture observations. - Suggest
possible causes or next checks with uncertainty clearly stated. - Avoid
unsafe repair instructions. - Escalate safety-critical or uncertain
cases.

Guided diagnosis is not a dependency for the first working prototype.

### 3.3 Out of scope initially

-   Real payment execution or actual supplier purchase placement.
-   Production integrations with real service companies.
-   PSTN/telephone calling; browser microphone is sufficient for the
    first demo.
-   Full enterprise multi-tenancy.
-   Large appliance/repair catalogue.
-   Claims of support for every Indian language without validation.
-   Advanced diagnosis before the core workflow works.

## 4. Primary end-to-end scenario

**Example: AC repair --- compressor unavailable**

1.  Technician opens an assigned job.
2.  Technician starts a voice session and reports that the AC repair is
    incomplete because the compressor is faulty/unavailable.
3.  Gemini Live API handles the realtime conversation.
4.  Agent identifies the job and retrieves its context using a backend
    tool.
5.  If the job or required details are ambiguous, the agent asks a
    clarification.
6.  Agent extracts the visit outcome and calls the visit-report tool.
7.  Backend validates and persists the visit report.
8.  Agent calls the inventory tool.
9.  Inventory tool returns that the compatible compressor is
    unavailable.
10. Agent prepares a purchase request and submits it to the backend.
11. Manager sees the pending request in the operations dashboard.
12. Manager reviews and approves or rejects it.
13. If approved, the agent coordinates the revisit.
14. Customer and technician availability are checked and a slot is
    confirmed.
15. Backend persists the revisit and updates the job.
16. Technician and manager can see the updated status and action
    history.

If approval is rejected, details are missing or an action fails, FixFlow
must report the real state and a safe next step. It must never pretend
the workflow completed.

## 5. Gemini API and agent requirements

Gemini must be central to interaction and agentic behaviour---not just a
speech-to-text layer.

### 5.1 Gemini Live API

Use it for: - Realtime audio interaction. - Natural turn-taking. -
Speech understanding and spoken responses. - Clarifying questions. -
Supported language interaction, validated against the chosen model and
modality. - Function/tool-call handoff where supported by the selected
configuration.

### 5.2 Agent orchestration

Preferred direction: **Google Agent Development Kit (ADK) with Python**,
subject to confirming hackathon environment access and compatibility.

The agent should: - Interpret technician intent. - Ground the
conversation in retrieved job and inventory context. - Select narrow
business tools. - Ask for missing information rather than guess. -
Coordinate multi-step actions. - Request human approval for sensitive
actions. - Verify tool results before reporting success. - Recover from
safe failures or escalate.

### 5.3 Initial tool contract

Define narrow, typed tools with explicit schemas: - `get_job` -
`record_visit` - `check_stock` - `create_purchase_request` -
`request_approval` or equivalent approval-routing operation -
`schedule_revisit`

Potential later tools: - `get_technician_availability` -
`get_customer_availability` - `get_job_sla_status` -
`create_sla_alert` - `get_workflow_status`

All tool calls must be authenticated and authorised. Backend validation
and business rules apply regardless of agent instructions.

### 5.4 Google Cloud / Gemini access validation

The submitted deck mentions Gemini Enterprise agent capabilities, Gemini
Live API, ADK and Google Cloud services. Exact product access and
integration capabilities must be verified in the actual shortlisted-team
environment.

The team member has redeemed the available Google Cloud credits; they
are expected to become available soon.

Before finalising deployment, verify: - Which Cloud project contains the
credits. - Credit activation and billing status. - API enablement and
IAM permissions. - Availability of the required Gemini model/API in the
project and region. - Whether hackathon-provided Gemini Enterprise /
Agent Platform access or requirements exist. - Whether ADK deployment to
the intended runtime is supported. - Model/API quotas, pricing and
limitations.

Do not assume an AI Studio API key alone satisfies a Gemini
Enterprise-specific judging requirement. Do not claim access to a
capability until verified.

## 6. Proposed technical architecture

  -----------------------------------------------------------------------
  Layer                   Proposed technology     Responsibility
  ----------------------- ----------------------- -----------------------
  Technician/manager UI   React + Vite +          Mobile-friendly
                          TypeScript              technician experience
                                                  and manager dashboard

  Realtime voice          Gemini Live API         Audio conversation,
                                                  turn-taking, tool
                                                  handoff

  Agent orchestration     Google ADK (Python)     Agent instructions,
                                                  session context and
                                                  tool orchestration

  Backend API             Python + FastAPI        Business rules,
                                                  validation, permissions
                                                  and workflows

  Database                Firestore (initial      Jobs, users, inventory,
                          preference)             requests, approvals,
                                                  revisits and audit

  Hosting                 Cloud Run / supported   Backend and agent
                          Google agent runtime    deployment

  Frontend hosting        Firebase Hosting or     Web app hosting
                          suitable equivalent     

  Observability           Cloud Logging and       Diagnostics,
                          structured logs         traceability and
                                                  performance
                                                  measurements
  -----------------------------------------------------------------------

**Architecture principle:** Gemini handles natural-language
understanding, conversational reasoning and tool selection. ADK
coordinates agent behaviour. FastAPI and deterministic backend services
enforce permissions, validation, state transitions and business rules.
Firestore stores authoritative workflow state. The UI displays confirmed
backend state.

### Security requirements

-   Never expose API keys or service-account credentials in frontend
    code or Git.
-   Use environment variables or Google Cloud Secret Manager.
-   Apply role-based access for technicians and managers.
-   Validate identity and permissions on every sensitive backend
    operation.
-   Use least-privilege IAM.
-   Avoid unnecessary personal/customer data in demo records.
-   Use synthetic records for the prototype.

## 7. Proposed repository structure

``` text
fixflow/
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── features/
│   │   ├── services/
│   │   └── types/
│   ├── public/
│   └── package.json
├── backend/
│   ├── app/
│   │   ├── api/
│   │   ├── agents/
│   │   ├── tools/
│   │   ├── services/
│   │   ├── models/
│   │   ├── repositories/
│   │   ├── auth/
│   │   └── core/
│   ├── tests/
│   └── requirements.txt
├── docs/
│   ├── requirements.md
│   ├── architecture.md
│   └── demo-scenarios.md
├── .github/workflows/ci.yml
├── .gitignore
├── .env.example
└── README.md
```

This is a starting structure, not a requirement to over-engineer. Prefer
a modular monolith over microservices for the prototype.

## 8. Development phases

Each phase should produce a runnable and testable increment.

**Phase 0 --- Environment/access verification** - Confirm local
development environment and Git. - Confirm GitHub repository access. -
Verify Cloud credit activation, project and billing. - Verify APIs, IAM,
model, region and agent runtime access. - Validate a minimal Gemini API
call and Live API session. - Record quotas and constraints.

**Phase 1 --- Repository and application foundation** - Create GitHub
repository. - Create React + Vite + TypeScript frontend. - Create
Python + FastAPI backend. - Add health endpoint. - Add configuration and
`.env.example`. - Add linting, formatting and initial tests. - Run
frontend and backend locally.

**Phase 2 --- Domain model and deterministic workflows** - Define jobs,
technicians, customers, inventory, purchase requests, approvals,
revisits and audit records. - Seed synthetic demo data. - Implement job
retrieval and visit reporting. - Implement inventory lookup. - Implement
purchase request and manager approval. - Implement revisit scheduling. -
Test business rules independently of Gemini.

**Phase 3 --- Gemini Live API and agent** - Build realtime voice
session. - Add agent instructions and session handling. - Add
job-context retrieval. - Define typed tools and connect them to backend
services. - Implement clarification and tool-result verification. -
Validate Hindi and English scenarios.

**Phase 4 --- Technician and manager experiences** - Technician job view
and voice interaction. - Transcript/visit summary and workflow status. -
Manager dashboard. - Approval/rejection controls. - Revisit and audit
history.

**Phase 5 --- End-to-end integration** - Connect complete
voice-to-workflow path. - Verify actual backend state changes. - Test
approval gates and rejected approvals. - Test error recovery, duplicate
requests and interruptions.

**Phase 6 --- Secondary differentiator** - Add proactive SLA alerts if
the core workflow is stable. - Add guided diagnosis only if time and
quality permit.

**Phase 7 --- Deployment and evaluation** - Deploy to the verified
Google Cloud environment. - Configure secrets and access. - Run deployed
smoke tests. - Measure latency, correctness, reliability and workflow
time. - Fix critical issues and prepare demo data.

**Phase 8 --- Submission** - Prepare public GitHub repository and
README. - Record 1--2 minute demo. - Write Prototype Brief and Build
Journey. - Update presentation to reflect implemented features and
measured outcomes. - Export presentation to PDF and upload it. - Verify
submission links and files.

## 9. Testing strategy

### Unit tests

Use `pytest` for: - Job status transitions. - Visit-report validation. -
Inventory quantity and part compatibility. - Purchase request
validation. - Approval rules. - Revisit constraints. - SLA deadline
calculations. - Permission checks. - Idempotency and duplicate-action
protection.

### API integration tests

Use FastAPI TestClient or HTTPX with a test database/environment: -
Valid/invalid payloads. - Missing/unknown job IDs. - Authentication and
roles. - Inventory results. - Purchase request creation. -
Approval/rejection. - Revisit persistence. - Audit records. - Error
responses and transaction consistency.

### Agent/tool tests

-   Test instructions and tool schemas.
-   Use mocked Gemini responses for deterministic orchestration tests
    where appropriate.
-   Separately test against the real Gemini model/API.
-   Verify tool choice, arguments and result handling.
-   Verify no success claim after tool failure.
-   Verify clarification when required information is missing.
-   Verify sensitive actions are approval-gated.

### End-to-end tests

Use Playwright where practical: - Technician opens a job. - Technician
reports incomplete AC repair by voice. - Agent retrieves job details. -
Visit report is persisted. - Inventory reports compressor unavailable. -
Purchase request is created. - Manager approves it. - Revisit is
scheduled. - Job status and audit history are updated.

### Voice/performance tests

Measure: - Time to first response / perceived voice latency. - Tool
execution latency. - End-to-end workflow duration. -
Speech-to-structured-field correctness. - Tool selection and argument
correctness. - Completion and recovery rates. - Cost per test
session/workflow based on actual usage.

Test Hindi and English initially, accents, code-switching, background
noise, interruptions, ambiguous speech, pauses, session interruptions
and network reconnection. Do not claim language support or accuracy
without test evidence.

### Negative/failure scenarios

-   Invalid/missing job ID.
-   Part not found, incompatible or insufficient stock.
-   Invalid quantity or price.
-   Manager rejects procurement.
-   Technician lacks permission.
-   Customer unavailable or no common revisit slot.
-   Duplicate tool invocation.
-   Concurrent updates to the same job.
-   Gemini/API timeout.
-   Backend tool failure.
-   Network interruption.
-   Agent attempts action without approval.

### Safety acceptance criteria

-   No purchase/payment execution without explicit authorisation.
-   Only authorised managers can approve.
-   Backend validates every state-changing operation.
-   Sensitive operations are auditable.
-   Operations are idempotent where possible.
-   Failed actions remain failed/pending, never successful.
-   Unresolved or unsafe cases are escalated.

## 10. Git and code delivery workflow

Use Git from the beginning.

For a solo prototype, use short-lived feature branches merged into
`main` after review. A separate `develop` branch is optional.

Example branches: - `feature/project-foundation` -
`feature/job-workflows` - `feature/gemini-live-agent` -
`feature/inventory-procurement` - `feature/manager-dashboard` -
`feature/sla-alerts`

Example workflow:

``` bash
git checkout main
git pull origin main
git checkout -b feature/inventory-workflow

# Implement changes and run checks
pytest
npm run lint
npm run build

git add .
git commit -m "feat: add inventory availability workflow"
git push -u origin feature/inventory-workflow
```

Open a pull request, review the diff, confirm CI passes and merge.

GitHub Actions should run backend tests, backend lint/format checks,
frontend lint and frontend production build on pull requests. Do not
merge failing code into the stable branch.

Initially deploy manually to validate configuration and runtime.
Automate deployment from the stable branch once the app is reliable.

Proposed pipeline:

`GitHub → GitHub Actions → tests/build → container image → Cloud Run / supported agent runtime → deployed smoke tests`

## 11. Demo plan

Target duration: **1--2 minutes**.

Tell one continuous story: 1. Introduce FixFlow and the technician's
problem. 2. Technician speaks a Hindi or English update about an
incomplete AC repair. 3. Show Gemini Live API handling the conversation.
4. Show job retrieval and visit recording. 5. Show inventory reporting
the compressor unavailable. 6. Show purchase request creation. 7. Show
manager approval. 8. Show revisit scheduling and updated job status. 9.
Briefly show audit trail and measured outcome.

Show actual tool calls and persisted state. Use seeded synthetic records
to make the demo repeatable. Avoid depending on unpredictable
supplier/customer integrations.

## 12. Metrics and evidence

  -----------------------------------------------------------------------
  Metric                              Measurement
  ----------------------------------- -----------------------------------
  Visit reporting time                Manual baseline compared with
                                      FixFlow completion time

  Manual hand-offs                    Count people/steps required to
                                      complete workflow

  Extracted field correctness         Compare structured output with
                                      expected test data

  Tool execution success              Successful valid tool operations /
                                      attempted valid operations

  Recovery rate                       Recoverable failures handled
                                      correctly / recoverable failures
                                      tested

  Revisit confirmation time           Time from technician report to
                                      confirmed revisit

  Voice latency                       Response timing across
                                      representative sessions

  Cost per workflow                   Actual API usage and cloud billing
                                      estimate
  -----------------------------------------------------------------------

Record test conditions and sample sizes. Do not present illustrative
values as measured results.

## 13. Open decisions and risks

1.  Google Cloud credits have been redeemed and are expected to become
    available soon; activation and billing remain to be verified.
2.  Exact hackathon Gemini Enterprise / Agent Platform access and
    requirements are not yet confirmed.
3.  Exact Gemini Live API model, region, quotas, supported audio
    languages and tool-calling configuration must be validated.
4.  ADK deployment target must be selected after checking available
    services and permissions.
5.  Firestore is the initial database preference; final choice depends
    on access and implementation constraints.
6.  Frontend hosting choice is open.
7.  GitHub repository has not yet been created or selected.
8.  Technician/manager authentication approach needs a demo-appropriate
    implementation.
9.  SLA thresholds and notification mechanism need definition if SLA
    alerts are included.
10. Exact submission deadline and dashboard requirements should be
    checked in the team's current hackathon portal.

### Initial development preferences discussed

-   Local development in VS Code/Cursor, with Google Cloud deployment.
-   React + Vite + TypeScript.
-   Python + FastAPI.
-   A new GitHub repository was suggested but not yet confirmed.
-   Browser microphone for first prototype; PSTN calling is out of scope
    initially.

## 14. Definition of done

-   [ ] Technician can complete the primary scenario using voice.
-   [ ] Gemini Live API is genuinely used for realtime interaction.
-   [ ] Agent retrieves demo job context.
-   [ ] Visit report is persisted.
-   [ ] Inventory result comes from backend data.
-   [ ] Purchase request is created when stock is unavailable.
-   [ ] Authorised manager can approve/reject it.
-   [ ] No purchase/payment occurs without authorisation.
-   [ ] Revisit is scheduled and persisted.
-   [ ] Job state and audit history reflect actual workflow.
-   [ ] Clarification and failure scenarios are tested.
-   [ ] Core unit, integration and end-to-end tests pass.
-   [ ] Deployed demo is accessible and stable.
-   [ ] GitHub repository is public and has setup instructions.
-   [ ] 1--2 minute demo video is ready.
-   [ ] Prototype Brief and Build Journey are ready.
-   [ ] Updated deck PDF is uploaded.
-   [ ] Submission claims match implemented and tested functionality.

## 15. Starting the next session

Attach this document in the new session and use this prompt:

> We are starting implementation of FixFlow based on this requirements
> document. First, review the requirements and help me verify the Google
> Cloud/Gemini hackathon environment and credits. Then guide me step by
> step through repository setup and the first runnable frontend/backend
> skeleton. Do not skip ahead; wait for me to run and verify each step
> before moving on.

### Collaboration rhythm

1.  Agree on one small task.
2.  Explain the design and files involved.
3.  Implement code and tests.
4.  Run and verify locally.
5.  Fix issues before proceeding.
6.  Commit and push only after checks pass.
7.  Update requirements or an implementation tracker when decisions
    change.

**Core engineering principle:** Gemini reasons and coordinates; the
backend validates and executes; the database records the truth; the UI
shows verified outcomes.

------------------------------------------------------------------------

**Source baseline:** The team's uploaded
*FixFlow_Build_with_Gemini_Idea_Submission* deck (12 slides), together
with decisions and planning discussed in the FixFlow conversation.
Proposed implementation choices and secondary features are labelled as
proposals/open decisions rather than confirmed hackathon requirements.
