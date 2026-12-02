import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { DrizzleRefreshTokenStore } from '../src/modules/auth/drizzle-refresh-token.store.js';
import { startPg } from './pg.js';

describe('DrizzleRefreshTokenStore satisfies the @nestjs/authentication store contract', () => {
  let pg: Awaited<ReturnType<typeof startPg>>;
  let db: ReturnType<typeof drizzle>;

  beforeAll(async () => {
    pg = await startPg(5601);
    db = drizzle(pg.url);
  });
  afterAll(async () => {
    await db.$client.end(); // close the pool first, or the server stopping looks like a crash
    await pg.stop();
  });

  const cases = authenticationStoreContract(
    async () => {
      await pg.db.exec('truncate refresh_tokens, revoked_token_families');
      const storage = { registerSource() {} } as never;
      return { refreshTokens: new DrizzleRefreshTokenStore(db, storage) };
    },
    { contracts: ['refreshTokens'], concurrent: true },
  );

  for (const c of cases) it(c.name, () => c.run());
});
