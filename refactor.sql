-- Normalize the patient data into a core patients table
CREATE TABLE patients (
    patient_id INT PRIMARY KEY,
    full_name VARCHAR(255),
    dob DATE,
    sex CHAR(1),
    total_visits INT
);

-- Extract phone numbers into a 1-to-many table to fix repeating groups
CREATE TABLE patient_phones (
    phone_id INT AUTO_INCREMENT PRIMARY KEY,
    patient_id INT,
    phone_number VARCHAR(255),
    FOREIGN KEY (patient_id) REFERENCES patients(patient_id)
);

-- Separate address details to keep the core patients table clean
CREATE TABLE patient_addresses (
    address_id INT AUTO_INCREMENT PRIMARY KEY,
    patient_id INT,
    addr1 VARCHAR(255),
    addr2 VARCHAR(255),
    city VARCHAR(255),
    FOREIGN KEY (patient_id) REFERENCES patients(patient_id)
);

-- Migrate the legacy data and cast the string DOB to a proper DATE type
INSERT INTO patients (patient_id, full_name, dob, sex, total_visits)
SELECT pid, p_name, STR_TO_DATE(dob, '%d/%m/%Y'), sex, total_visits FROM pat_master;

-- R1: Remove derived columns from billing to prevent financial inconsistencies
ALTER TABLE billing DROP COLUMN tax_amt;
ALTER TABLE billing DROP COLUMN grand_total;
ALTER TABLE billing DROP COLUMN balance;

-- Replace the dropped columns with a view that calculates totals dynamically on read
CREATE OR REPLACE VIEW v_billing_summary AS
SELECT 
    bill_no, pid, svc_cost, tax_pct,
    ROUND(svc_cost * tax_pct / 100, 2) AS tax_amt,
    ROUND(svc_cost + (svc_cost * tax_pct / 100), 2) AS grand_total,
    ROUND(svc_cost + (svc_cost * tax_pct / 100) - paid, 2) AS balance
FROM billing;

-- R2: Create a lookup table for appointment statuses to eliminate magic characters
CREATE TABLE appt_status_ref (
    status_code CHAR(1) PRIMARY KEY,
    description VARCHAR(50) NOT NULL
);

INSERT INTO appt_status_ref VALUES 
('P', 'Pending'), ('C', 'Completed'), ('X', 'Cancelled'), ('H', 'On Hold'), ('R', 'Rescheduled');

-- Enforce the new status codes with a foreign key
ALTER TABLE appointments 
ADD CONSTRAINT fk_appt_status FOREIGN KEY (status) REFERENCES appt_status_ref(status_code);

-- R3: Standardize doctor column names to snake_case for ORM compatibility
ALTER TABLE doctors RENAME COLUMN DoctorID TO doctor_id;
ALTER TABLE doctors RENAME COLUMN FullName TO full_name;
ALTER TABLE doctors RENAME COLUMN Speciality TO speciality;
ALTER TABLE doctors RENAME COLUMN ContactNo TO contact_no;
ALTER TABLE doctors RENAME COLUMN JoinDt TO join_date;
ALTER TABLE doctors RENAME COLUMN Salary TO salary_monthly;
ALTER TABLE doctors RENAME COLUMN isActive TO is_active;

-- R4: Add missing primary and foreign keys to the billing table
ALTER TABLE billing ADD PRIMARY KEY (bill_no(50)); 
-- Clean up orphaned billing records before applying the foreign key
DELETE FROM billing WHERE pid NOT IN (SELECT patient_id FROM patients);
ALTER TABLE billing ADD CONSTRAINT fk_billing_patient FOREIGN KEY (pid) REFERENCES patients(patient_id);

-- R5: Add audit timestamps to track when appointments are created or modified
ALTER TABLE appointments ADD COLUMN created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE appointments ADD COLUMN updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP;

-- Clean up the old, unnormalized legacy table
DROP TABLE pat_master;