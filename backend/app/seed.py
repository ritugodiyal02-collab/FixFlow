
from sqlalchemy import select

from app.database import Base, SessionLocal, engine
from app.models import Job, InventoryPart


def seed_database():
    Base.metadata.create_all(bind=engine)

    with SessionLocal() as db:
        existing_job = db.get(Job, "JOB-RF-1088")

        if not existing_job:
            db.add(
                Job(
                    id="JOB-RF-1088",
                    title=(
                        "Double-door refrigerator not cooling — "
                        "suspected compressor fault"
                    ),
                    reported_issue=(
                        "Lower compartment warm, freezer cooling drops "
                        "overnight, and rear compressor draws high start current."
                    ),
                    status="ASSIGNED",
                    priority="HIGH",
                    appliance={
                        "category": "REFRIGERATOR",
                        "brand": "LG",
                        "modelNumber": "GL-T322RPZY",
                        "capacityLabel": "322L Frost-Free Double Door",
                        "warrantyStatus": "IN_WARRANTY",
                    },
                    customer={
                        "id": "CUST-119",
                        "name": "Vikramjit Singh",
                        "phone": "+91 90000 00119 (Synthetic)",
                        "locality": "Koramangala 4th Block",
                        "city": "Bengaluru",
                        "addressLine": (
                            "House 44, 80 Feet Road, Koramangala 4th Block"
                        ),
                        "preferredWindow": "Today, 02:00 PM – 04:00 PM",
                    },
                    assigned_technician={
                        "id": "tech-01",
                        "name": "Rohan Verma",
                        "zone": "Bengaluru East",
                        "languages": ["Hindi", "English", "Regional"],
                    },
                    scheduled_slot="Today, 02:00 PM – 04:00 PM",
                    sla_deadline_iso="2026-12-06T18:00:00+05:30",
                    updated_at_iso="2026-12-05T08:45:00+05:30",
                )
            )

        existing_ac_job = db.get(Job, "JOB-AC-2041")

        if not existing_ac_job:
            db.add(
                Job(
                    id="JOB-AC-2041",
                    title=(
                        "Split AC not cooling — suspected compressor failure"
                    ),
                    reported_issue=(
                        "Indoor unit blows ambient air; outdoor compressor "
                        "trips breaker after 2 minutes."
                    ),
                    status="ASSIGNED",
                    priority="URGENT",
                    appliance={
                        "category": "AC",
                        "brand": "Voltas",
                        "modelNumber": "183V Vectra Elite 1.5T",
                        "capacityLabel": "1.5 Ton Inverter Split AC",
                        "warrantyStatus": "OUT_OF_WARRANTY",
                    },
                    customer={
                        "id": "CUST-104",
                        "name": "Ananya Deshmukh",
                        "phone": "+91 90000 00104 (Synthetic)",
                        "locality": "Indiranagar",
                        "city": "Bengaluru",
                        "addressLine": (
                            "Flat 302, Palm Grove Residency, 12th Main, "
                            "Indiranagar"
                        ),
                        "preferredWindow": "Today, 09:30 AM – 11:30 AM",
                    },
                    assigned_technician={
                        "id": "tech-01",
                        "name": "Rohan Verma",
                        "zone": "Bengaluru East",
                        "languages": ["Hindi", "English", "Regional"],
                    },
                    scheduled_slot="Today, 09:30 AM – 11:30 AM",
                    sla_deadline_iso="2026-12-06T12:00:00+05:30",
                    updated_at_iso="2026-12-05T11:18:00+05:30",
                )
            )

        existing_ac_part = db.get(
            InventoryPart, "CMP-VLT-15T-R32"
        )

        if not existing_ac_part:
            db.add(
                InventoryPart(
                    id="CMP-VLT-15T-R32",
                    sku="CMP-VLT-15T-R32",
                    name=(
                        "AC Compressor — Voltas 1.5T R32 Inverter Rotary"
                    ),
                    category="AC",
                    compatible_brands=["Voltas"],
                    compatible_models=["183V Vectra Elite 1.5T"],
                    available_quantity=0,
                    min_stock_threshold=1,
                    unit_price_inr=7850,
                    warehouse_location="Bengaluru Central Depot",
                    supplier={
                        "id": "SUP-DHV-01",
                        "name": "Deccan HVAC Spares (Synthetic)",
                        "contactPhone": "+91 80 4000 0112 (Synthetic)",
                        "leadTimeDays": 1,
                        "quotePrefix": "QT-DHV",
                    },
                )
            )

        existing_part = db.get(
            InventoryPart, "CMP-LG-RF322-INV"
        )

        if not existing_part:
            db.add(
                InventoryPart(
                    id="CMP-LG-RF322-INV",
                    sku="CMP-LG-RF322-INV",
                    name=(
                        "Refrigerator Compressor — "
                        "LG 322L Smart Inverter (R600a)"
                    ),
                    category="REFRIGERATOR",
                    compatible_brands=["LG"],
                    compatible_models=["GL-T322RPZY"],
                    available_quantity=0,
                    min_stock_threshold=2,
                    unit_price_inr=6950,
                    warehouse_location="Bengaluru Central Depot",
                    supplier={
                        "id": "SUP-KRC-03",
                        "name": "Kaveri Refrigeration Components (Synthetic)",
                        "contactPhone": "+91 80 4000 0175 (Synthetic)",
                        "leadTimeDays": 2,
                        "quotePrefix": "QT-KRC",
                    },
                )
            )

        db.commit()


if __name__ == "__main__":
    seed_database()
    print("FixFlow database initialized and seeded.")
