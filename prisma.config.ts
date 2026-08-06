import 'dotenv/config'
import { defineConfig, env } from 'prisma/config'

type Env = {
  // Neon direct (unpooled) connection. Migrations must not run through a
  // connection pooler — advisory locks and DDL need a stable session.
  DIRECT_URL: string
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env<Env>('DIRECT_URL'),
  },
})
