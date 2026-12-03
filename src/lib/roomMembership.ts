import {
  doc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { db, ensureSignedIn } from '@/lib/firebase';

const DEFAULT_MAX_PARTICIPANTS = 4;
const STALE_AFTER_MS = 60_000;

export class RoomFullError extends Error {
  constructor(maxParticipants: number) {
    super(`Room penuh (maks ${maxParticipants} orang)`);
    this.name = 'RoomFullError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function timestampMillis(value: unknown): number | undefined {
  if (isRecord(value) && typeof value.toMillis === 'function') {
    const millis = value.toMillis();
    return typeof millis === 'number' ? millis : undefined;
  }
  if (value instanceof Date) return value.getTime();
  return undefined;
}

export async function joinRoom(roomId: string, userId: string, name: string) {
  const authUser = await ensureSignedIn();
  const normalizedName = name.trim();
  if (!normalizedName) throw new Error('Nama peserta wajib diisi.');

  const roomRef = doc(db, 'rooms', roomId);
  while (true) {
    const outcome = await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(roomRef);
      if (!snapshot.exists()) throw new Error('Room tidak ditemukan.');

      const room: Record<string, unknown> = snapshot.data();
      const participants = Array.isArray(room.participants)
        ? room.participants.filter((participant): participant is string => typeof participant === 'string')
        : [];
      const maxValue = room.maxParticipants;
      const maxParticipants = typeof maxValue === 'number' && Number.isInteger(maxValue) && maxValue > 0
        ? maxValue
        : DEFAULT_MAX_PARTICIPANTS;
      const presence = isRecord(room.presence) ? room.presence : {};
      const participantNames = isRecord(room.participantNames) ? room.participantNames : {};
      const participantUids = isRecord(room.participantUids) ? room.participantUids : {};

      if (participants.includes(userId)) {
        if (participantUids[userId] !== authUser.uid) {
          transaction.update(roomRef, {
            participantUids: { ...participantUids, [userId]: authUser.uid },
          });
        }
        return { kind: 'joined' as const, maxParticipants, rejoined: true };
      }

      const now = Date.now();
      const staleParticipants = new Set(
        participants.filter((participantId) => {
          const lastSeen = timestampMillis(presence[participantId]);
          if (!Object.prototype.hasOwnProperty.call(presence, participantId)) return true;
          return lastSeen !== undefined && now - lastSeen > STALE_AFTER_MS;
        }),
      );
      const activeParticipants = participants.filter((participantId) => !staleParticipants.has(participantId));
      const activeNames = { ...participantNames };
      const activePresence = { ...presence };
      const activeUids = { ...participantUids };
      staleParticipants.forEach((participantId) => {
        delete activeNames[participantId];
        delete activePresence[participantId];
        delete activeUids[participantId];
      });

      if (activeParticipants.length >= maxParticipants) {
        if (staleParticipants.size > 0 && activeParticipants.length === maxParticipants) {
          transaction.update(roomRef, {
            participants: activeParticipants,
            participantNames: activeNames,
            presence: activePresence,
            participantUids: activeUids,
          });
          return { kind: 'cleaned' as const, maxParticipants };
        }
        throw new RoomFullError(maxParticipants);
      }

      transaction.update(roomRef, {
        participants: [...activeParticipants, userId],
        participantNames: { ...activeNames, [userId]: normalizedName },
        presence: { ...activePresence, [userId]: serverTimestamp() },
        participantUids: { ...activeUids, [userId]: authUser.uid },
      });

      return { kind: 'joined' as const, maxParticipants, rejoined: false };
    });

    if (outcome.kind === 'cleaned') continue;
    return { maxParticipants: outcome.maxParticipants, rejoined: outcome.rejoined };
  }
}

export async function leaveRoom(roomId: string, userId: string): Promise<void> {
  await ensureSignedIn();
  const roomRef = doc(db, 'rooms', roomId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(roomRef);
    if (!snapshot.exists()) return;

    const room: Record<string, unknown> = snapshot.data();
    const participants = Array.isArray(room.participants)
      ? room.participants.filter((participant): participant is string => typeof participant === 'string')
      : [];
    if (!participants.includes(userId)) return;

    const participantNames = isRecord(room.participantNames) ? { ...room.participantNames } : {};
    const presence = isRecord(room.presence) ? { ...room.presence } : {};
    const participantUids = isRecord(room.participantUids) ? { ...room.participantUids } : {};
    delete participantNames[userId];
    delete presence[userId];
    delete participantUids[userId];

    transaction.update(roomRef, {
      participants: participants.filter((participantId) => participantId !== userId),
      participantNames,
      presence,
      participantUids,
    });
  });
}

export async function leaveRoomBestEffort(roomId: string, userId: string): Promise<void> {
  await ensureSignedIn();
  const roomRef = doc(db, 'rooms', roomId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(roomRef);
    if (!snapshot.exists()) return;

    const room: Record<string, unknown> = snapshot.data();
    const participants = Array.isArray(room.participants)
      ? room.participants.filter((participant): participant is string => typeof participant === 'string')
      : [];
    if (!participants.includes(userId)) return;

    const participantNames = isRecord(room.participantNames) ? { ...room.participantNames } : {};
    const presence = isRecord(room.presence) ? { ...room.presence } : {};
    const participantUids = isRecord(room.participantUids) ? { ...room.participantUids } : {};
    delete participantNames[userId];
    delete presence[userId];
    delete participantUids[userId];

    transaction.update(roomRef, {
      participants: participants.filter((participantId) => participantId !== userId),
      participantNames,
      presence,
      participantUids,
    });
  });
}
