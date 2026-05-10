# Legacy Hospital DB Refactor + Prisma ETL

This workspace contains:

- A **MySQL refactoring script** (`refactor.sql`) that normalizes legacy patient/master data and refactors several tables for consistency, integrity, and auditability.
- A **Node.js + Prisma ETL script** (`migration_etl.js`) that loads appointment records from a legacy CSV file into the MySQL `appointments` table.

The goal is to take a legacy hospital schema (denormalized, inconsistent naming, missing constraints, derived columns stored physically) and evolve it into a more maintainable design.

---

## Project Structure

```
.
├─ migration_etl.js
├─ legacy_appointments.csv
├─ refactor.sql
├─ prisma/
│  └─ schema.prisma
├─ package.json
└─ README.md
```

---

## Prerequisites

- **Node.js** (you are currently using Node 22.x)
- **MySQL** (local or remote)
- **npm**

### Environment variables

Prisma reads the database connection string from `.env`:

- `DATABASE_URL`

Example (MySQL):

```
DATABASE_URL="mysql://USER:PASSWORD@localhost:3306/hospital_db"
```

> Note: This repo is pinned to **Prisma v6** because Prisma v7 no longer supports `datasource.db.url` inside `schema.prisma`.

---

## 1) Database Refactoring (`refactor.sql`)

`refactor.sql` is intended to be executed against the legacy hospital database.

### Summary of operations

#### A. 3NF Normalization (Patient Master)

Splits the legacy `pat_master` table into:

1. `patients` (core attributes)
2. `patient_phones` (1-to-many repeating group)
3. `patient_addresses` (1-to-many address records)

It migrates data from `pat_master` into the new tables and casts the legacy DOB string into a real `DATE`.

Key points:

- `patients.patient_id` is the primary key.
- Dependent tables reference `patients(patient_id)`.
- DOB conversion uses `STR_TO_DATE(dob, '%d/%m/%Y')`.

#### B. R1 — Derived Data (Billing)

Removes stored derived columns from `billing`:

- `tax_amt`
- `grand_total`
- `balance`

Replaces them with a **view**: `v_billing_summary` that dynamically computes:

- `tax_amt = ROUND(svc_cost * tax_pct / 100, 2)`
- `grand_total = ROUND(svc_cost + tax_amt, 2)`
- `balance = ROUND(grand_total - paid, 2)`

#### C. R2 — Overloaded Column / Lookup Table (Appointment Status)

Adds `appt_status_ref` to eliminate “magic character” statuses:

- `P` Pending
- `C` Completed
- `X` Cancelled
- `H` On Hold
- `R` Rescheduled

Enforces it with a foreign key:

- `appointments.status -> appt_status_ref.status_code`

#### D. R3 — Naming Standards (Doctors)

Renames columns in the `doctors` table to **lowercase snake_case** for consistency and ORM friendliness.

#### E. R4 — Missing Constraints (Billing)

- Adds a primary key to `billing` using `bill_no`.
- Deletes orphaned billing rows (`pid` not present in `patients`).
- Adds foreign key constraint:
  - `billing.pid -> patients.patient_id`

#### F. R5 — Audit Trail (Appointments)

Adds:

- `appointments.created_at` defaulting to current timestamp
- `appointments.updated_at` automatically updated on row update

#### G. Cleanup

Drops the original legacy table:

- `DROP TABLE pat_master;`

---

## 2) Prisma Schema (`prisma/schema.prisma`)

The Prisma schema mirrors the refactored MySQL database.

Important:

- `appointments.appt_id` must be a real primary key for Prisma Client writes.
- If `appointments` is ignored (`@@ignore`) or has no `@id`, the Prisma delegate will not exist (and ETL writes will fail).

---

## 3) Appointment ETL (`migration_etl.js`)

### What it does

- Reads a CSV file (default: `legacy_appointments.csv`).
- Validates appointment `status` against allowed codes.
- Transforms:
  - `appt_date` in format `DD/MM/YYYY HH:MM` into a JavaScript `Date`
  - `room` like `Room 3 Block B` into:
    - `room_number = 3`
    - `building_block = 'B'`
- Loads data into MySQL using Prisma.

### CSV format

The ETL expects these exact headers:

```
appt_id,patient_id,patient_nm,patient_ph,doc_id,doc_name,appt_date,status,fee,discount,net_fee,room
```

Only these columns are inserted (others are intentionally ignored by design):

- `appt_id`
- `patient_id`
- `doc_id`
- `appt_datetime` (from `appt_date`)
- `status`
- `fee`
- `discount`
- `room_number` (from `room`)
- `building_block` (from `room`)

### Duplicate handling

The ETL uses **upsert** keyed by `appt_id`, so rerunning the ETL will not fail with primary key conflicts.

---

## Common Issues & Fixes

### Prisma: `url is no longer supported in schema` (Prisma 7)

If you see an error like:

- `The datasource property url is no longer supported in schema files...`

it means you are using Prisma 7+. This workspace is intended to use Prisma 6.

### Prisma: `no delegate for appointments`

If the ETL prints:

- `Prisma Client has no delegate for the appointments model`

Check `prisma/schema.prisma`:

- `model appointments` must have `@id`
- it must NOT have `@@ignore`

Then run:

- `npx prisma generate`

### MySQL: `Unique constraint failed on PRIMARY`

This means the row’s `appt_id` already exists in the table. The ETL uses upsert to avoid this.

---

## Safety Notes

- `refactor.sql` **drops columns and drops tables**. Run it only against:
  - a disposable dev database, or
  - after taking a backup.

Recommended before running the script:

- Export schema/data backup from Workbench.

---

## Validation Checklist (What to screenshot / verify)

After running `refactor.sql`:

- `patients`, `patient_phones`, `patient_addresses` exist
- `pat_master` is dropped
- `v_billing_summary` exists and returns computed columns
- `appt_status_ref` contains 5 rows and `appointments.status` is constrained
- `billing` has primary key and FK to `patients`
- `appointments` has `created_at` and `updated_at`

After running the ETL:

- 3 rows skipped due to invalid statuses
- remaining rows inserted/updated successfully

---

## Files

- `refactor.sql` — database normalization + refactoring script
- `migration_etl.js` — CSV → Prisma upsert ETL for appointments
- `legacy_appointments.csv` — mock legacy dataset used for ETL testing
- `prisma/schema.prisma` — Prisma schema
- `package.json` — Node dependencies
