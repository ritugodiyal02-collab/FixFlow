
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

from app.database import Base, engine, get_db
from app.read_service import (
    get_dashboard_summary,
    get_inventory_parts,
    get_job_detail,
    get_jobs,
    get_purchase_requests,
)
from app.schemas import CreateVisitReportRequest, ManagerDecisionRequest
from app.visit_service import submit_visit_report, decide_purchase_request
from app.voice import router as voice_router


Base.metadata.create_all(bind=engine)

app = FastAPI(
    title="FixFlow API",
    description="Backend API for FixFlow field-service automation",
    version="0.2.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(voice_router)


@app.get("/health")
async def health_check():
    return {
        "status": "healthy",
        "service": "fixflow-api",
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