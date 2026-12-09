#!/usr/bin/env node
'use strict';

/**
 * Rollback runner for a single migration (C2 reversible-migration convention).
 *
 * Usage:
 *   node server/scripts/migrate-down.js 055_ranked_profiles_indexes
 *   node server/scripts/migrate-down.js 055_ranked_profiles_indexes.down.sql
 *
 * Rules:
 *   - Only runs ONE down script from server/sql/down/. No guessing, no batch.
 *   - Same root connection settings as migrate.js
 *     (DB_ROOT_SOCKET for the local named-pipe instance, DB_ROOT_USER / DB_ROOT_PASSWORD otherwise).
 *   - Does NOT touch schema_migrations: the up migration stays registered.
 *     Re-running migrate.js afterwards restores the structure
 *     (up migrations are idempotent), so rollback -> re-deploy is a closed loop.
 *   - Messages are ASCII only: PowerShell on the deploy host re-encodes stdout,
 *     and non-ASCII text has been mangled into '?' before (see commit 7e3c8e8).
 */

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const env = require('../src/env');

const DOWN_DIR = path.join(__dirname, '..', 'sql', 'down');

function log(...args) {
  console.log('[migrate-down]', ...args);
}

function fail(message) {
  console.error('[migrate-down] FAILED:', message);
  process.exit(1);
}

function rootConnectionOptions() {
  const base = {
    user: (process.env.DB_ROOT_USER || 'root').trim(),
    password: process.env.DB_ROOT_PASSWORD || '',
    multipleStatements: true,
    charset: 'utf8mb4',
  };
  const socket = (process.env.DB_ROOT_SOCKET || '').trim();
  if (socket) return { ...base, socketPath: '\\\\.\\pipe\\' + socket };
  return { ...base, host: env.db.host, port: env.db.port };
}

function resolveTarget(argument) {
  const name = String(argument || '').trim();
  if (!name) return null;
  const fileName = name.endsWith('.sql') ? name : name + '.down.sql';
  const filePath = path.join(DOWN_DIR, fileName);
  if (!fs.existsSync(filePath)) return null;
  return { fileName, filePath };
}

function listAvailable() {
  if (!fs.existsSync(DOWN_DIR)) return '(none)';
  const files = fs.readdirSync(DOWN_DIR).filter((f) => f.endsWith('.sql'));
  return files.length ? files.join(', ') : '(none)';
}

async function main() {
  const target = resolveTarget(process.argv[2]);
  if (!target) {
    fail('usage: node server/scripts/migrate-down.js <migration-name>');
    fail('available down scripts: ' + listAvailable());
  }

  const raw = fs.readFileSync(target.filePath, 'utf8');
  const destructive = /^--\s*DESTRUCTIVE:/im.test(raw);
  if (destructive && !process.argv.includes('--confirm-destructive')) {
    fail(target.fileName + ' is marked DESTRUCTIVE and may delete data. Re-run with --confirm-destructive after reviewing the file.');
  }

  const conn = await mysql.createConnection(rootConnectionOptions());
  try {
    await conn.query('CREATE DATABASE IF NOT EXISTS `' + env.db.name + '` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    await conn.query('USE `' + env.db.name + '`');
    await conn.query(raw);
    log('applied ' + target.fileName + ' to ' + env.db.name);
    if (destructive) log('WARNING: this script was marked DESTRUCTIVE');
  } catch (err) {
    fail(err.message);
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('[migrate-down] FAILED:', err.message);
  process.exit(1);
});
