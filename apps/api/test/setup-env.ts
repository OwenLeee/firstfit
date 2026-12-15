import { inject } from 'vitest';

// PrismaService reads DATABASE_URL; point it at the test database.
process.env.DATABASE_URL = inject('databaseUrlTest');
