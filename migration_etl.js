const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient({});

function getAppointmentsDelegate() {
  return prisma.appointments || prisma.appointment || prisma.Appointments;
}

// Allowed appointment status codes in the target DB
const VALID_STATUSES = ['P', 'C', 'X', 'H', 'R'];

// "DD/MM/YYYY HH:MM" -> Date
function parseApptDate(rawDate) {
  if (!rawDate || typeof rawDate !== 'string' || !rawDate.includes(' ')) return null;
  const [datePart, timePart] = rawDate.split(' ');
  const [day, month, year] = (datePart || '').split('/');
  if (!day || !month || !year || !timePart) return null;
  const d = new Date(`${year}-${month}-${day}T${timePart}:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// "Room 3 Block B" -> { room_no: 3, block: "B" }
function splitRoom(rawRoom) {
  if (!rawRoom || typeof rawRoom !== 'string') return null;
  const parts = rawRoom.replace(/^Room\s+/i, '').split(/\s+Block\s+/i);
  if (parts.length !== 2) return null;
  const roomNo = parseInt(parts[0], 10);
  const block = (parts[1] || '').trim();
  if (!Number.isFinite(roomNo) || !block) return null;
  return { room_no: roomNo, block };
}

async function migrate() {
  console.log('Starting Node.js/Prisma ETL Migration...');

  const appointments = getAppointmentsDelegate();
  if (!appointments || typeof appointments.create !== 'function') {
    console.error('ERROR: Prisma Client has no delegate for the `appointments` model.');
    console.error('Fix your Prisma schema and re-run: npx prisma generate');
    await prisma.$disconnect();
    process.exitCode = 1;
    return;
  }

  let processed = 0;
  const skipped = [];
  let upserted = 0;
  let failed = 0;

  // CSV path: arg1 or default
  const inputCsv = process.argv[2] || 'legacy_appointments.csv';
  const csvPath = path.resolve(process.cwd(), inputCsv);

  if (!fs.existsSync(csvPath)) {
    console.error(`ERROR: CSV file not found: ${csvPath}`);
    console.error('Usage: node migration_etl.js .\\legacy_appointments.csv');
    await prisma.$disconnect();
    process.exitCode = 1;
    return;
  }

  // Process rows sequentially to avoid DB overload
  const done = new Promise((resolve, reject) => {
    const stream = fs
      .createReadStream(csvPath)
      .on('error', reject)
      .pipe(csv())
      .on('data', (row) => {
        stream.pause();
        (async () => {
          processed++;

          if (!VALID_STATUSES.includes(row.status)) {
            skipped.push(row.appt_id);
            return;
          }

          const apptDate = parseApptDate(row.appt_date);
          const roomData = splitRoom(row.room);
          if (!apptDate || !roomData) {
            failed++;
            console.error(`Failed row (Appt ID ${row.appt_id}): bad appt_date or room`);
            return;
          }

          const apptId = parseInt(row.appt_id, 10);
          try {
            await appointments.upsert({
              where: { appt_id: apptId },
              create: {
                appt_id: apptId,
                patient_id: parseInt(row.patient_id, 10),
                doc_id: parseInt(row.doc_id, 10),
                appt_datetime: apptDate,
                status: row.status,
                fee: parseFloat(row.fee),
                discount: parseFloat(row.discount),
                room_number: roomData.room_no,
                building_block: roomData.block,
              },
              update: {
                patient_id: parseInt(row.patient_id, 10),
                doc_id: parseInt(row.doc_id, 10),
                appt_datetime: apptDate,
                status: row.status,
                fee: parseFloat(row.fee),
                discount: parseFloat(row.discount),
                room_number: roomData.room_no,
                building_block: roomData.block,
              },
            });

            upserted++;
          } catch (error) {
            failed++;
            console.error(`Failed to upsert Appt ID ${row.appt_id}:`, error.message);
          }
        })()
          .catch((e) => {
            failed++;
            console.error(`Unexpected error for Appt ID ${row?.appt_id}:`, e?.message || e);
          })
          .finally(() => stream.resume());
      })
      .on('end', resolve)
      .on('error', reject);
  });

  try {
    await done;
    console.log(`\nDONE: Processed ${processed} rows.`);
    console.log(`SUCCESS: Upserted ${upserted} rows.`);
    console.log(`FAILED: ${failed} rows.`);
    console.log(
      `SKIPPED: ${skipped.length} rows (invalid status). Appt IDs: [${skipped.join(', ')}]`
    );
  } finally {
    await prisma.$disconnect();
  }
}

migrate();