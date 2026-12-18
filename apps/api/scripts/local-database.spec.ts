import { requireLocalDatabase } from './local-database.js';

describe('requireLocalDatabase', () => {
  const refusal = {
    action: 'seed',
    target: 'seed this database',
    why: 'Seeding deletes all case data.',
  };

  it.each([
    'postgresql://u:p@localhost:5432/firstfit',
    'postgresql://u:p@127.0.0.1:5432/firstfit',
  ])('accepts a local database (%s)', (url) => {
    expect(() =>
      requireLocalDatabase(refusal, { DATABASE_URL: url }),
    ).not.toThrow();
  });

  it('refuses a database on another host', () => {
    expect(() =>
      requireLocalDatabase(refusal, {
        DATABASE_URL: 'postgresql://u:p@db.example.com:5432/firstfit',
      }),
    ).toThrow(
      'Refusing to seed: DATABASE_URL host is db.example.com, not localhost or 127.0.0.1. ' +
        'Seeding deletes all case data. Set FORCE_SEED=1 to seed this database anyway.',
    );
  });

  it('refuses a missing or unreadable DATABASE_URL', () => {
    expect(() => requireLocalDatabase(refusal, {})).toThrow(
      'host is missing or unreadable',
    );
    expect(() =>
      requireLocalDatabase(refusal, { DATABASE_URL: 'not a url' }),
    ).toThrow('host is missing or unreadable');
  });

  it('lets FORCE_SEED=1 through to any host', () => {
    expect(() =>
      requireLocalDatabase(refusal, {
        DATABASE_URL: 'postgresql://u:p@db.example.com:5432/firstfit',
        FORCE_SEED: '1',
      }),
    ).not.toThrow();
  });
});
