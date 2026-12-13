import csv
import io
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import PlainTextResponse
from pydantic import EmailStr, TypeAdapter, ValidationError

from .auth import need
from .db import Actor, audit, tenant, usage

router = APIRouter(tags=["CSV imports"])
Kind = Literal["customers", "orders", "invoices", "expenses", "leads"]
COLUMNS = {
    "customers": ("external_id", "name", "email", "segment", "contact_opt_in"),
    "orders": ("external_id", "customer_external_id", "amount", "ordered_on"),
    "invoices": ("external_id", "customer_external_id", "amount", "issued_on", "due_on", "paid_on"),
    "expenses": ("external_id", "vendor", "category", "amount", "spent_on"),
    "leads": ("external_id", "name", "email", "company", "source", "stage", "amount", "last_contact_at"),
}
REQUIRED = {
    "customers": {"external_id", "name"},
    "orders": {"external_id", "customer_external_id", "amount", "ordered_on"},
    "invoices": {"external_id", "amount", "issued_on", "due_on"},
    "expenses": {"external_id", "vendor", "category", "amount", "spent_on"},
    "leads": {"external_id", "name"},
}
STATEMENTS = {
    "customers": """
        INSERT INTO customers(org_id,external_id,name,email,segment,contact_opt_in)
        VALUES (%(org)s,%(external_id)s,%(name)s,%(email)s,%(segment)s,%(contact_opt_in)s)
        ON CONFLICT(org_id,external_id) DO UPDATE SET
        name=excluded.name,email=excluded.email,segment=excluded.segment,contact_opt_in=excluded.contact_opt_in
    """,
    "orders": """
        INSERT INTO orders(org_id,external_id,customer_id,amount_cents,ordered_on)
        VALUES (%(org)s,%(external_id)s,%(customer_id)s,%(amount)s,%(ordered_on)s)
        ON CONFLICT(org_id,external_id) DO UPDATE SET
        customer_id=excluded.customer_id,amount_cents=excluded.amount_cents,ordered_on=excluded.ordered_on
    """,
    "invoices": """
        INSERT INTO invoices(org_id,external_id,customer_id,amount_cents,issued_on,due_on,paid_on)
        VALUES (%(org)s,%(external_id)s,%(customer_id)s,%(amount)s,%(issued_on)s,%(due_on)s,%(paid_on)s)
        ON CONFLICT(org_id,external_id) DO UPDATE SET
        customer_id=excluded.customer_id,amount_cents=excluded.amount_cents,issued_on=excluded.issued_on,
        due_on=excluded.due_on,paid_on=excluded.paid_on
    """,
    "expenses": """
        INSERT INTO expenses(org_id,external_id,vendor,category,amount_cents,spent_on)
        VALUES (%(org)s,%(external_id)s,%(vendor)s,%(category)s,%(amount)s,%(spent_on)s)
        ON CONFLICT(org_id,external_id) DO UPDATE SET
        vendor=excluded.vendor,category=excluded.category,amount_cents=excluded.amount_cents,spent_on=excluded.spent_on
    """,
    "leads": """
        INSERT INTO leads(org_id,external_id,name,email,company,source,stage,value_cents,last_contact_at)
        VALUES (%(org)s,%(external_id)s,%(name)s,%(email)s,%(company)s,%(source)s,%(stage)s,%(amount)s,%(last_contact_at)s)
        ON CONFLICT(org_id,external_id) DO UPDATE SET name=excluded.name,email=excluded.email,
        company=excluded.company,source=excluded.source,stage=excluded.stage,value_cents=excluded.value_cents,
        last_contact_at=excluded.last_contact_at,updated_at=now()
    """,
}
EMAIL = TypeAdapter(EmailStr)
STAGES = ["New", "Qualified", "Proposal", "Won", "Lost"]


def to_cents(value):
    try:
        number = Decimal(str(value))
        if not number.is_finite() or number < 0 or number > 1_000_000_000 or number.as_tuple().exponent < -2:
            raise ValueError
        return int(number*100)
    except (InvalidOperation, ValueError, TypeError):
        raise ValueError("Amount must be between 0 and 1,000,000,000 with up to two decimal places") from None


def parse_rows(kind, raw):
    if len(raw) > 1_000_000:
        raise HTTPException(413, "CSV files are limited to 1 MB")
    try:
        content = raw.decode("utf-8-sig")
    except UnicodeError:
        raise HTTPException(422, "Upload a UTF-8 CSV file") from None
    if "\x00" in content:
        raise HTTPException(422, "CSV contains a null byte")
    csv_rows = csv.DictReader(io.StringIO(content, newline=""), strict=True)
    try:
        fields = csv_rows.fieldnames or []
        if len(set(fields)) != len(fields) or not REQUIRED[kind] <= set(fields) <= set(COLUMNS[kind]):
            raise HTTPException(422, f"Check the header against the {kind} CSV template")
        rows = []
        seen = set()
        for record in csv_rows:
            row_number = csv_rows.line_num
            if len(rows) >= 2500:
                raise HTTPException(422, "A CSV can contain at most 2,500 records")
            if any(not isinstance(value, str) for value in record.values()):
                raise HTTPException(422, f"Row {row_number}: wrong number of fields")
            row = {column: record.get(column, "").strip() for column in COLUMNS[kind]}
            if any(not row[column] for column in REQUIRED[kind]) or any(len(value)>254 for value in row.values()):
                raise HTTPException(422, f"Row {row_number}: a required field is empty or a value exceeds 254 characters")
            if row["external_id"] in seen:
                raise HTTPException(422, f"Row {row_number}: duplicate external_id in this file")
            seen.add(row["external_id"])
            try:
                validate_fields(kind, row)
            except (ValueError, ValidationError) as error:
                message = "Invalid email address" if isinstance(error, ValidationError) else str(error)
                raise HTTPException(422, f"Row {row_number}: {message}") from None
            rows.append((row_number, row))
    except csv.Error:
        raise HTTPException(422, f"Malformed CSV near row {csv_rows.line_num or 1}") from None
    if not rows:
        raise HTTPException(422, "The CSV has no records")
    return rows


def validate_fields(kind, row):
    if "amount" in row:
        row["amount"] = to_cents(row["amount"] or 0)
    if "email" in row:
        row["email"] = str(EMAIL.validate_python(row["email"])) if row["email"] else None
    today = datetime.now(UTC).date()
    for column in ("ordered_on", "issued_on", "due_on", "paid_on", "spent_on", "last_contact_at"):
        if column in row:
            if not row[column]:
                row[column] = None
                continue
            value = row[column]
            try:
                parsed = date.fromisoformat(value)
                if parsed.isoformat() != value:
                    raise ValueError
            except ValueError:
                raise ValueError(f"{column} must use YYYY-MM-DD") from None
            if column != "due_on" and parsed > today:
                raise ValueError(f"{column} must be today or earlier")
            row[column] = parsed
    if kind == "invoices" and (row["due_on"] < row["issued_on"] or
                              (row["paid_on"] and row["paid_on"] < row["issued_on"])):
        raise ValueError("Due and paid dates must be on or after the issue date")
    if kind == "customers":
        row["segment"] = row["segment"] or "Unassigned"
        choice = row["contact_opt_in"].lower()
        if choice not in {"", "true", "false"}:
            raise ValueError("contact_opt_in must be true or false")
        row["contact_opt_in"] = choice == "true"
    if kind == "leads":
        row["stage"] = row["stage"] or "New"
        if row["stage"] not in STAGES:
            raise ValueError("stage must be New, Qualified, Proposal, Won or Lost")


@router.get("/imports/{kind}/template")
def template(kind: Kind, user: Actor = Depends(need("read"))):
    return PlainTextResponse(
        ",".join(COLUMNS[kind])+"\n", media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{kind}-template.csv"'},
    )


@router.get("/imports")
def history(user: Actor = Depends(need("read"))):
    with tenant(user) as connection:
        return connection.execute("""
            SELECT id,kind,filename,row_count,created_at FROM imports WHERE org_id=%s
            ORDER BY created_at DESC LIMIT 100
        """, (user.org_id,)).fetchall()


@router.post("/imports/{kind}", status_code=201)
def upload(kind: Kind, file: UploadFile = File(...), user: Actor = Depends(need("write"))):
    raw = file.file.read(1_000_001)
    rows = parse_rows(kind, raw)
    with tenant(user) as connection:
        customer_ids = list({row["customer_external_id"] for _, row in rows if row.get("customer_external_id")})
        customer_map = {
            customer["external_id"]: customer["id"]
            for customer in connection.execute(
                "SELECT external_id,id FROM customers WHERE org_id=%s AND external_id=ANY(%s)",
                (user.org_id, customer_ids),
            )
        }
        # Lock records in a stable order even when two uploads list rows differently.
        records = []
        for line, row in sorted(rows, key=lambda record: record[1]["external_id"]):
            reference = row.get("customer_external_id")
            if reference and reference not in customer_map:
                raise HTTPException(422, f"Row {line}: customer_external_id was not found; import customers first")
            records.append({**row, "org": user.org_id, "customer_id": customer_map.get(reference)})
        with connection.cursor() as cursor:
            cursor.executemany(STATEMENTS[kind], records)
        logged = connection.execute("""
            INSERT INTO imports(org_id,kind,filename,row_count) VALUES (%s,%s,%s,%s) RETURNING id
        """, (user.org_id, kind, (file.filename or "import.csv").replace("\x00", "")[:254], len(rows))).fetchone()
        audit(connection, user.org_id, user.user_id, "data.imported", logged["id"], {"kind": kind, "rows": len(rows)})
        usage(connection, user.org_id, "csv_rows", len(rows))
    return {"id": logged["id"], "kind": kind, "rows": len(rows)}
