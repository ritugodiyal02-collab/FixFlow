import os
import asyncio
import json
import logging
import secrets
import time
from contextlib import asynccontextmanager

import google.auth
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from google.auth.transport.requests import Request
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.database import get_db, engine
from app.migrations import migrate_database
from app.read_service import (
    get_dashboard_summary,
    get_inventory_parts,
    get_job_detail,
    get_jobs,
    get_purchase_requests,
)
from app.revisit_service import get_revisit_availability, schedule_revisit
from app.schemas import (
    CreateVisitReportRequest,
    ManagerDecisionRequest,
    ScheduleRevisitRequest,
)
from app.visit_service import submit_visit_report, decide_purchase_request
from app.voice import (
    SerializedCredentials,
    VoiceRuntime,
    create_live_client,
    router as voice_router,
)


# In production, migrations should be run as a separate step.
# For local dev and convenience, we can still trigger them on startup 
# if SKIP_AUTO_MIGRATION is not set.
if os.getenv("SKIP_AUTO_MIGRATION") != "1":
    try:
        migrate_database()
    except Exception as e:
        # We don't want to crash the whole app if DB is not ready yet in some envs,
        # but we should log it loudly.
        logging.getLogger("uvicorn.error").error(f"Migration failed on startup: {e}")


logger = logging.getLogger("uvicorn.error")


def _log_voice_worker(event: str, worker_id: str, **details) -> None:
    logger.info(
        json.dumps(
            {
                "log_type": "voice_worker",
                "event": event,
                "worker_id": worker_id,
                **details,
            },
            ensure_ascii=True,
        )
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    worker_id = secrets.token_urlsafe(9)
    runtime: VoiceRuntime | None = None
    try:
        credential_started_at = time.perf_counter()
        credentials, _ = await asyncio.to_thread(
            google.auth.default,
            scopes=["https://www.googleapis.com/auth/cloud-platform"],
        )
        # One wrapper, shared with the SDK, serializes every token refresh.
        credentials = SerializedCredentials(credentials)
        credential_discovery_ms = round(
            (time.perf_counter() - credential_started_at) * 1000,
            2,
        )
        _log_voice_worker(
            "adc_credential_discovery_completed",
            worker_id,
            phase_ms=credential_discovery_ms,
        )

        startup_token_refresh_ms = 0.0
        if not credentials.token or credentials.expired:
            refresh_started_at = time.perf_counter()
            _log_voice_worker("adc_token_refresh_initiated", worker_id)
            await asyncio.to_thread(credentials.refresh, Request())
            startup_token_refresh_ms = round(
                (time.perf_counter() - refresh_started_at) * 1000,
                2,
            )
            _log_voice_worker(
                "adc_token_refresh_completed",
                worker_id,
                phase_ms=startup_token_refresh_ms,
            )
        else:
            _log_voice_worker(
                "adc_token_refresh_skipped",
                worker_id,
                reason="credential_valid",
            )

        client_started_at = time.perf_counter()
        client = create_live_client(credentials)
        client_initialization_ms = round(
            (time.perf_counter() - client_started_at) * 1000,
            2,
        )
        runtime = VoiceRuntime(
            client=client,
            credentials=credentials,
            credential_lock=asyncio.Lock(),
            worker_id=worker_id,
            client_initialization_ms=client_initialization_ms,
            credential_discovery_ms=credential_discovery_ms,
            startup_token_refresh_ms=startup_token_refresh_ms,
        )
        app.state.voice_runtime = runtime
        _log_voice_worker(
            "genai_client_initialized",
            worker_id,
            phase_ms=client_initialization_ms,
        )
    except Exception as error:
        # Non-voice APIs must remain available when Google credentials are
        # missing or the GenAI client cannot be created.
        app.state.voice_runtime = None
        logger.error(
            json.dumps(
                {
                    "log_type": "voice_worker",
                    "event": "voice_runtime_unavailable",
                    "worker_id": worker_id,
                    "exception_type": type(error).__name__,
                },
                ensure_ascii=True,
            )
        )

    application_error: BaseException | None = None
    try:
        yield
    except BaseException as error:
        application_error = error
        raise
    finally:
        app.state.voice_runtime = None
        if runtime is None:
            _log_voice_worker("voice_runtime_cleanup_skipped", worker_id, reason="not_initialized")
        else:
            client = runtime.client
            cleanup_errors: list[BaseException] = []
            try:
                await client.aio.aclose()
            except BaseException as error:
                cleanup_errors.append(error)
                logger.error(
                    json.dumps(
                        {
                            "log_type": "voice_worker",
                            "event": "genai_async_client_close_failed",
                            "worker_id": worker_id,
                            "exception_type": type(error).__name__,
                        },
                        ensure_ascii=True,
                    )
                )
            try:
                client.close()
            except BaseException as error:
                cleanup_errors.append(error)
                logger.error(
                    json.dumps(
                        {
                            "log_type": "voice_worker",
                            "event": "genai_sync_client_close_failed",
                            "worker_id": worker_id,
                            "exception_type": type(error).__name__,
                        },
                        ensure_ascii=True,
                    )
                )
            _log_voice_worker("genai_client_closed", worker_id)
            if cleanup_errors and application_error is None:
                raise cleanup_errors[0]


app = FastAPI(
    title="FixFlow API",
    description="Backend API for FixFlow field-service automation",
    version="0.2.0",
    lifespan=lifespan,
)

# CORS configuration: support both local dev and production origin
raw_origins = os.getenv("CORS_ALLOWED_ORIGINS", "")
allowed_origins = [origin.strip() for origin in raw_origins.split(",") if origin.strip()]
if not allowed_origins:
    allowed_origins = [
        "https://fixflow-7861.ai.studio",
        "https://ritugodiyal02-fixflow-7861.ai.studio",
        "https://fixflow-7861-643.ai.studio", # Common variation
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001",
    ]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=r"https://.*\.ai\.studio",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(voice_router)


@app.get("/health")
async def health_check():
    runtime = getattr(app.state, "voice_runtime", None)
    
    # Check database connectivity
    db_status = "unverified"
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
            db_status = "connected"
    except Exception as e:
        db_status = f"error: {str(e)}"
        
    return {
        "status": "healthy" if "error" not in db_status else "degraded",
        "service": "fixflow-api",
        "database": db_status,
        "voice": "ready" if isinstance(runtime, VoiceRuntime) else "unavailable",
    }


@app.get("/api/dashboard/summary")
def manager_dashboard_summary(
    db: Session = Depends(get_db),
):
    return get_dashboard_summary(db)


@app.post("/api/jobs/{job_id}/visits")
def create_visit_report(
    job_id: str,
    report: CreateVisitReportRequest,
    db: Session = Depends(get_db),
):
    result = submit_visit_report(db, job_id, report)
    detail = get_job_detail(db, job_id)
    if detail is None:
        raise HTTPException(
            status_code=500,
            detail="Job detail could not be loaded after visit submission.",
        )

    visit_report = next(
        (
            item for item in detail["visitReports"]
            if item["id"] == result["visitReport"]["id"]
        ),
        None,
    )
    if visit_report is None:
        raise HTTPException(
            status_code=500,
            detail="Visit report could not be loaded after submission.",
        )

    purchase_request = result["purchaseRequest"]
    if purchase_request is not None:
        purchase_request = next(
            (
                item for item in detail["purchaseRequests"]
                if item["id"] == purchase_request["id"]
            ),
            None,
        )
        if purchase_request is None:
            raise HTTPException(
                status_code=500,
                detail="Purchase request could not be loaded after submission.",
            )

    return {
        **result,
        "visitReport": visit_report,
        "purchaseRequest": purchase_request,
        "jobDetail": detail,
    }


@app.get("/api/jobs")
def list_jobs(
    technician_id: str | None = Query(default=None, alias="technicianId"),
    db: Session = Depends(get_db),
):
    return get_jobs(db, technician_id)


@app.get("/api/jobs/{job_id}")
def read_job_detail(
    job_id: str,
    db: Session = Depends(get_db),
):
    detail = get_job_detail(db, job_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    return detail


@app.get("/api/inventory")
def list_inventory_parts(
    category: str | None = None,
    db: Session = Depends(get_db),
):
    return get_inventory_parts(db, category)


@app.get("/api/jobs/{job_id}/revisit-slots")
def list_revisit_slots(
    job_id: str,
    db: Session = Depends(get_db),
):
    return get_revisit_availability(db, job_id)


@app.post("/api/jobs/{job_id}/revisit")
def create_revisit(
    job_id: str,
    request: ScheduleRevisitRequest,
    db: Session = Depends(get_db),
):
    revisit = schedule_revisit(db, job_id, request)
    detail = get_job_detail(db, job_id)
    if detail is None:
        raise HTTPException(
            status_code=500,
            detail="Job detail could not be loaded after revisit scheduling.",
        )
    return {"revisit": revisit, "jobDetail": detail}


@app.get("/api/approvals")
def list_purchase_requests(
    db: Session = Depends(get_db),
):
    return get_purchase_requests(db)


@app.post("/api/approvals/{request_id}/decision")
def purchase_request_decision(
    request_id: str,
    decision: ManagerDecisionRequest,
    x_demo_role: str = Header(default=""),
    db: Session = Depends(get_db),
):
    # DEMO ONLY: replace with Firebase ID-token verification.
    if x_demo_role.lower() != "manager":
        raise HTTPException(
            status_code=403,
            detail="Only managers can decide purchase requests.",
        )

    result = decide_purchase_request(db, request_id, decision)
    detail = get_job_detail(db, result["jobId"])
    if detail is None:
        raise HTTPException(
            status_code=500,
            detail="Job detail could not be loaded after purchase decision.",
        )

    purchase_request = next(
        (
            item for item in detail["purchaseRequests"]
            if item["id"] == request_id
        ),
        None,
    )
    if purchase_request is None:
        raise HTTPException(
            status_code=500,
            detail="Purchase request could not be loaded after decision.",
        )

    return {
        "purchaseRequest": purchase_request,
        "jobDetail": detail,
    }