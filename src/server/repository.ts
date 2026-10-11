import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './database.js';
import type { GuestSession, RoomSummary, RoomSnapshot, RoomMember, InitiativeState, Note, Character, CharacterInput, Preset, PresetInput } from '../shared/contracts.js';
import { fail } from './permissions.js';
import { randomUUID } from 'node:crypto';
import { hashToken } from './session.js';
export class Repository {
  readonly db: DatabaseSync;
  private transactionDepth = 0;
  constructor(path = ':memory:') { this.db = openDatabase(path); }
  close() { this.db.close(); }
  presence: (roomId: string, sessionId: string) => boolean = () => false;
  room(id: string): RoomSummary {
    const row = this.db.prepare('SELECT id, title, gm_id, archived, version FROM rooms WHERE id=?').get(id);
    if (!row) fail(404, 'NOT_FOUND', 'Room not found');
    return { id: row.id as string, title: row.title as string, gmId: row.gm_id as string, archived: !!row.archived, version: row.version as number };
  }
  requireMember(roomId: string, sessionId: string, mutable = false, gmOnly = false): RoomSummary {
    const room = this.room(roomId);
    if (!this.db.prepare('SELECT 1 FROM memberships WHERE room_id=? AND session_id=?').get(roomId, sessionId)) fail(403, 'FORBIDDEN', 'Room membership required');
    if (gmOnly && room.gmId !== sessionId) fail(403, 'FORBIDDEN', 'GM permission required');
    if (mutable && room.archived) fail(409, 'ARCHIVED', 'Room is archived');
    return room;
  }
  roomList(sessionId: string): RoomSummary[] {
    return this.db.prepare('SELECT room_id FROM memberships WHERE session_id=? ORDER BY joined_at DESC').all(sessionId).map(row => this.room(row.room_id as string));
  }
  createRoom(sessionId: string, title: string, inviteToken: string): string {
    return this.transaction(() => {
      const id = randomUUID();
      this.db.prepare('INSERT INTO rooms(id,title,gm_id,invite_hash,initiative,shared_note) VALUES (?,?,?,?,?,?)').run(id, title, sessionId, hashToken(inviteToken), JSON.stringify({ entries: [], activeId: null, round: 0, version: 0 }), JSON.stringify({ text: '', version: 0 }));
      this.addMember(id, sessionId);
      return id;
    });
  }
  private addMember(roomId: string, sessionId: string) {
    this.db.prepare('INSERT INTO memberships VALUES(?,?,NULL,?,?)').run(roomId, sessionId, Date.now(), JSON.stringify({ text: '', version: 0 }));
  }
  joinRoom(sessionId: string, token: string): string {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT id,archived FROM rooms WHERE invite_hash=?').get(hashToken(token));
      if (!row) fail(404, 'NOT_FOUND', 'Invitation not found');
      const id = row.id as string;
      if (row.archived) fail(409, 'ARCHIVED', 'Room is archived');
      if (this.db.prepare('SELECT 1 FROM memberships WHERE room_id=? AND session_id=?').get(id, sessionId)) return id;
      const count = this.db.prepare('SELECT count(*) AS count FROM memberships WHERE room_id=?').get(id)!.count as number;
      if (count >= 12) fail(409, 'CAPACITY', 'Room is full');
      this.addMember(id, sessionId);
      this.db.prepare('UPDATE rooms SET version=version+1 WHERE id=?').run(id);
      return id;
    });
  }
  members(roomId: string): RoomMember[] {
    return this.db.prepare('SELECT m.session_id, m.character_id, s.display_name FROM memberships m JOIN sessions s ON s.id=m.session_id WHERE m.room_id=? ORDER BY m.joined_at,m.rowid').all(roomId).map(row => ({ sessionId: row.session_id as string, displayName: row.display_name as string, present: this.presence(roomId, row.session_id as string), ...(row.character_id ? { characterId: row.character_id as string, character: this.characterSummary(row.character_id as string) } : {}) }));
  }
  snapshot(roomId: string, sessionId: string): RoomSnapshot {
    const room = this.requireMember(roomId, sessionId);
    const data = this.db.prepare('SELECT initiative, shared_note FROM rooms WHERE id=?').get(roomId)!;
    const own = this.db.prepare('SELECT private_note FROM memberships WHERE room_id=? AND session_id=?').get(roomId, sessionId)!;
    return { room, members: this.members(roomId), rolls: this.rollHistory(roomId, sessionId), initiative: JSON.parse(data.initiative as string) as InitiativeState, sharedNote: JSON.parse(data.shared_note as string) as Note, privateNote: JSON.parse(own.private_note as string) as Note };
  }
  rotateInvite(roomId: string, sessionId: string, token: string) {
    this.requireMember(roomId, sessionId, true, true);
    this.db.prepare('UPDATE rooms SET invite_hash=?,version=version+1 WHERE id=?').run(hashToken(token), roomId);
  }
  archiveRoom(roomId: string, sessionId: string) {
    this.requireMember(roomId, sessionId, true, true);
    this.db.prepare('UPDATE rooms SET archived=1,version=version+1 WHERE id=?').run(roomId);
  }
  deleteRoom(roomId: string, sessionId: string): void {
    this.transaction(() => {
      // Archived rooms remain removable by their GM.
      this.requireMember(roomId, sessionId, false, true);
      this.db.prepare('DELETE FROM rolls WHERE room_id=?').run(roomId);
      this.db.prepare('DELETE FROM memberships WHERE room_id=?').run(roomId);
      this.db.prepare('DELETE FROM rooms WHERE id=?').run(roomId);
    });
  }
  selectCharacter(roomId: string, sessionId: string, characterId: string | null) {
    this.transaction(() => {
      this.requireMember(roomId, sessionId, true);
      if (characterId !== null) this.character(characterId, sessionId);
      this.db.prepare('UPDATE memberships SET character_id=? WHERE room_id=? AND session_id=?').run(characterId, roomId, sessionId);
      this.db.prepare('UPDATE rooms SET version=version+1 WHERE id=?').run(roomId);
    });
  }
  character(id: string, ownerId?: string): Character {
    const row = this.db.prepare('SELECT data FROM characters WHERE id=?').get(id);
    const value = row ? JSON.parse(row.data as string) as Character : undefined;
    if (!value || (ownerId !== undefined && value.ownerId !== ownerId)) fail(404, 'NOT_FOUND', 'Character not found');
    return value;
  }
  private characterSummary(id: string) {
    const { ownerId: _owner, presets: _presets, ...summary } = this.character(id);
    return summary;
  }
  characters(ownerId: string): Character[] {
    return this.db.prepare('SELECT data FROM characters WHERE owner_id=? ORDER BY rowid').all(ownerId).map(row => JSON.parse(row.data as string) as Character);
  }
  createCharacter(ownerId: string, input: CharacterInput): Character {
    const value: Character = { ...input, id: randomUUID(), ownerId, version: 1, presets: [] };
    this.db.prepare('INSERT INTO characters VALUES(?,?,?,?)').run(value.id, ownerId, value.version, JSON.stringify(value));
    return value;
  }
  saveCharacter(value: Character, expectedVersion: number): Character {
    return this.transaction(() => {
      const next = { ...value, version: expectedVersion + 1 };
      const updated = this.db.prepare('UPDATE characters SET version=?,data=? WHERE id=? AND version=?').run(next.version, JSON.stringify(next), value.id, expectedVersion);
      if (updated.changes !== 1) fail(409, 'CONFLICT', 'Character changed; refresh and retry');
      this.db.prepare('UPDATE rooms SET version=version+1 WHERE id IN (SELECT room_id FROM memberships WHERE character_id=?)').run(value.id);
      return next;
    });
  }
  deleteCharacter(id: string, ownerId: string) {
    this.transaction(() => {
      this.character(id, ownerId);
      this.db.prepare('UPDATE rooms SET version=version+1 WHERE id IN (SELECT room_id FROM memberships WHERE character_id=?)').run(id);
      this.db.prepare('DELETE FROM characters WHERE id=? AND owner_id=?').run(id, ownerId);
    });
  }
  characterRooms(id: string): string[] {
    return this.db.prepare('SELECT DISTINCT room_id FROM memberships WHERE character_id=?').all(id).map(row => row.room_id as string);
  }
  preset(characterId: string, ownerId: string, presetId: string): Preset {
    return this.character(characterId, ownerId).presets.find(item => item.id === presetId) ?? fail(404, 'NOT_FOUND', 'Preset not found');
  }
  createPreset(characterId: string, ownerId: string, input: PresetInput): Preset {
    return this.transaction(() => {
      const character = this.character(characterId, ownerId), preset: Preset = { ...input, id: randomUUID(), version: 1 };
      this.saveCharacter({ ...character, presets: [...character.presets, preset] }, character.version);
      return preset;
    });
  }
  savePreset(characterId: string, ownerId: string, presetId: string, expectedVersion: number, input: PresetInput | null): Preset | undefined {
    return this.transaction(() => {
      const character = this.character(characterId, ownerId), old = this.preset(characterId, ownerId, presetId);
      if (old.version !== expectedVersion) fail(409, 'CONFLICT', 'Preset changed; refresh and retry');
      const next = input ? { ...input, id: presetId, version: expectedVersion + 1 } : undefined;
      const presets = next ? character.presets.map(item => item.id === presetId ? next : item) : character.presets.filter(item => item.id !== presetId);
      this.saveCharacter({ ...character, presets }, character.version);
      return next;
    });
  }
  rollHistory(roomId: string, sessionId: string, before = Number.MAX_SAFE_INTEGER): import('../shared/contracts.js').RollReceipt[] {
    const room = this.requireMember(roomId, sessionId);
    return this.db.prepare("SELECT receipt FROM rolls WHERE room_id=? AND sequence<? AND (visibility='public' OR author_id=? OR ?=?) ORDER BY sequence DESC LIMIT 50").all(roomId, before, sessionId, sessionId, room.gmId).map(row => JSON.parse(row.receipt as string));
  }
  acceptedRoll(roomId: string, sessionId: string, requestId: string, hash: string): import('../shared/contracts.js').RollReceipt | undefined {
    const row = this.db.prepare('SELECT receipt,payload_hash FROM rolls WHERE room_id=? AND author_id=? AND request_id=?').get(roomId, sessionId, requestId);
    if (!row) return undefined;
    if (row.payload_hash !== hash) fail(409, 'CONFLICT', 'Request ID was already used for different input');
    return JSON.parse(row.receipt as string);
  }
  storeRoll(roomId: string, sessionId: string, requestId: string, hash: string, generate: () => Omit<import('../shared/contracts.js').RollReceipt, 'id' | 'sequence' | 'createdAt'>): { receipt: import('../shared/contracts.js').RollReceipt; created: boolean } {
    return this.transaction(() => {
      this.requireMember(roomId, sessionId);
      const existing = this.acceptedRoll(roomId, sessionId, requestId, hash);
      if (existing) return { receipt: existing, created: false };
      this.requireMember(roomId, sessionId, true);
      const sequence = (this.db.prepare('SELECT coalesce(max(sequence),0)+1 AS next FROM rolls WHERE room_id=?').get(roomId)!.next as number);
      const receipt = { ...generate(), id: randomUUID(), sequence, createdAt: new Date().toISOString() };
      this.db.prepare('INSERT INTO rolls VALUES(?,?,?,?,?,?,?,?)').run(receipt.id, roomId, sessionId, requestId, hash, sequence, receipt.visibility, JSON.stringify(receipt));
      return { receipt, created: true };
    });
  }
  selectedCharacter(roomId: string, sessionId: string): string | undefined {
    return (this.db.prepare('SELECT character_id FROM memberships WHERE room_id=? AND session_id=?').get(roomId, sessionId)?.character_id as string | null) ?? undefined;
  }
  initiative(roomId: string): InitiativeState {
    return JSON.parse(this.db.prepare('SELECT initiative FROM rooms WHERE id=?').get(roomId)!.initiative as string);
  }
  saveInitiative(roomId: string, sessionId: string, expected: number, update: (state: InitiativeState) => InitiativeState): InitiativeState {
    return this.transaction(() => {
      this.requireMember(roomId, sessionId, true, true);
      const current = this.initiative(roomId);
      if (current.version !== expected) fail(409, 'CONFLICT', 'Initiative changed; refresh and retry');
      const next = { ...update(current), version: expected + 1 };
      const result = this.db.prepare("UPDATE rooms SET initiative=? WHERE id=? AND json_extract(initiative,'$.version')=?").run(JSON.stringify(next), roomId, expected);
      if (result.changes !== 1) fail(409, 'CONFLICT', 'Initiative changed; refresh and retry');
      return next;
    });
  }
  privateNote(roomId: string, sessionId: string): Note {
    this.requireMember(roomId, sessionId);
    return JSON.parse(this.db.prepare('SELECT private_note FROM memberships WHERE room_id=? AND session_id=?').get(roomId, sessionId)!.private_note as string);
  }
  saveNote(roomId: string, sessionId: string, shared: boolean, text: string, expected: number): Note {
    this.requireMember(roomId, sessionId, true, shared);
    const next = { text, version: expected + 1 };
    const result = shared
      ? this.db.prepare("UPDATE rooms SET shared_note=? WHERE id=? AND json_extract(shared_note,'$.version')=?").run(JSON.stringify(next), roomId, expected)
      : this.db.prepare("UPDATE memberships SET private_note=? WHERE room_id=? AND session_id=? AND json_extract(private_note,'$.version')=?").run(JSON.stringify(next), roomId, sessionId, expected);
    if (result.changes !== 1) fail(409, 'CONFLICT', 'Note changed; refresh and retry');
    return next;
  }
  transaction<T>(operation: () => T): T {
    const nested = this.transactionDepth > 0, savepoint = `nested_${this.transactionDepth}`;
    this.db.exec(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN IMMEDIATE');
    this.transactionDepth++;
    try {
      const result = operation();
      this.db.exec(nested ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT');
      return result;
    } catch (error) {
      this.db.exec(nested ? `ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint};` : 'ROLLBACK');
      throw error;
    } finally { this.transactionDepth--; }
  }
  createSession(id: string, hash: string, displayName: string, expiresAt: number): GuestSession {
    this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)').run(id, hash, displayName, Date.now(), expiresAt);
    return { id, displayName };
  }
  session(hash: string): GuestSession | undefined {
    const row = this.db.prepare('SELECT id, display_name FROM sessions WHERE token_hash=? AND expires_at>?').get(hash, Date.now());
    return row ? { id: row.id as string, displayName: row.display_name as string } : undefined;
  }
  renameSession(id: string, displayName: string): GuestSession {
    return this.transaction(() => {
      this.db.prepare('UPDATE sessions SET display_name=? WHERE id=?').run(displayName, id);
      this.db.prepare('UPDATE rooms SET version=version+1 WHERE id IN (SELECT room_id FROM memberships WHERE session_id=?)').run(id);
      return { id, displayName };
    });
  }
}
