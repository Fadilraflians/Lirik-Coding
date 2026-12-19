const {attachDatabasePool} = require('@vercel/functions');
const {getIntegrationToken} = require('@vercel/integrations');
const {Pool} = require('pg');
const {parseIntoClientConfig} = require('pg-connection-string');

let pool;
const getPool = () => {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Database Neon belum tersambung. Hubungkan database Neon ke proyek Vercel.');
  if (!pool) {
    const config = parseIntoClientConfig(connectionString);
    pool = new Pool({
      ...config,
      // DATABASE_URL dari Neon biasanya sudah berisi password; jika tidak, pakai token sementara.
      password: config.password || (() => getIntegrationToken('neon')),
      idleTimeoutMillis: 5_000,
      max: 5,
    });
    attachDatabasePool(pool);
  }
  return pool;
};

const query = (...args) => getPool().query(...args);

let schemaReady;
const ready = async () => {
  if (!schemaReady) {
    schemaReady = getPool()
      .query(`
        CREATE TABLE IF NOT EXISTS studio_users (
          id UUID PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          salt TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          created_at BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS studio_sessions (
          token_hash TEXT PRIMARY KEY,
          user_id UUID NOT NULL REFERENCES studio_users(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL
        );
        CREATE INDEX IF NOT EXISTS studio_sessions_user_id_idx ON studio_sessions(user_id);
        CREATE TABLE IF NOT EXISTS studio_projects (
          user_id UUID NOT NULL REFERENCES studio_users(id) ON DELETE CASCADE,
          id TEXT NOT NULL,
          data JSONB NOT NULL,
          updated_at BIGINT NOT NULL,
          deleted BOOLEAN NOT NULL DEFAULT FALSE,
          PRIMARY KEY (user_id, id)
        );
        CREATE TABLE IF NOT EXISTS studio_files (
          user_id UUID NOT NULL REFERENCES studio_users(id) ON DELETE CASCADE,
          project_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          pathname TEXT NOT NULL,
          name TEXT NOT NULL,
          size BIGINT NOT NULL,
          created_at BIGINT NOT NULL,
          PRIMARY KEY (user_id, project_id, kind)
        );
      `)
      .catch((error) => {
        schemaReady = null;
        throw error;
      });
  }
  await schemaReady;
};

module.exports = {query, ready};
