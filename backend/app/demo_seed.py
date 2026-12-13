
import uuid
import json
from datetime import datetime, timedelta, timezone
from sqlalchemy import select
from app.database import SessionLocal, engine
from app.models import Base, Job, InventoryPart, VisitReport, PurchaseRequest, RevisitSchedule, AuditLog, InventoryCheck

def now_iso():
    return datetime.now(timezone.utc).isoformat()

def new_id(prefix):
    return f"{prefix}-{uuid.uuid4().hex[:8].upper()}"

# Constants matching application config
DEMO_TECHNICIAN = {"id": "tech-01", "name": "Rohan Verma", "zone": "Bengaluru East", "languages": ["Hindi", "English", "Kannada"]}
DEMO_MANAGER = {"id": "mgr-01", "name": "Priya Nair"}

APPLIANCES = [
    {"category": "AC", "brand": "Voltas", "models": ["183V Vectra Elite", "1.5T 3 Star Inverter"], "capacity": "1.5 Ton"},
    {"category": "AC", "brand": "Daikin", "models": ["FTKF50TV", "FTHT35TV"], "capacity": "1.5 Ton / 1 Ton"},
    {"category": "AC", "brand": "Blue Star", "models": ["IA318VNU", "IA312VNU"], "capacity": "1.5 Ton / 1 Ton"},
    {"category": "AC", "brand": "LG", "models": ["MS-Q18YNZA", "PS-Q19YNZE"], "capacity": "1.5 Ton Dual Inverter"},
    {"category": "REFRIGERATOR", "brand": "LG", "models": ["GL-T322RPZY", "GL-D201RPZY"], "capacity": "322L / 190L"},
    {"category": "REFRIGERATOR", "brand": "Samsung", "models": ["RT28A3452S8", "RR21A2C2XDX"], "capacity": "253L / 198L"},
]

LOCALITIES = ["Indiranagar", "Koramangala", "HSR Layout", "Whitefield", "Marathahalli", "Domlur", "Jayanagar", "Bellandur"]

def seed_demo_data():
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()

    try:
        # 1. Seed Inventory (Safer)
        parts_to_seed = [
            {
                "id": "INV-CMP-VLT-01",
                "sku": "CMP-VLT-15T-R32",
                "name": "AC Compressor — Voltas 1.5T R32 Inverter Rotary",
                "category": "AC",
                "brands": ["Voltas"],
                "models": ["183V Vectra Elite", "Universal"],
                "qty": 0,
                "price": 7850,
                "supplier": {"id": "SUP-DHV-01", "name": "Deccan HVAC Spares", "leadTimeDays": 1, "quotePrefix": "QT-DHV"}
            },
            {
                "id": "INV-CAP-UNI-01",
                "sku": "TEST-CAP-UNI-35UF-AC",
                "name": "Universal 35uF AC Dual Run Capacitor",
                "category": "AC",
                "brands": ["Universal", "Voltas", "LG", "Daikin"],
                "models": ["Universal"],
                "qty": 10,
                "price": 450,
                "supplier": {"id": "SUP-GEN-01", "name": "General Spares Hub", "leadTimeDays": 0, "quotePrefix": "QT-GEN"}
            },
            {
                "id": "INV-CMP-LG-01",
                "sku": "CMP-LG-RF322-INV",
                "name": "Refrigerator Compressor — LG 322L Smart Inverter",
                "category": "REFRIGERATOR",
                "brands": ["LG"],
                "models": ["GL-T322RPZY", "Universal"],
                "qty": 2,
                "price": 6950,
                "supplier": {"id": "SUP-KRC-03", "name": "Kaveri Refrigeration", "leadTimeDays": 2, "quotePrefix": "QT-KRC"}
            },
            {
                "id": "INV-MTR-VLT-01",
                "sku": "FAN-MTR-VLT-15",
                "name": "Outdoor Fan Motor — Voltas 1.5T",
                "category": "AC",
                "brands": ["Voltas"],
                "models": ["183V Vectra Elite", "Universal"],
                "qty": 5,
                "price": 2450,
                "supplier": {"id": "SUP-DHV-01", "name": "Deccan HVAC Spares", "leadTimeDays": 1, "quotePrefix": "QT-DHV"}
            },
            {
                "id": "INV-PCB-SAM-01",
                "sku": "PCB-SAM-RT28",
                "name": "Main Control PCB — Samsung RT28",
                "category": "REFRIGERATOR",
                "brands": ["Samsung"],
                "models": ["RT28A3452S8", "Universal"],
                "qty": 0,
                "price": 3850,
                "supplier": {"id": "SUP-SAM-01", "name": "Samsung Authorized Spares", "leadTimeDays": 3, "quotePrefix": "QT-SAM"}
            }
        ]

        for p in parts_to_seed:
            existing_by_id = db.get(InventoryPart, p["id"])
            existing_by_sku = db.scalar(select(InventoryPart).where(InventoryPart.sku == p["sku"]))
            if not existing_by_id and not existing_by_sku:
                db.add(InventoryPart(
                    id=p["id"], sku=p["sku"], name=p["name"], category=p["category"],
                    compatible_brands=p["brands"], compatible_models=p["models"],
                    available_quantity=p["qty"], min_stock_threshold=1,
                    unit_price_inr=p["price"], warehouse_location="Bengaluru Central Depot",
                    supplier=p["supplier"]
                ))
            elif existing_by_sku and not existing_by_id:
                # Update existing record's ID to match if SKU matches but ID doesn't? 
                # No, just skip or use the existing one.
                pass

        db.flush()

        # Featured Job: DEMO-AC-CAPACITOR
        featured_id = "DEMO-AC-CAPACITOR"
        if not db.get(Job, featured_id):
            db.add(Job(
                id=featured_id,
                title="Split AC not cooling — Suspected capacitor failure",
                reported_issue="Customer reports fan is running but compressor does not start. Humming sound from ODU.",
                status="ASSIGNED",
                priority="HIGH",
                appliance={
                    "category": "AC", "brand": "Voltas", "modelNumber": "183V Vectra Elite",
                    "capacityLabel": "1.5 Ton Inverter Split AC", "warrantyStatus": "OUT_OF_WARRANTY"
                },
                customer={
                    "id": "CUST-DEMO-01", "name": "Akash Gupta", "phone": "+91 90000 11000",
                    "locality": "Indiranagar", "city": "Bengaluru", "addressLine": "House 12, 4th Cross, Indiranagar",
                    "preferredWindow": "Today, 10:00 AM – 12:00 PM"
                },
                assigned_technician=DEMO_TECHNICIAN,
                scheduled_slot="Today, 10:00 AM – 12:00 PM",
                sla_deadline_iso=(datetime.now(timezone.utc) + timedelta(hours=24)).isoformat(),
                updated_at_iso=now_iso()
            ))
            db.commit()

        # Status Distribution
        # 6 ASSIGNED, 5 IN_PROGRESS, 5 INCOMPLETE_PART_REQUIRED, 4 AWAITING_APPROVAL, 4 APPROVED (Pending Revisit), 2 REVISIT_SCHEDULED, 4 COMPLETED
        
        status_specs = [
            ("ASSIGNED", 20, {}),
            ("IN_PROGRESS", 4, {"visit": True}),
            ("INCOMPLETE_PART_REQUIRED", 4, {"visit": True, "part": True}),
            ("AWAITING_APPROVAL", 3, {"visit": True, "part": True, "pr": "PENDING_APPROVAL"}),
            ("APPROVED_REVISIT_PENDING", 3, {"visit": True, "part": True, "pr": "APPROVED"}),
            ("REVISIT_SCHEDULED", 2, {"visit": True, "part": True, "pr": "APPROVED", "revisit": True}),
            ("COMPLETED", 3, {"visit": True, "outcome": "COMPLETED"})
        ]

        job_idx = 1
        for status_label, count, options in status_specs:
            real_status = "INCOMPLETE_PART_REQUIRED" if status_label == "APPROVED_REVISIT_PENDING" else status_label
            
            for _ in range(count):
                job_id = f"JOB-PROD-{job_idx:03d}"
                job_idx += 1
                
                if db.get(Job, job_id):
                    continue
                
                app = APPLIANCES[job_idx % len(APPLIANCES)]
                loc = LOCALITIES[job_idx % len(LOCALITIES)]
                
                job = Job(
                    id=job_id,
                    title=f"{app['category']} Repair — {app['brand']} {app['models'][0]}",
                    reported_issue=f"Reported issue with {app['category']} in {loc}.",
                    status=real_status,
                    priority="URGENT" if job_idx % 7 == 0 else "HIGH" if job_idx % 3 == 0 else "STANDARD",
                    appliance={
                        "category": app["category"], "brand": app["brand"], "modelNumber": app["models"][0],
                        "capacityLabel": app["capacity"], "warrantyStatus": "IN_WARRANTY" if job_idx % 4 == 0 else "OUT_OF_WARRANTY"
                    },
                    customer={
                        "id": f"CUST-PROD-{job_id}", "name": f"Client {job_idx}", "phone": f"+91 99000 {job_idx:05d}",
                        "locality": loc, "city": "Bengaluru", "addressLine": f"Apartment {job_idx}, {loc}",
                        "preferredWindow": "Today, 04:00 PM – 06:00 PM"
                    },
                    assigned_technician=DEMO_TECHNICIAN,
                    scheduled_slot="Today, 04:00 PM – 06:00 PM",
                    sla_deadline_iso=(datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
                    updated_at_iso=now_iso()
                )
                db.add(job)
                db.flush()

                if options.get("visit"):
                    vr_id = new_id("VR")
                    outcome = options.get("outcome", "INCOMPLETE")
                    vr = VisitReport(
                        id=vr_id, job_id=job_id, technician_id=DEMO_TECHNICIAN["id"], technician_name=DEMO_TECHNICIAN["name"],
                        visit_date_time_iso=now_iso(), outcome=outcome,
                        work_performed="Standard diagnostic check.", observations="Observed normal operating parameters except for the reported fault.",
                        diagnosis="Fault confirmed after testing.",
                        incomplete_reason="PART_REQUIRED" if outcome == "INCOMPLETE" else None,
                        required_part_sku="CMP-VLT-15T-R32" if app["category"] == "AC" else "CMP-LG-RF322-INV",
                        required_part_name="Replacement Component",
                        required_quantity=1 if outcome == "INCOMPLETE" else None,
                        submitted_at_iso=now_iso()
                    )
                    db.add(vr)
                    db.flush()

                    if options.get("pr"):
                        pr_status = options["pr"]
                        pr_id = new_id("PR")
                        pr = PurchaseRequest(
                            id=pr_id, job_id=job_id, visit_report_id=vr_id,
                            part_id="INV-CMP-VLT-01" if app["category"] == "AC" else "INV-CMP-LG-01",
                            part_sku="CMP-VLT-15T-R32" if app["category"] == "AC" else "CMP-LG-RF322-INV",
                            part_name="Required Part", required_quantity=1, available_quantity=0, shortage_quantity=1,
                            unit_price_inr=7850, total_amount_inr=7850, status=pr_status,
                            decided_by_manager_id=DEMO_MANAGER["id"] if pr_status == "APPROVED" else None,
                            decision_note="Approval granted." if pr_status == "APPROVED" else None
                        )
                        db.add(pr)
                        db.flush()

                    if options.get("revisit"):
                        rv_id = new_id("RV")
                        db.add(RevisitSchedule(
                            id=rv_id, job_id=job_id, slot_id="SLOT-2026-12-14-PM2",
                            date_label="Mon, 14 Dec", time_window="04:30 PM – 06:30 PM",
                            proposed_window="Mon, 14 Dec · 04:30 PM – 06:30 PM",
                            start_iso="2026-12-14T16:30:00+05:30", end_iso="2026-12-14T18:30:00+05:30",
                            technician_id=DEMO_TECHNICIAN["id"], technician_name=DEMO_TECHNICIAN["name"],
                            status="CONFIRMED", scheduled_at_iso=now_iso(), updated_at_iso=now_iso()
                        ))

        db.commit()
        print(f"Successfully seeded {job_idx - 1} production demo jobs.")
    except Exception as e:
        db.rollback()
        print(f"Seed failed: {e}")
    finally:
        db.close()

if __name__ == "__main__":
    seed_demo_data()
