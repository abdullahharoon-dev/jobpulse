import { PrismaPg } from '@prisma/adapter-pg'

import { PrismaClient } from '@/generated/prisma/client'

// Prisma 7 requires a driver adapter. The pooled Neon URL is correct here —
// only migrations need DIRECT_URL (see prisma.config.ts).
const createClient = () =>
  new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  })

// Next.js dev-mode hot reload re-evaluates modules, which would otherwise open a
// new pool on every save until Postgres refuses connections.
const globalForPrisma = globalThis as unknown as {
  prisma?: ReturnType<typeof createClient>
}

export const db = globalForPrisma.prisma ?? createClient()

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
