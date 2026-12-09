import asyncio
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4

import fitz  # PyMuPDF
from fastapi import APIRouter, BackgroundTasks, Depends, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.deps import get_owned_workspace
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import get_current_user
from app.models.entities import Dataset, Document, User, Workspace
from app.schemas.api import WorkspaceCreate, WorkspaceResponse
from app.services.rag.ingestion import ingest_document_by_id
from app.services.sql_agent.dataset_loader import ingest_csv_dataset

router = APIRouter(prefix="/workspaces", tags=["workspaces"])
settings = get_settings()

# ---------------------------------------------------------------------------
# Pack 1: Retail E-Commerce (Comma CSV + Markdown Report)
# ---------------------------------------------------------------------------
DEMO_SALES_CSV = """order_id,order_date,month,region,category,product,units_sold,unit_price_usd,revenue_usd,discount_pct
ORD-1001,2026-09-04,2026-09,Jakarta,Electronics,Wireless ANC Headphones,42,120,5040,5
ORD-1002,2026-09-12,2026-09,Surabaya,Electronics,Smart Home Hub,35,95,3325,0
ORD-1003,2026-09-18,2026-09,Bandung,Home Office,Ergonomic Chair,18,260,4680,10
ORD-1004,2026-10-03,2026-10,Jakarta,Electronics,Wireless ANC Headphones,48,120,5760,5
ORD-1005,2026-10-14,2026-10,Surabaya,Electronics,Smart Home Hub,39,95,3705,0
ORD-1006,2026-10-21,2026-10,Bandung,Home Office,Standing Desk,22,310,6820,5
ORD-1007,2026-11-05,2026-11,Jakarta,Electronics,Wireless ANC Headphones,14,120,1680,15
ORD-1008,2026-11-11,2026-11,Surabaya,Electronics,Smart Home Hub,11,95,1045,10
ORD-1009,2026-11-19,2026-11,Bandung,Home Office,Ergonomic Chair,29,260,7540,5
ORD-1010,2026-11-24,2026-11,Jakarta,Home Office,Standing Desk,26,310,8060,0
ORD-1011,2026-12-02,2026-12,Jakarta,Electronics,Wireless ANC Headphones,52,120,6240,5
ORD-1012,2026-12-06,2026-12,Surabaya,Home Office,Ergonomic Chair,31,260,8060,5
"""

DEMO_OPS_REPORT_MD = """# Q4 2026 Operations & Supply Chain Review

## Executive Summary
Overall revenue remained resilient in Q4 2026 driven by strong demand in the Home Office segment (Ergonomic Chairs and Standing Desks). However, the Electronics category experienced a sharp revenue drop in November 2026.

## Root Cause: November Electronics Supply Disruption
Between November 1 and November 22, 2026, our primary chipset supplier in Shenzhen paused shipments due to a customs clearance backlog. As a result, warehouse stock for Wireless ANC Headphones and Smart Home Hubs dropped below 20% safety levels in Jakarta and Surabaya. Promotional discounts of 10-15% were briefly applied to clear remaining display units, further compressing Electronics revenue in November.

## Corrective Action Plan (December 2026 - Q1 2027)
1. Onboarded a secondary supplier in Penang to eliminate single-source dependency for Electronics SKUs.
2. Increased safety stock buffer for Jakarta and Surabaya fulfillment centers from 14 days to 30 days.
3. Full inventory replenishment completed on November 29, restoring Electronics sales volume in December.
"""

# ---------------------------------------------------------------------------
# Pack 2: B2B SaaS Metrics (Semicolon-delimited CSV + Multi-Page PDF Policy)
# ---------------------------------------------------------------------------
DEMO_SAAS_MRR_CSV = """customer_id;company_name;plan_tier;billing_cycle;mrr_usd;active_seats;is_churned;signup_quarter;region
CUST-201;Nusantara Logistics;Enterprise;annual;4800;120;false;2025-Q4;APAC
CUST-202;FinPulse Asia;Enterprise;annual;6200;165;false;2026-Q1;APAC
CUST-203;Karya Studio;Pro;monthly;890;24;false;2026-Q1;APAC
CUST-204;Nordic Freight AB;Enterprise;annual;5400;140;false;2026-Q2;EMEA
CUST-205;BrightCart Retail;Pro;monthly;950;28;true;2026-Q2;NA
CUST-206;Merdeka Health;Pro;annual;1250;36;false;2026-Q2;APAC
CUST-207;PixelForge Labs;Starter;monthly;240;8;false;2026-Q3;NA
CUST-208;Atlas Cloud Ops;Enterprise;annual;7100;190;false;2026-Q3;EMEA
CUST-209;SwiftPay ID;Pro;monthly;1100;30;true;2026-Q3;APAC
CUST-210;Verve Commerce;Starter;monthly;290;9;false;2026-Q4;EMEA
"""

DEMO_SAAS_PDF_PAGES = [
    (
        "InsightDock Cloud - SaaS Pricing & Churn Handbook (2026)\n\n"
        "1. Subscription Tiers\n"
        "- Starter Plan: $240-$300/month for up to 10 seats, email support only.\n"
        "- Pro Plan: $890-$1,250/month for up to 40 seats, priority chat support, API access.\n"
        "- Enterprise Plan: Starting at $4,500/month with unlimited workspaces, SSO/SAML, "
        "dedicated solutions engineer, and custom VPC deployment.\n"
        "- Annual billing contracts receive a 15% discount compared to monthly billing.\n\n"
        "2. Q3-Q4 Churn Analysis\n"
        "Churned Pro monthly accounts (BrightCart Retail and SwiftPay ID) cited lack of native "
        "SSO on the Pro tier and unpredictable monthly overage fees. Starting Q1 2027, SSO will "
        "be offered as a $250/month Pro add-on and annual migration incentives give 2 months free."
    ),
    (
        "Page 2 - Enterprise SLA & Refund Credit Policy\n\n"
        "3. Service Level Agreement (SLA)\n"
        "- Enterprise Uptime Guarantee: 99.95% monthly uptime.\n"
        "- Critical Severity-1 Response Target: under 15 minutes (24/7 on-call).\n"
        "- Pro Plan Uptime Target: 99.5% with 4-hour business-day response.\n\n"
        "4. Service Credit & Refund Schedule\n"
        "- Monthly uptime 99.0% to 99.94%: 10% monthly fee service credit.\n"
        "- Monthly uptime 95.0% to 98.99%: 25% monthly fee service credit.\n"
        "- Monthly uptime below 95.0%: 50% credit plus penalty-free early termination option.\n"
        "Credit requests must be submitted within 14 calendar days after the incident closes."
    ),
]

# ---------------------------------------------------------------------------
# Pack 3: HR & Engineering Performance (Comma CSV + Plain Text Memo .txt)
# ---------------------------------------------------------------------------
DEMO_HR_PERF_CSV = """emp_id,full_name,department,location,work_mode,base_salary_usd,performance_score,tenure_years,bonus_eligible
EMP-01,Raka Pratama,Engineering,Jakarta,Hybrid,6800,4.8,3.2,true
EMP-02,Nadia Kusuma,AI Research,Bandung,Remote,7400,4.9,2.5,true
EMP-03,Budi Santoso,Engineering,Jakarta,Hybrid,6200,4.3,1.8,true
EMP-04,Clara Wijaya,Product,Surabaya,Remote,5900,4.5,2.1,true
EMP-05,Dimas Saputra,Data Analytics,Jakarta,Onsite,5400,4.1,1.4,false
EMP-06,Siti Rahma,AI Research,Bandung,Remote,7100,4.7,0.8,false
EMP-07,Andi Firmansyah,Design,Yogyakarta,Remote,5200,4.6,2.9,true
EMP-08,Kevin Halim,Sales,Jakarta,Hybrid,4900,3.9,1.2,false
EMP-09,Dewi Lestari,Data Analytics,Surabaya,Hybrid,5800,4.4,2.4,true
EMP-10,Fajar Nugroho,Engineering,Bandung,Remote,6500,4.2,1.5,true
"""

DEMO_HR_POLICY_TXT = """INTERNAL HR & COMPENSATION POLICY MEMO (FY 2026)
================================================

1. Annual Performance Bonus Eligibility
To qualify for the FY 2026 performance bonus (15% of annual base salary for scores 4.2-4.5,
and 22% for scores >= 4.6), an employee must satisfy BOTH criteria:
  a) Performance review score of at least 4.2 out of 5.0.
  b) Minimum company tenure of 1.0 year as of December 31, 2026.
Note: Employees with tenure under 1.0 year (even with high scores such as 4.7) receive a
prorated recognition grant of $500 instead of the standard bonus pool.

2. Remote Work & Hybrid Hub Allowance
- Full-Remote employees receive a monthly home-office & internet stipend of $150 USD plus a
  one-time $800 ergonomic desk budget upon passing probation.
- Hybrid employees (Jakarta & Surabaya hubs) are expected onsite 2 days per week (Tuesday
  and Thursday) and receive a $75 USD monthly commuter stipend.
- Onsite employees receive full commuter reimbursement and catered lunch.

3. Promotion Review Windows
Promotion packets are evaluated twice a year in March and September.
"""

# ---------------------------------------------------------------------------
# Pack 4: Growth & Marketing Analytics (Tab-separated TSV-in-CSV + Markdown)
# ---------------------------------------------------------------------------
DEMO_MARKETING_TSV = (
    "campaign_id\tchannel\tmonth\tspend_usd\timpressions\tclicks\tconversions\tattributed_revenue_usd\n"
    "CMP-01\tGoogle Search\t2026-10\t4200\t185000\t6840\t215\t21500\n"
    "CMP-02\tLinkedIn Ads\t2026-10\t3600\t92000\t1650\t48\t14400\n"
    "CMP-03\tTikTok Ads\t2026-10\t2400\t410000\t9800\t160\t11200\n"
    "CMP-04\tGoogle Search\t2026-11\t4500\t198000\t7320\t242\t25410\n"
    "CMP-05\tLinkedIn Ads\t2026-11\t4100\t88000\t1120\t27\t8640\n"
    "CMP-06\tTikTok Ads\t2026-11\t2900\t520000\t13100\t228\t17100\n"
    "CMP-07\tEmail Lifecycle\t2026-11\t600\t45000\t4200\t195\t19500\n"
    "CMP-08\tGoogle Search\t2026-12\t4800\t210000\t7950\t270\t29700\n"
)

DEMO_MARKETING_MD = """# Q4 2026 Growth & Paid Acquisition Retrospective

## Channel Highlights
- **Google Search** delivered the highest absolute revenue with strong ROAS above 5x across Q4.
- **Email Lifecycle** achieved the highest efficiency (over 32x ROAS on $600 spend) via automated onboarding and renewal drips.
- **TikTok Ads** scaled impressions 27% month-over-month in November after switching to creator-led product demos.

## LinkedIn Ads CPA Spike (November 2026)
LinkedIn Ads conversions dropped from 48 in October to 27 in November despite higher spend ($4,100) because enterprise Q4 budget freezes increased CPM by 34% and ad creative fatigued after 6 weeks without refresh.

## Q1 2027 Budget Reallocation
Shift 30% of LinkedIn Ads budget into Google Search high-intent keywords and interactive product webinar retargeting.
"""

DemoPack = Literal["all", "retail", "saas", "hr", "marketing"]


def _write_pdf_document(dest_path: Path, pages: list[str]) -> None:
    """Create a real multi-page PDF document with PyMuPDF for RAG testing."""
    pdf = fitz.open()
    for page_text in pages:
        page = pdf.new_page(width=595, height=842)  # A4
        rect = fitz.Rect(50, 50, 545, 792)
        page.insert_textbox(rect, page_text, fontsize=11, fontname="helv", lineheight=1.35)
    pdf.save(str(dest_path))
    pdf.close()


@router.get("", response_model=list[WorkspaceResponse])
async def list_workspaces(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(Workspace)
        .where(Workspace.user_id == current_user.id)
        .order_by(Workspace.created_at.desc())
    )
    return [WorkspaceResponse.model_validate(w) for w in result.scalars().all()]


@router.post("", response_model=WorkspaceResponse, status_code=status.HTTP_201_CREATED)
async def create_workspace(
    payload: WorkspaceCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    workspace = Workspace(
        user_id=current_user.id,
        name=payload.name,
        description=payload.description,
    )
    db.add(workspace)
    await db.commit()
    await db.refresh(workspace)
    return WorkspaceResponse.model_validate(workspace)


@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_workspace(
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    await db.delete(workspace)
    await db.commit()


@router.post("/{workspace_id}/seed-demo")
async def seed_demo_data(
    background_tasks: BackgroundTasks,
    pack: DemoPack = Query(default="all"),
    workspace: Workspace = Depends(get_owned_workspace),
    db: AsyncSession = Depends(get_db),
):
    """Populate a workspace with multi-format demo documents (.pdf, .md, .txt) and diverse CSV schemas (, ; tab)."""
    selected = {"retail", "saas", "hr", "marketing"} if pack == "all" else {pack}

    existing_docs_res = await db.execute(
        select(Document.filename).where(Document.workspace_id == workspace.id)
    )
    existing_doc_names = set(existing_docs_res.scalars().all())

    existing_ds_res = await db.execute(
        select(Dataset.name).where(Dataset.workspace_id == workspace.id)
    )
    existing_ds_names = set(existing_ds_res.scalars().all())

    ws_dir = settings.upload_path / str(workspace.id)
    ws_dir.mkdir(parents=True, exist_ok=True)

    created_datasets: list[str] = []
    created_documents: list[str] = []
    pending_doc_ids: list[UUID] = []

    async def _seed_csv(filename: str, raw_csv: str) -> None:
        stem = Path(filename).stem
        if stem in existing_ds_names:
            return
        ds = await ingest_csv_dataset(
            db=db,
            workspace_id=workspace.id,
            filename=filename,
            csv_bytes=raw_csv.encode("utf-8"),
        )
        existing_ds_names.add(stem)
        created_datasets.append(str(ds.id))

    async def _seed_text_doc(filename: str, content: str, content_type: str) -> None:
        if filename in existing_doc_names:
            return
        ext = Path(filename).suffix.lower()
        stored_path = ws_dir / f"{uuid4().hex}{ext}"
        stored_path.write_text(content, encoding="utf-8")
        doc = Document(
            workspace_id=workspace.id,
            filename=filename,
            content_type=content_type,
            storage_path=str(stored_path),
            status="queued",
        )
        db.add(doc)
        await db.commit()
        await db.refresh(doc)
        existing_doc_names.add(filename)
        created_documents.append(str(doc.id))
        pending_doc_ids.append(doc.id)

    async def _seed_pdf_doc(filename: str, pages: list[str]) -> None:
        if filename in existing_doc_names:
            return
        stored_path = ws_dir / f"{uuid4().hex}.pdf"
        _write_pdf_document(stored_path, pages)
        doc = Document(
            workspace_id=workspace.id,
            filename=filename,
            content_type="application/pdf",
            storage_path=str(stored_path),
            status="queued",
        )
        db.add(doc)
        await db.commit()
        await db.refresh(doc)
        existing_doc_names.add(filename)
        created_documents.append(str(doc.id))
        pending_doc_ids.append(doc.id)

    if "retail" in selected:
        await _seed_csv("q4_sales_transactions.csv", DEMO_SALES_CSV)
        await _seed_text_doc("q4_operations_report.md", DEMO_OPS_REPORT_MD, "text/markdown")

    if "saas" in selected:
        await _seed_csv("saas_mrr_subscriptions.csv", DEMO_SAAS_MRR_CSV)
        await _seed_pdf_doc("saas_pricing_and_sla_policy.pdf", DEMO_SAAS_PDF_PAGES)

    if "hr" in selected:
        await _seed_csv("employee_performance_2026.csv", DEMO_HR_PERF_CSV)
        await _seed_text_doc("hr_remote_work_and_bonus_policy.txt", DEMO_HR_POLICY_TXT, "text/plain")

    if "marketing" in selected:
        await _seed_csv("marketing_campaigns_q4.csv", DEMO_MARKETING_TSV)
        await _seed_text_doc("q4_campaign_retrospective.md", DEMO_MARKETING_MD, "text/markdown")

    if pending_doc_ids:
        if settings.is_serverless:
            await asyncio.gather(*(ingest_document_by_id(doc_id) for doc_id in pending_doc_ids))
        else:
            for doc_id in pending_doc_ids:
                background_tasks.add_task(ingest_document_by_id, doc_id)

    return {
        "status": "seeded",
        "pack": pack,
        "dataset_ids": created_datasets,
        "document_ids": created_documents,
    }
