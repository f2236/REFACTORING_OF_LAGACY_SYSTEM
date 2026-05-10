const { PrismaClient } = require('@prisma/client');

async function main() {
  const prisma = new PrismaClient();
  try {
    console.log('has prisma.appointments:', !!prisma.appointments);
    const delegates = Object.keys(prisma).filter(
      (k) => !k.startsWith('$') && !k.startsWith('_')
    );
    console.log('delegates:', delegates);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
