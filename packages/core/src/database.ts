import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fail, type Manifest, validateDirectory } from './files'

function connect(path: string) {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2500; PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE;')
  return db
}

export function openCatalog(path: string, manifest: Manifest, fresh: boolean) {
  const db = connect(path)
  try {
    if (fresh) {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE vault(vaultId TEXT PRIMARY KEY, rootId TEXT NOT NULL, seq INTEGER NOT NULL);
        CREATE TABLE entries(
          id TEXT PRIMARY KEY, parentId TEXT REFERENCES entries(id), name TEXT NOT NULL, nameKey TEXT NOT NULL,
          kind TEXT NOT NULL, diskId TEXT NOT NULL, digest TEXT, rev INTEGER NOT NULL, modifiedAt INTEGER NOT NULL,
          state TEXT NOT NULL DEFAULT 'live'
        );
        CREATE UNIQUE INDEX byName ON entries(parentId, nameKey) WHERE state='live';
        CREATE INDEX byIdentity ON entries(diskId, state);
        CREATE TABLE journal(opId TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, state TEXT NOT NULL, intent TEXT, receipt TEXT);
        CREATE TABLE history(id TEXT PRIMARY KEY, docId TEXT NOT NULL REFERENCES entries(id), rev INTEGER NOT NULL,
          digest TEXT NOT NULL, createdAt INTEGER NOT NULL, name TEXT, important INTEGER NOT NULL DEFAULT 0);
        PRAGMA user_version=1;
      `)
      db.prepare('INSERT INTO vault VALUES (?,?,0)').run(manifest.vaultId, manifest.rootId)
      db.prepare("INSERT INTO entries VALUES (?,NULL,?,?,'folder','',NULL,1,?,'live')").run(
        manifest.rootId, manifest.name, manifest.name, manifest.createdAt)
      db.exec('COMMIT')
    }
    const info = db.prepare('SELECT * FROM vault').all()
    if (db.prepare('PRAGMA user_version').get()?.user_version !== 1 || info.length !== 1
      || info[0]?.vaultId !== manifest.vaultId || info[0]?.rootId !== manifest.rootId
      || db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok'
      || db.prepare('PRAGMA foreign_key_check').get()) fail('INVALID_FORMAT')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function openDrafts(base: string, instance: string) {
  const dir = join(base, 'Drafts', instance)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  validateDirectory(dir)
  const db = connect(join(dir, 'drafts.sqlite'))
  // Keep a separate recoverable snapshot per editing lease.
  const legacy = db.prepare("PRAGMA table_info(drafts)").all().filter(c => c.pk).length === 1
  transaction(db, () => {
    if (legacy) db.exec('ALTER TABLE drafts RENAME TO drafts_v1')
    db.exec(`
    CREATE TABLE IF NOT EXISTS drafts(
      docId TEXT NOT NULL, opId TEXT NOT NULL, baseRev INTEGER NOT NULL, leaseEpoch INTEGER NOT NULL,
      editSeq INTEGER NOT NULL, savedAt INTEGER NOT NULL, content TEXT NOT NULL,
      PRIMARY KEY(docId, leaseEpoch)
    )
    `)
    if (legacy) db.exec('INSERT INTO drafts SELECT * FROM drafts_v1; DROP TABLE drafts_v1')
  })
  return db
}

export function transaction<T>(db: DatabaseSync, body: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = body()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}
