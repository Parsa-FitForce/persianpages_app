import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const [
    totalListings,
    verificationStatuses,
    listingSources,
    legacySources,
    importBatches,
    routeDispositions,
  ] = await Promise.all([
    prisma.listing.count(),
    prisma.listing.groupBy({
      by: ['verificationStatus'],
      _count: { _all: true },
      orderBy: { verificationStatus: 'asc' },
    }),
    prisma.listing.groupBy({
      by: ['source'],
      _count: { _all: true },
      orderBy: { source: 'asc' },
    }),
    prisma.listing.groupBy({
      by: ['legacySource'],
      where: { legacySource: { not: null } },
      _count: { _all: true },
      orderBy: { legacySource: 'asc' },
    }),
    prisma.listing.groupBy({
      by: ['importBatchId'],
      where: { importBatchId: { not: null } },
      _count: { _all: true },
      orderBy: { importBatchId: 'asc' },
    }),
    prisma.legacyRoute.groupBy({
      by: ['disposition'],
      _count: { _all: true },
      orderBy: { disposition: 'asc' },
    }),
  ]);

  console.log(JSON.stringify({
    generatedAt: new Date().toISOString(),
    totalListings,
    verificationStatuses,
    listingSources,
    legacySources,
    importBatches,
    routeDispositions,
  }, null, 2));
}

main()
  .catch((error) => {
    console.error('Legacy aggregate report failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
