import csv
import json
import re
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path
from string import Formatter

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from .gmail import ADDRESS, IDS
from .models import Customer, Invoice
from .policy import event, minor, runtime

BASELINE_AMOUNT = 988_836_000


class Step(BaseModel):
    model_config = ConfigDict(extra="forbid")
    step: int
    name: str = Field(min_length=1, max_length=80)
    day: int
    subject: str = Field(min_length=1, max_length=250, pattern=r"^[^\r\n]+$")
    body: str = Field(min_length=1, max_length=4000)


@dataclass(frozen=True)
class SourceInvoice:
    name: str
    contact: str
    email: str
    id: str
    issued: date
    due: date
    amount: int


@dataclass(frozen=True)
class Sample:
    index: int
    invoice_ids: tuple[str, ...]
    body: str


def read_assignment(directory: Path) -> tuple[list[SourceInvoice], list[dict]]:
    source = []
    with (directory / "invoices.csv").open(newline="", encoding="utf-8-sig") as file:
        for number, row in enumerate(csv.DictReader(file), 2):
            try:
                amount = Decimal(row["amount_inr"])
                issued, due = (date.fromisoformat(row[key]) for key in ("invoice_date", "due_date"))
                fields = [
                    row[name].strip() for name in ("customer", "contact_name", "contact_email", "invoice_no")
                ]
                contact_email = fields[2].lower()
                if (
                    not amount.is_finite()
                    or not Decimal("0") < amount <= Decimal("1000000000")
                    or amount != amount.quantize(Decimal("0.01"))
                    or issued > due
                    or not all(fields)
                    or not ADDRESS.fullmatch(contact_email)
                    or not IDS.fullmatch(fields[3])
                ):
                    raise ValueError()
                source.append(
                    SourceInvoice(
                        fields[0], fields[1], contact_email, fields[3].upper(), issued, due, minor(amount)
                    )
                )
            except (KeyError, TypeError, InvalidOperation, ValueError) as error:
                raise ValueError(f"Invalid invoice CSV row {number}.") from error
    if (
        len(source) != 43
        or len({item.id for item in source}) != 43
        or len({item.name for item in source}) != 20
        or sum(item.amount for item in source) != BASELINE_AMOUNT
    ):
        raise ValueError("The import must contain the original 43 invoices, 20 customers and INR 9,888,360.")
    raw_steps = json.loads((directory / "playbook.json").read_text(encoding="utf-8"))["steps"]
    steps = [Step.model_validate(step) for step in raw_steps]
    if [(step.step, step.day) for step in steps] != [(1, 0), (2, 3), (3, 7)]:
        raise ValueError("The playbook must contain days 0, 3 and 7 in order.")
    allowed = {"invoice_no", "contact_name", "amount_inr", "due_date"}
    for step in steps:
        for template in (step.subject, step.body):
            for _, field, spec, conversion in Formatter().parse(template):
                if field is not None and (field not in allowed or spec or conversion):
                    raise ValueError("The playbook contains an unsupported template expression.")
    return source, [step.model_dump() for step in steps]


def import_rows(session, invoices: list[SourceInvoice], steps: list[dict]) -> int:
    state = runtime(session, lock=True)
    if state.playbook and state.playbook != steps:
        raise ValueError(
            "A different playbook is already configured. Existing collection cycles were preserved."
        )
    state.playbook = steps
    customers = {row.name: row for row in session.scalars(select(Customer))}
    existing = {row.id: row for row in session.scalars(select(Invoice))}
    inserted = 0
    for item in invoices:
        customer = customers.get(item.name)
        if not customer:
            customer = Customer(name=item.name, contact=item.contact, source_email=item.email)
            customers[item.name] = customer
            session.add(customer)
            session.flush()
        if (customer.contact, customer.source_email) != (item.contact, item.email):
            raise ValueError("A customer has conflicting source contact information.")
        if current := existing.get(item.id):
            if (current.customer_id, current.original, current.invoice_date, current.due_date) != (
                customer.id,
                item.amount,
                item.issued,
                item.due,
            ):
                raise ValueError(f"Source data conflicts with stored invoice {item.id}.")
            continue
        invoice = Invoice(
            id=item.id,
            customer_id=customer.id,
            invoice_date=item.issued,
            due_date=item.due,
            original=item.amount,
            balance=item.amount,
        )
        session.add(invoice)
        session.flush()
        event(session, "invoice_imported", "Imported the authoritative invoice record.", invoice=invoice)
        inserted += 1
    return inserted


def read_samples(directory: Path) -> list[Sample]:
    content = (directory / "sample_replies.md").read_text(encoding="utf-8")
    pieces = re.split(r"(?m)^\s*(\d+)\. \*\*([^\n]+)\*\*\s*\n", content)
    samples = []
    for number, metadata, block in zip(pieces[1::3], pieces[2::3], pieces[3::3], strict=True):
        lines = [line.strip()[1:].lstrip() for line in block.splitlines() if line.strip().startswith(">")]
        samples.append(Sample(int(number), tuple(IDS.findall(metadata)), "\n".join(lines).strip()))
    if [item.index for item in samples] != list(range(1, 42)) or not all(
        item.body and item.invoice_ids for item in samples
    ):
        raise ValueError("Expected the 41 original numbered sample replies.")
    return samples
