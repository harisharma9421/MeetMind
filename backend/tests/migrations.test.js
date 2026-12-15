import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runMigrations } from '../scripts/migrate.js';

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

test('migration files follow sequential numbered naming', () => {
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  assert.ok(files.length >= 4);
  files.forEach((file, index) => {
    const prefix = String(index + 1).padStart(3, '0');
    assert.ok(file.startsWith(prefix), `Expected ${file} to start with ${prefix}`);
    const content = fs.readFileSync(path.join(migrationsDir, file), 'utf8').trim();
    assert.ok(content.length > 50, `Expected ${file} to contain SQL statements`);
  });
});

test('runMigrations applies unapplied migrations inside transactions and skips already applied', async () => {
  const executed = [];
  const applied = new Set(['001_baseline_schema.sql']);
  const mockPool = {
    async query(sql) {
      if (sql.includes('SELECT version FROM schema_migrations')) {
        return { rows: [...applied].map((version) => ({ version })) };
      }
      return { rows: [] };
    },
    async connect() {
      return {
        async query(sql, params) {
          executed.push({ sql, params });
          if (sql.startsWith('INSERT INTO schema_migrations')) {
            applied.add(params[0]);
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };

  const first = await runMigrations(mockPool);
  assert.equal(first.applied.includes('001_baseline_schema.sql'), false);
  assert.ok(first.applied.includes('002_workspaces_rbac_collaboration.sql'));
  assert.ok(executed.some((entry) => entry.sql === 'BEGIN'));
  assert.ok(executed.some((entry) => entry.sql === 'COMMIT'));

  const second = await runMigrations(mockPool);
  assert.equal(second.applied.length, 0);
});
