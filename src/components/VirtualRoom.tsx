import { useState, useEffect, useMemo, useRef } from 'react';
import { db } from '@/lib/firebase';
import { Timestamp, collection, deleteDoc, doc, getDocs, onSnapshot, query, updateDoc, where, serverTimestamp } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { CameraView } from './CameraView';
import { useCamera } from '@/hooks/useCamera';
import { useWebRTC } from '@/hooks/useWebRTC';
import { Room, Template, PhotoFilter, Sticker } from '@/types';
import { Users, Link as LinkIcon, Play, AlertCircle, Sparkles, ArrowRight, CheckCircle2, LayoutTemplate } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { motion, AnimatePresence } from 'motion/react';
import { buildRoomEditorPhotoGroups } from '@/lib/roomFinalLayout';
import { PhotoEditor } from '@/components/PhotoEditor';
import { uploadParticipantPhotos, uploadRoomFinalLayout } from '@/lib/roomStorage';
import { ensureSignedIn, getOrCreateGuestId } from '@/lib/firebase';
import { joinRoom as joinRoomTransaction, leaveRoom, leaveRoomBestEffort, RoomFullError } from '@/lib/roomMembership';

interface VirtualRoomProps {
  roomId: string;
  templates: Template[];
  templatesLoading: boolean;
  effects: PhotoFilter[];
  stickers: Sticker[];
  onSessionComplete: (userId: string, photos: string[], templateId?: string) => void;
  onExit: () => void;
  onTemplateUnavailable: () => void;
  onAdminLogoClick?: () => void;
  onAdminLogoPointerDown?: (pointerType: string) => void;
  onAdminLogoPointerUp?: () => void;
  registerBackHandler?: (handler: () => void) => () => void;
}

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    code: typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown',
    guestMode: true,
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return false;
}

function normalizeRoomParticipants(
  participants: string[] | undefined,
  participantNames: Record<string, string> | undefined
) {
  const uniqueParticipants = [...new Set((participants || []).filter(Boolean))];
  const cleanedNames = Object.fromEntries(
    Object.entries(participantNames || {}).filter(([userId]) => uniqueParticipants.includes(userId))
  );

  return {
    participants: uniqueParticipants,
    participantNames: cleanedNames,
  };
}

async function clearRoomSignaling(roomId: string, recipientId?: string) {
  const signalingRef = collection(db, 'rooms', roomId, 'signaling');
  if (!recipientId) {
    const snapshot = await getDocs(signalingRef);
    await Promise.all(snapshot.docs.map((signal) => deleteDoc(signal.ref)));
    return;
  }

  const [inbox, outbox] = await Promise.all([
    getDocs(query(signalingRef, where('to', '==', recipientId))),
    getDocs(query(signalingRef, where('from', '==', recipientId))),
  ]);
  const oldSignals = new Map([...inbox.docs, ...outbox.docs].map((signal) => [signal.id, signal]));
  await Promise.all([...oldSignals.values()].map((signal) => deleteDoc(signal.ref)));
}

export function VirtualRoom({ roomId, templates, templatesLoading, effects, stickers, onSessionComplete, onExit, onTemplateUnavailable, onAdminLogoClick, onAdminLogoPointerDown, onAdminLogoPointerUp, registerBackHandler }: VirtualRoomProps) {
  const [room, setRoom] = useState<Room | null>(null);
  const [userId, setUserId] = useState('');
  const [authError, setAuthError] = useState('');
  const [authAttempt, setAuthAttempt] = useState(0);
  const [roomListenerAttempt, setRoomListenerAttempt] = useState(0);
  const [isJoined, setIsJoined] = useState(false);
  const [firestoreNotice, setFirestoreNotice] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [removedFromRoom, setRemovedFromRoom] = useState(false);
  const [hostLeft, setHostLeft] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [userName, setUserName] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [isEnding, setIsEnding] = useState(false);
  const [continueWithoutWaiting, setContinueWithoutWaiting] = useState(false);
  const [webRtcDebugMode] = useState(() => new URLSearchParams(window.location.search).get('debug') === '1');
  const editingAttemptedRooms = useRef(new Set<string>());
  const signalingCleanupAttempts = useRef(new Set<string>());
  const leaveRequested = useRef(false);
  const isHost = room?.hostId === userId;
  const participants = room?.participants || [];
  const participantsKey = participants.join('|');
  const capturedPhotos = room?.capturedPhotos || {};
  const capturedPhotosKey = JSON.stringify(capturedPhotos);
  const templateId = room?.currentTemplateId || '';
  const effectsKey = JSON.stringify(effects);
  const stickersKey = JSON.stringify(stickers);
  const editorEffects = useMemo(() => effects, [effectsKey]);
  const editorStickers = useMemo(() => stickers, [stickersKey]);
  const safeTemplate = useMemo(
    () => templates.find((template) => template.id === templateId) ?? null,
    [templates, templateId],
  );
  const editorPhotoGroups = useMemo(() => {
    if (!room || !safeTemplate) return [];
    try {
      return buildRoomEditorPhotoGroups(safeTemplate, participants, capturedPhotos);
    } catch (error) {
      console.error('Failed to prepare shared room editor photos:', error);
      return [];
    }
  }, [templateId, participantsKey, capturedPhotosKey, safeTemplate]);
  const editorPhotos = useMemo(() => editorPhotoGroups.flat(), [editorPhotoGroups]);
  const requiredPhotoCount = safeTemplate?.slots.length ?? 0;
  const waitingPhotoParticipants = useMemo(
    () => requiredPhotoCount > 0
      ? participants.filter((participantId) => (capturedPhotos[participantId]?.length ?? 0) < requiredPhotoCount)
      : participants,
    [participantsKey, capturedPhotosKey, requiredPhotoCount],
  );
  const hasAnyRoomPhotos = participants.some((participantId) => (capturedPhotos[participantId]?.length ?? 0) > 0);
  const allPhotosReady = useMemo(
    () => participants.length > 0 && requiredPhotoCount > 0 && waitingPhotoParticipants.length === 0,
    [participantsKey, requiredPhotoCount, waitingPhotoParticipants],
  );
  const isRoomEditorVisible = Boolean(room && (allPhotosReady || room.status === 'editing' || continueWithoutWaiting));
  const camera = useCamera('room-shared');
  const localVideoReady = Boolean(camera.stream?.getVideoTracks().some((track) => track.readyState === 'live'));
  const { remoteStreams, remoteStreamRefs, getRemoteVideoRef, peerDiagnostics, remotePlaybackBlocked, retryRemotePlayback, turnConfigured } = useWebRTC(
    roomId,
    userId,
    camera.stream,
    room?.participants || [],
    room?.captureStartTime?.toMillis?.().toString() || '',
    (isJoined || isHost) && localVideoReady,
  );

  useEffect(() => {
    if (!import.meta.env.DEV || !room || !userId) return;
    const photoDiagnostics = Object.fromEntries(participants.map((participantId) => {
      const urls = capturedPhotos[participantId] || [];
      return [participantId, { count: urls.length, urls }];
    }));
    console.log('[Room photo diagnosis]', isHost ? 'host' : 'participant', {
      capturedPhotos: photoDiagnostics,
      editorPhotoGroups: editorPhotoGroups.map((group) => group.length),
      editorPhotoTotal: editorPhotoGroups.reduce((total, group) => total + group.length, 0),
    });
  }, [roomId, userId, isHost, participantsKey, capturedPhotosKey, safeTemplate?.id, editorPhotoGroups]);

  useEffect(() => {
    setContinueWithoutWaiting(false);
  }, [roomId, authAttempt]);

  useEffect(() => {
    leaveRequested.current = false;
  }, [roomId]);

  useEffect(() => {
    if (!registerBackHandler || isRoomEditorVisible || (!isJoined && !isHost)) return;
    return registerBackHandler(() => setShowLeaveConfirm(true));
  }, [registerBackHandler, isJoined, isHost, isRoomEditorVisible]);

  useEffect(() => {
    let active = true;
    setAuthError('');
    void ensureSignedIn().then(() => {
      if (!active) return;
      setUserId(getOrCreateGuestId());
    }).catch((error) => {
      console.error('Failed to authenticate guest room user:', error);
      if (active) {
        const code = typeof error === 'object' && error !== null && 'code' in error
          ? String(error.code)
          : '';
        setAuthError(code === 'auth/operation-not-allowed'
          ? 'Login guest belum aktif. Aktifkan Anonymous Authentication di Firebase Console.'
          : `Sesi guest gagal dimulai: ${error instanceof Error ? error.message : String(error)}`);
      }
    });

    return () => {
      active = false;
    };
  }, [roomId]);

  useEffect(() => {
    if (isJoined) {
      camera.startCamera();
    }
  }, [isJoined]);

  useEffect(() => {
    if (!room || !userId || !participants.includes(userId)) return;
    let active = true;
    let warned = false;
    const heartbeat = async () => {
      try {
        await updateDoc(doc(db, 'rooms', roomId), {
          [`presence.${userId}`]: serverTimestamp(),
        });
        warned = false;
      } catch (error) {
        if (!warned) {
          console.warn('Room presence heartbeat failed:', error);
          warned = true;
        }
      }
    };
    void heartbeat();
    const intervalId = window.setInterval(() => {
      if (active) void heartbeat();
    }, 15_000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [roomId, userId, participantsKey]);

  useEffect(() => {
    if (
      !room ||
      userId !== room.hostId ||
      editingAttemptedRooms.current.has(roomId) ||
      room.status === 'editing' ||
      room.status === 'completed' ||
      room.status === 'ended'
    ) return;

    if (!allPhotosReady) return;

    editingAttemptedRooms.current.add(roomId);
    void updateDoc(doc(db, 'rooms', roomId), {
      status: 'editing',
      lastActivity: serverTimestamp(),
    }).catch((error) => {
      console.warn('Room photos are ready, but the best-effort editing status update failed:', error);
    });
  }, [room, roomId, userId, allPhotosReady]);

  useEffect(() => {
    if (!userId) return;
    console.log('[VirtualRoom] Component mounted, listening for room updates');
    const roomRef = doc(db, 'rooms', roomId);
    const unsubscribe = onSnapshot(roomRef, (snapshot) => {
      setFirestoreNotice(null);

      if (snapshot.exists()) {
        const data = snapshot.data();
        const normalized = normalizeRoomParticipants(data.participants, data.participantNames);
        const nextRoom = {
          id: snapshot.id,
          ...data,
          participants: normalized.participants,
          participantNames: normalized.participantNames,
        } as Room;

        console.log(`[VirtualRoom] Snapshot: isJoined=${isJoined}, userId=${userId}, participants=${data.participants?.includes(userId)}`);

        if (isJoined && data.participants && !data.participants.includes(userId)) {
          console.log('[VirtualRoom] Detected user removal!');
          setRemovedFromRoom(true);
        }

        const isCurrentUserParticipant = normalized.participants.includes(userId);
        if (isCurrentUserParticipant) {
          setIsJoined(true);
          const cleanupKey = `${roomId}:${userId}`;
          if (!signalingCleanupAttempts.current.has(`identity:${cleanupKey}`)) {
            signalingCleanupAttempts.current.add(`identity:${cleanupKey}`);
            void joinRoomTransaction(
              roomId,
              userId,
              normalized.participantNames[userId] || (data.hostId === userId ? 'You' : 'Guest'),
            ).catch((error) => {
              console.error('Could not link this guest to its authenticated Firebase user:', error);
            });
          }
          if (!signalingCleanupAttempts.current.has(`signals:${cleanupKey}`)) {
            signalingCleanupAttempts.current.add(`signals:${cleanupKey}`);
            void clearRoomSignaling(roomId, userId).catch((error) => {
              console.warn('Could not clear previous signaling for the rejoining user:', error);
            });
          }
        }

        const roomNeedsRepair =
          JSON.stringify(data.participants || []) !== JSON.stringify(normalized.participants) ||
          JSON.stringify(data.participantNames || {}) !== JSON.stringify(normalized.participantNames);

        setRoom(nextRoom);
        if (roomNeedsRepair && data.hostId === userId) {
          void updateDoc(roomRef, {
            participants: normalized.participants,
            participantNames: normalized.participantNames,
          }).catch((repairError) => {
            console.error('Failed to repair room participant data:', repairError);
          });
        }
      } else {
        console.log('[VirtualRoom] Room snapshot does not exist');
        setHostLeft(true);
      }
    }, (error) => {
      const handled = handleFirestoreError(error, OperationType.GET, `rooms/${roomId}`);
      if (handled === false) {
        const code = typeof error === 'object' && error !== null && 'code' in error
          ? String(error.code)
          : '';
        setFirestoreNotice(code === 'permission-denied'
          ? 'Tidak punya izin membaca room. Pastikan Anonymous Authentication aktif dan Firestore Rules terbaru sudah dipublikasikan.'
          : 'Koneksi Firestore sedang bermasalah. Periksa koneksi, lalu coba lagi.');
      }
    });

    return () => {
      console.log('[VirtualRoom] Component unmounted / unsubscribing');
      unsubscribe();
    };
  }, [roomId, userId, isJoined, roomListenerAttempt]);

  const handleJoinRoom = async () => {
    if (!userName.trim() || !room || !userId) return;

    setIsJoining(true);
    setFirestoreNotice(null);
    setJoinError(null);
    try {
      await joinRoomTransaction(roomId, userId, userName);
      try {
        await clearRoomSignaling(roomId, userId);
      } catch (cleanupError) {
        console.warn('Could not clear previous signaling for the joining user; continuing with room join:', cleanupError);
      }
      setIsJoined(true);
    } catch (error) {
      if (error instanceof RoomFullError) {
        setJoinError(error.message);
        return;
      }
      handleFirestoreError(error, OperationType.UPDATE, `rooms/${roomId}`);
      const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
      const detail = error instanceof Error ? error.message : String(error);
      if (code === 'permission-denied') {
        setJoinError('Tidak punya izin untuk masuk room. Pastikan Firebase Anonymous Authentication aktif dan Firestore Rules terbaru sudah dipublikasikan.');
      } else {
        setFirestoreNotice(`Join room gagal (${code}): ${detail}. Periksa koneksi dan konfigurasi Firestore.`);
      }
    } finally {
      setIsJoining(false);
    }
  };

  const leaveCurrentRoom = async (afterLeave: () => void = onExit) => {
    if (!userId || leaveRequested.current) {
      afterLeave();
      return;
    }
    leaveRequested.current = true;
    setIsLeaving(true);
    try {
      await leaveRoom(roomId, userId);
    } catch (error) {
      console.warn('Could not leave room cleanly; attempting a best-effort removal:', error);
      try {
        await leaveRoomBestEffort(roomId, userId);
      } catch (fallbackError) {
        console.warn('Best-effort room participant removal failed:', fallbackError);
      }
    }
    afterLeave();
  };

  useEffect(() => {
    if (!userId || !participants.includes(userId)) return;
    const removeOnExit = () => {
      if (leaveRequested.current) return;
      leaveRequested.current = true;
      void leaveRoomBestEffort(roomId, userId).catch((error) => {
        console.warn('Best-effort room cleanup during page exit failed:', error);
      });
    };
    window.addEventListener('beforeunload', removeOnExit);
    window.addEventListener('pagehide', removeOnExit);
    return () => {
      window.removeEventListener('beforeunload', removeOnExit);
      window.removeEventListener('pagehide', removeOnExit);
    };
  }, [roomId, userId, participantsKey]);

  const startCountdown = async () => {
    if (!room || userId !== room.hostId) return;
    const roomRef = doc(db, 'rooms', roomId);
    try {
      await clearRoomSignaling(roomId);
      await updateDoc(roomRef, {
        status: 'countdown',
        captureStartTime: Timestamp.fromMillis(Date.now() + 10000)
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `rooms/${roomId}`);
      setFirestoreNotice('Countdown tidak bisa dimulai. Cek koneksi Firestore dulu.');
    }
  };

  const handleCaptureComplete = async (photos: string[]) => {
    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      if (!room) throw new Error('Room is not available.');

      const uploadAndSave = async () => {
        const urls = await uploadParticipantPhotos(roomId, userId, photos);
        if (timedOut) return;

        await updateDoc(doc(db, 'rooms', roomId), {
          [`capturedPhotos.${userId}`]: urls,
          lastActivity: serverTimestamp(),
        });
      };

      await Promise.race([
        uploadAndSave(),
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            timedOut = true;
            reject(new Error('Penyimpanan foto melewati batas waktu 60 detik.'));
          }, 60_000);
        }),
      ]);
    } catch (error) {
      console.error('Failed to upload and save participant photos:', error);
      setFirestoreNotice('Foto gagal disimpan ke room. Cek Firestore dan rules.');
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Hasil belum berhasil disimpan: ${detail}`);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  };

  const openAdjustPreview = async () => {
    if (
      !room ||
      userId !== room.hostId ||
      (room.status !== 'completed' && (!allPhotosReady || editingAttemptedRooms.current.has(roomId)))
    ) return;

    if (room.status !== 'completed') editingAttemptedRooms.current.add(roomId);
    try {
      await updateDoc(doc(db, 'rooms', roomId), {
        status: 'editing',
        lastActivity: serverTimestamp(),
      });
    } catch (error) {
      console.warn('Room photos are ready, but the best-effort editing status update failed:', error);
    }
  };

  const continueRoomWithoutWaiting = async () => {
    if (
      !room ||
      userId !== room.hostId ||
      allPhotosReady ||
      !hasAnyRoomPhotos ||
      editingAttemptedRooms.current.has(roomId)
    ) return;

    editingAttemptedRooms.current.add(roomId);
    setContinueWithoutWaiting(true);
    try {
      await updateDoc(doc(db, 'rooms', roomId), {
        status: 'editing',
        lastActivity: serverTimestamp(),
      });
    } catch (error) {
      console.warn('Host continued without waiting, but the shared editing status update failed:', error);
    }
  };

  const saveAdjustedPreview = async (finalDataUrl: string) => {
    if (!room) return;
    if (userId !== room.hostId) return;
    try {
      const finalLayoutUrl = await uploadRoomFinalLayout(roomId, finalDataUrl);
      await updateDoc(doc(db, 'rooms', roomId), {
        finalLayoutUrl,
        status: 'completed',
        lastActivity: serverTimestamp(),
      });
    } catch (error) {
      console.error('Failed to upload and save final room layout:', error);
      handleFirestoreError(error, OperationType.UPDATE, `rooms/${roomId}`);
      setFirestoreNotice('Preview gagal disimpan. Silakan coba lagi.');
      throw error;
    }
  };

  if (removedFromRoom) {
    return (
      <div className="min-h-app w-full flex items-center justify-center atmosphere-bg p-4 sm:p-6">
        <Card className="glass-panel p-10 text-center rounded-[2rem] max-w-sm">
           <AlertCircle className="h-12 w-12 text-primary mx-auto mb-6" />
           <h2 className="text-2xl font-black uppercase tracking-widest mb-4">You have been removed</h2>
           <p className="text-zinc-400 mb-8 text-sm">The host ended your participation in this session.</p>
           <Button onClick={() => window.location.href = '/'} className="w-full h-12">Return Home</Button>
        </Card>
      </div>
    );
  }

  if (hostLeft) {
    return (
      <div className="min-h-app w-full flex items-center justify-center atmosphere-bg p-4 sm:p-6">
        <Card className="glass-panel p-10 text-center rounded-[2rem] max-w-sm">
           <AlertCircle className="h-12 w-12 text-primary mx-auto mb-6" />
           <h2 className="text-2xl font-black uppercase tracking-widest mb-4">Host has left</h2>
           <p className="text-zinc-400 mb-8 text-sm">This session has ended.</p>
           <Button onClick={() => window.location.href = '/'} className="w-full h-12">Return Home</Button>
        </Card>
      </div>
    );
  }

  if (!room) {
    return (
      <div className="min-h-app w-full flex items-center justify-center atmosphere-bg">
        <motion.div 
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="text-center"
        >
          {authError || firestoreNotice ? (
            <Card className="glass-panel max-w-md p-8 text-center">
              <AlertCircle className="mx-auto mb-4 h-10 w-10 text-primary" />
              <p className="text-sm text-[#5d4d49]" role="alert">{authError || firestoreNotice}</p>
              <Button className="mt-5 min-h-11" onClick={() => {
                setAuthError('');
                setFirestoreNotice(null);
                setAuthAttempt((attempt) => attempt + 1);
                setRoomListenerAttempt((attempt) => attempt + 1);
              }}>Coba lagi</Button>
            </Card>
          ) : (
            <>
              <div className="h-12 w-12 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4" />
              <p className="text-zinc-400 font-medium tracking-widest uppercase text-xs">Accessing Room Assets...</p>
            </>
          )}
        </motion.div>
      </div>
    );
  }

  if (!safeTemplate && templatesLoading) {
    return (
      <div className="min-h-app w-full flex items-center justify-center atmosphere-bg">
        <div className="text-center" role="status">
          <div className="h-12 w-12 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-zinc-400 font-medium tracking-widest uppercase text-xs">Memeriksa frame room…</p>
        </div>
      </div>
    );
  }

  if (!safeTemplate) {
    return (
      <div className="min-h-app w-full flex items-center justify-center atmosphere-bg p-4 sm:p-6">
        <Card className="glass-panel p-10 text-center rounded-[2rem] max-w-sm">
          <AlertCircle className="h-12 w-12 text-primary mx-auto mb-6" />
          <h2 className="text-2xl font-black uppercase tracking-widest mb-4">Frame tidak tersedia</h2>
          <p className="text-zinc-400 mb-8 text-sm">Frame untuk room ini sudah dihapus atau disembunyikan. Kembali ke pemilihan frame untuk melanjutkan.</p>
          <Button onClick={() => void leaveCurrentRoom(onTemplateUnavailable)} className="w-full h-12" disabled={isLeaving}>Kembali ke pilih frame</Button>
        </Card>
      </div>
    );
  }

  if (room.status === 'ended' && !isHost) {
    return (
      <div className="min-h-app w-full flex items-center justify-center atmosphere-bg p-4 sm:p-6">
        <Card className="glass-panel p-10 text-center rounded-[2rem] max-w-sm">
           <AlertCircle className="h-12 w-12 text-primary mx-auto mb-6" />
           <h2 className="text-2xl font-black uppercase tracking-widest mb-4">Session Ended</h2>
           <p className="text-zinc-400 mb-8 text-sm">Host has ended the session.</p>
           <Button onClick={() => window.location.href = '/'} className="w-full h-12">Return Home</Button>
        </Card>
      </div>
    );
  }

  const participantNames = room.participantNames || {};

  if (allPhotosReady || room.status === 'editing' || continueWithoutWaiting) {
    if (editorPhotos.length > 0) {
      return (
        <PhotoEditor
          photos={editorPhotos}
          photoGroups={editorPhotoGroups}
          template={safeTemplate}
          effects={editorEffects}
          stickers={editorStickers}
          onAdminLogoClick={onAdminLogoClick}
          onAdminLogoPointerDown={onAdminLogoPointerDown}
          onAdminLogoPointerUp={onAdminLogoPointerUp}
          onSave={saveAdjustedPreview}
          onCancel={leaveCurrentRoom}
          registerBackHandler={registerBackHandler}
          leaveConfirmation={{
            title: 'Keluar dari room?',
            message: 'Anda akan meninggalkan sesi bersama dan keluar dari room ini.',
            actionLabel: 'Keluar room',
          }}
        />
      );
    }
    return (
      <div className="min-h-app flex items-center justify-center atmosphere-bg p-4 sm:p-6">
        <Card className="glass-panel max-w-md p-8 text-center">
          <AlertCircle className="mx-auto mb-4 h-10 w-10 text-primary" />
          <h2 className="text-xl font-black">Editor belum siap</h2>
          <p className="mt-3 text-sm text-[#5d4d49]">Foto peserta belum dapat dimuat. Coba refresh room.</p>
        </Card>
      </div>
    );
  }

  if (!isJoined) {
    return (
      <div className="min-h-app w-full flex items-center justify-center atmosphere-bg p-4 sm:p-6">
        <motion.div
           initial={{ y: 20, opacity: 0 }}
           animate={{ y: 0, opacity: 1 }}
           transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
        >
          {firestoreNotice && (
            <div className="mb-4 rounded-2xl border border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {firestoreNotice}
            </div>
          )}
          <Card className="w-full max-w-md glass-panel overflow-hidden relative rounded-3xl sm:rounded-[2.5rem]">
            <div className="absolute top-0 left-0 w-full h-[2px] bg-gradient-to-r from-primary to-secondary" />
            <div className="p-5 sm:p-10 text-center">
              <div className="inline-flex items-center justify-center h-20 w-20 rounded-3xl bg-primary/10 mb-8 border border-primary/20">
                <Sparkles className="h-10 w-10 text-primary" />
              </div>
              <h1 className="text-4xl font-black mb-3 tracking-tighter uppercase italic text-[#1f1c1a] leading-tight">Photoboox</h1>
              <p className="text-[#5d4d49] text-xs mb-10 font-black uppercase tracking-[0.2em]">Join the Star Session</p>

              <div className="space-y-4">
                <Input
                  placeholder="Enter your star name..."
                  value={userName}
                  onChange={(e) => {
                    setUserName(e.target.value);
                    setJoinError(null);
                  }}
                  className="h-14 bg-[#fff8f6] border-[#eaded8] rounded-2xl focus:border-primary/50 transition-all text-center text-lg font-bold text-[#1f1c1a]"
                />
                {joinError && <p className="text-sm font-bold text-red-700" role="alert">{joinError}</p>}
                <Button 
                  onClick={handleJoinRoom} 
                  disabled={!userName.trim() || !userId || isJoining}
                  className="w-full h-14 bg-primary hover:bg-primary/90 text-white rounded-2xl font-black uppercase tracking-widest text-sm shadow-lg shadow-primary/20 group transition-all"
                >
                  {isJoining ? 'Joining…' : 'Join Party ✨'}
                  <ArrowRight className="ml-2 h-4 w-4 group-hover:translate-x-1 transition-transform" />
                </Button>
              </div>
              
              <div className="mt-10 pt-8 border-t border-[#eaded8] flex items-center justify-center gap-8 text-[#5d4d49]">
                 <div className="flex flex-col items-center gap-1">
                    <span className="text-[10px] uppercase font-black tracking-widest opacity-60">Active</span>
                    <span className="text-sm font-black text-[#1f1c1a]">{participants.length}</span>
                 </div>
                 <div className="h-8 w-[1px] bg-[#eaded8]" />
                 <div className="flex flex-col items-center gap-1">
                    <span className="text-[10px] uppercase font-black tracking-widest opacity-60">Room ID</span>
                    <span className="text-sm font-black text-[#1f1c1a]">{roomId.slice(0, 6)}</span>
                 </div>
              </div>
            </div>
          </Card>
        </motion.div>
      </div>
    );
  }
  const template = safeTemplate;
  const hasCapturedPhotos = participants.some((participantId) => (room.capturedPhotos?.[participantId] || []).length > 0);
  const totalSlots = Math.max(1, template.slots.length || 1);
  const layoutColumns = totalSlots <= 2 ? 2 : totalSlots <= 4 ? 2 : 3;
  const participantSlots = Math.max(participants.length, totalSlots);
  const rowCount = Math.max(1, Math.ceil(participantSlots / layoutColumns));

  const StatusBanner = () => {
    const messages: Record<string, string> = {
      waiting: `Waiting for participants... ${participants.length} / ${room.maxParticipants || 4} Joined · ${template.slots.length} slot frame`,
      countdown: 'Everyone get ready — the shared countdown is starting.',
      active: 'Session is active!',
      editing: 'All photos are ready — edit the shared room result.',
      completed: 'Completed!',
      ended: 'Session Ended by Host',
    };
    
    return (
        <div className="bg-primary/20 text-primary border border-primary/30 px-6 py-3 rounded-full text-sm font-black uppercase tracking-widest text-center mb-6">
          {messages[room.status] || 'Loading...'}
        </div>
    );
  };

  return (
    <div className="min-h-app atmosphere-bg text-[#1f1c1a] font-sans selection:bg-primary selection:text-white">
      <div className="room-status-banner"><StatusBanner /></div>
      {/* Immersive Header */}
      <motion.header 
        initial={{ y: -20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        className="room-lobby-header h-20 glass-panel border-x-0 border-t-0 flex items-center justify-between px-8 z-50 sticky top-20"
      >
        <div className="flex items-center gap-4">
          <div className="h-10 w-10 bg-primary/20 rounded-xl flex items-center justify-center border border-primary/30">
            <Sparkles className="h-5 w-5 text-primary" />
          </div>
          <div>
            <h2 className="font-black italic uppercase tracking-tighter text-xl leading-none text-[#1f1c1a]">Photoboox</h2>
            <div className="flex items-center gap-2 mt-1">
               <div className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
               <span className="text-[10px] uppercase font-black tracking-[0.1em] text-emerald-600">{room.name}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-6">
          <div className="hidden md:flex items-center -space-x-3">
            {room.participants.map((pId) => (
              <div 
                key={pId} 
                className={cn(
                  "h-10 w-10 rounded-full border-4 border-white flex items-center justify-center text-[10px] font-black uppercase transition-transform hover:scale-110 text-[#1f1c1a]",
                  pId === userId ? "bg-primary z-10" : "bg-[#efe3df]"
                )}
              >
                {pId.charAt(0)}
              </div>
            ))}
          </div>
{showLeaveConfirm && (
  <div className="room-leave-confirm fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 sm:p-6">
    <Card className="glass-panel p-8 text-center rounded-[2rem] max-w-sm">
       <h3 className="text-xl font-black uppercase tracking-widest mb-4">Leave Room?</h3>
       <p className="text-zinc-400 mb-8 text-sm">You will lose your current session progress.</p>
       <div className="flex gap-4">
         <Button variant="ghost" onClick={() => setShowLeaveConfirm(false)} className="flex-1">Cancel</Button>
         <Button variant="destructive" disabled={isLeaving} onClick={() => void leaveCurrentRoom()} className="flex-1">
           {isLeaving ? 'Leaving…' : 'Leave Room'}
         </Button>
       </div>
    </Card>
  </div>
)}
        </div>
      </motion.header>

      <main className="room-lobby-main max-w-7xl mx-auto p-10 relative">
         {waitingPhotoParticipants.length > 0 && (
           <Card className="mb-8 flex flex-col gap-4 border-[#eaded8] bg-[#fffaf8] p-5 sm:flex-row sm:items-center sm:justify-between">
             <div aria-live="polite">
               {waitingPhotoParticipants.map((participantId) => (
                 <p key={participantId} className="text-sm font-bold text-[#5d4d49]">
                   Menunggu foto {participantNames[participantId] || (participantId === userId ? 'Anda' : participantId.slice(0, 4))}…
                 </p>
               ))}
             </div>
             {isHost && (
               <Button
                 variant="secondary"
                 disabled={!hasAnyRoomPhotos}
                 onClick={() => void continueRoomWithoutWaiting()}
                 className="shrink-0 border border-[#eaded8] bg-white font-black"
               >
                 Lanjut tanpa menunggu
               </Button>
             )}
           </Card>
         )}
         <div className="room-content-grid grid grid-cols-1 lg:grid-cols-12 gap-10">
            {/* Main Stage */}
            <div className="lg:col-span-8 space-y-10">
               <motion.div 
                 initial={{ scale: 0.98, opacity: 0 }}
                 animate={{ scale: 1, opacity: 1 }}
                 className="rounded-[3rem] overflow-hidden glass-panel relative border-2 border-white/5 shadow-2xl p-1"
               >
                  <div className="absolute top-6 left-6 z-20 flex gap-2">
                     <span className="bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest">Live Cam</span>
                     {room.status === 'countdown' && (
                        <span className="bg-primary/20 text-primary border border-primary/30 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest animate-bounce">Snapping Soon...</span>
                     )}
                  </div>

                  {/* Participant Grid */}
                  <div className={cn(
                    "grid gap-4 w-full items-start p-4",
                    rowCount <= 1 ? "grid-cols-1" : rowCount === 2 ? "grid-cols-2" : "grid-cols-3"
                  )}>
                    {room.participants.map((pId, index) => {
                      const slotLabel = `Slot ${index + 1}`;
                      const diagnostic = peerDiagnostics[pId];
                      const connectionLabel = diagnostic?.status === 'connected'
                        ? 'Terhubung'
                        : diagnostic?.status === 'disconnected'
                          ? 'Terputus'
                          : 'Menghubungkan';
                      const routeLabel = diagnostic?.route === 'relay'
                        ? 'Relay'
                        : diagnostic?.route === 'direct'
                          ? 'Langsung'
                          : 'Jalur: —';
                      return (
                        <div key={pId} className={cn("relative bg-[#f7efe9] rounded-3xl border border-[#eaded8] overflow-hidden shadow-lg", pId !== userId && "aspect-[4/3] flex items-center justify-center")}>
                          <div className="absolute left-3 top-3 z-20 rounded-full border border-[#eaded8] bg-white/70 px-2 py-1 text-[9px] font-black uppercase tracking-[0.2em] text-[#5d4d49]">
                            {slotLabel}
                          </div>
                          {pId === userId ? (
                             <div className="w-full h-full">
                               <CameraView 
                                compact
                                template={template} 
                                onCaptureComplete={handleCaptureComplete} 
                                autoStart={room.status === 'countdown' || room.status === 'capturing'} 
                                shouldCapture={room.status === 'countdown' || room.status === 'capturing'}
                                captureStartTime={room.captureStartTime}
                                stream={camera.stream}
                                streamError={camera.error}
                               />
                             </div>
                          ) : (
                            <>
                              <video
                                autoPlay 
                                playsInline 
                                muted
                                ref={getRemoteVideoRef(pId)}
                                className="w-full h-full object-contain scale-x-[-1] bg-[#efe4df] block"
                              />
                              {!remoteStreams[pId] && (
                                <span className="absolute inset-0 flex items-center justify-center bg-[#efe4df]/90 px-4 text-center text-[#4b413d] font-black uppercase tracking-widest text-xs">
                                  {participantNames[pId] || 'Guest'} · Menunggu video
                                </span>
                              )}
                            </>
                          )}
                          {pId !== userId && (
                            <>
                              <div className="absolute left-3 top-12 z-20 rounded-full border border-[#eaded8] bg-white/85 px-2 py-1 text-[9px] font-semibold text-[#5d4d49]" aria-live="polite">
                                {connectionLabel} · {routeLabel}
                              </div>
                              {remotePlaybackBlocked[pId] && remoteStreams[pId] && (
                                <button
                                  type="button"
                                  className="absolute inset-0 z-30 m-auto w-fit h-fit min-h-11 rounded-xl border border-[#eaded8] bg-white/95 px-4 py-2 text-sm font-bold text-[#5d4d49] shadow-lg"
                                  onClick={() => retryRemotePlayback(pId)}
                                >
                                  Ketuk untuk memutar
                                </button>
                              )}
                            </>
                          )}
                          <div className="absolute bottom-4 left-4 bg-white/75 px-3 py-1 rounded-full text-[10px] font-black uppercase text-[#1f1c1a] border border-[#eaded8]">
                             {participantNames[pId] || (pId === userId ? "You" : pId.slice(0, 4))}
                          </div>
                        </div>
                      );
                    })}
                    {Array.from({ length: Math.max(0, totalSlots - participants.length) }, (_, index) => {
                      const emptySlotNumber = participants.length + index + 1;
                      return (
                        <div key={`empty-slot-${emptySlotNumber}`} className="relative min-h-[180px] rounded-3xl border border-dashed border-[#eaded8] bg-[#fffaf8] flex flex-col items-center justify-center text-center p-6">
                          <div className="mb-3 rounded-full border border-[#eaded8] bg-[#fffaf8] px-2 py-1 text-[9px] font-black uppercase tracking-[0.2em] text-[#5d4d49]">
                            Slot {emptySlotNumber}
                          </div>
                          <div className="h-12 w-12 rounded-full border border-dashed border-[#d7c2bb] flex items-center justify-center text-[#6d5d57]">+</div>
                          <p className="mt-3 text-[10px] uppercase tracking-[0.2em] text-[#5d4d49]">Waiting for participant</p>
                        </div>
                      );
                    })}
                  </div>
                  {webRtcDebugMode && (
                    <section className="mx-4 mb-4 rounded-2xl border border-slate-300 bg-slate-950/95 p-3 text-left text-[11px] leading-5 text-slate-100 shadow-xl sm:p-4" aria-label="Diagnostik WebRTC">
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <h3 className="font-bold tracking-wide">Diagnostik WebRTC</h3>
                        <span className="rounded bg-slate-700 px-2 py-0.5 text-[9px] uppercase tracking-wider">?debug=1</span>
                      </div>
                      {!turnConfigured && (
                        <p className="mb-3 rounded-lg border border-amber-400/40 bg-amber-300/10 px-2 py-1 text-amber-200">
                          TURN belum dikonfigurasi. Jaringan tertentu memerlukan TURN agar video tersambung.
                        </p>
                      )}
                      <div className="grid gap-2 sm:grid-cols-2">
                        {participants.filter((peerId) => peerId !== userId).map((peerId) => {
                          const diagnostic = peerDiagnostics[peerId];
                          const video = remoteStreamRefs.current[peerId];
                          const hasAttachedStream = Boolean(video?.srcObject instanceof MediaStream);
                          return (
                            <div key={peerId} className="rounded-xl border border-slate-700 bg-slate-900 p-2">
                              <p className="mb-1 truncate font-bold text-white">{participantNames[peerId] || peerId} · {diagnostic?.status === 'connected' ? 'Terhubung' : diagnostic?.status === 'disconnected' ? 'Terputus' : diagnostic?.status === 'retrying' ? 'Mencoba lagi' : 'Menghubungkan'}</p>
                              <p>connection: {diagnostic?.connectionState || '—'} · ICE: {diagnostic?.iceConnectionState || '—'} · signaling: {diagnostic?.signalingState || '—'}</p>
                              <p>Track lokal sebelum offer: {diagnostic?.localVideoTrackCount ?? 0}</p>
                              <p>ontrack: {diagnostic?.remoteTrackEventCount ?? 0} event · {diagnostic?.remoteTrackKinds.join(', ') || 'belum ada track'}</p>
                              <p>Kandidat terpilih: lokal {diagnostic?.localCandidateType || '—'} / remote {diagnostic?.remoteCandidateType || '—'}</p>
                              <p>&lt;video&gt; dirender: {video ? 'ya' : 'tidak'} · srcObject terisi: {hasAttachedStream ? 'ya' : 'tidak'}</p>
                            </div>
                          );
                        })}
                        {participants.length <= 1 && <p className="text-slate-300">Belum ada peserta lain di room ini.</p>}
                      </div>
                    </section>
                  )}
               </motion.div>

               <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                {room.status === 'completed' && room.finalLayoutUrl ? (
                  <Card className="glass-panel p-8 border-[#eaded8] flex flex-col items-center">
                    <h3 className="text-xl font-black uppercase text-[#1f1c1a] mb-6">Final Result</h3>
                    <img src={room.finalLayoutUrl} alt="Final Photobooth Result" className="room-final-layout-image rounded-2xl shadow-2xl mb-6 w-full" />
                    {isHost && (
                      <Button 
                        variant="secondary"
                        className="w-full h-14 border border-[#eaded8] bg-[#fffaf8] text-[#1f1c1a] rounded-2xl font-black uppercase tracking-widest mb-3"
                        onClick={openAdjustPreview}
                      >
                        Adjust Preview
                      </Button>
                    )}
                    <Button 
                      className="w-full h-14 bg-primary text-white rounded-2xl font-black uppercase tracking-widest"
                      onClick={() => window.open(room.finalLayoutUrl, '_blank')}
                    >
                      Download Result
                    </Button>
                  </Card>
                ) : (
                  <Card className="glass-panel p-8 border-[#eaded8] group hover:bg-[#fff9f7] transition-all duration-500">
                     <h3 className="text-xs font-black uppercase tracking-[0.2em] text-[#5d4d49] mb-6">Host Controls</h3>
                     {isHost ? (
                        <div className="space-y-4 bg-[#fffaf8] p-4 rounded-3xl border border-[#eaded8]">
                           <p className="text-[#5d4d49] text-sm font-medium">Ready to trigger the photobooth? The shared countdown starts in 10 seconds so everyone can prepare their camera.</p>
                           <Button 
                              onClick={startCountdown} 
                              disabled={room.status !== 'waiting'}
                              className="w-full h-14 bg-white text-[#1f1c1a] hover:bg-[#fff1f5] rounded-2xl font-black uppercase tracking-widest text-xs group border border-[#eaded8]"
                            >
                             <Play className="h-4 w-4 mr-2 fill-current group-hover:scale-110 transition-transform" />
                             Start Photobooth
                           </Button>
                           <Button 
                              variant="destructive"
                              disabled={isEnding || isLeaving}
                              onClick={async () => {
                                 setIsEnding(true);
                                 try {
                                   await updateDoc(doc(db, 'rooms', roomId), {
                                     status: 'ended',
                                     lastActivity: serverTimestamp(),
                                   });
                                   await leaveCurrentRoom();
                                 } catch (error) {
                                   handleFirestoreError(error, OperationType.UPDATE, `rooms/${roomId}`);
                                   setFirestoreNotice('Room gagal diakhiri. Periksa koneksi Firestore, lalu coba lagi.');
                                   setIsEnding(false);
                                 }
                              }}
                              className="w-full"
                           >
                             {isEnding ? 'Ending session…' : 'End Session'}
                           </Button>
                        </div>
                     ) : (
                        <div className="py-4 flex flex-col items-center text-center">
                           <AlertCircle className="h-8 w-8 text-[#6d5d57] mb-4" />
                           <p className="text-[#4b413d] text-xs font-bold uppercase tracking-widest">{room.finalLayoutUrl ? 'Final preview is ready' : 'Wait for Host to Start'}</p>
                        </div>
                     )}
                  </Card>
                )}

                  <Card className="glass-panel p-8 border-[#eaded8] flex flex-col items-center justify-center text-center">
                     <Users className="h-8 w-8 text-primary mb-4" />
                     <h4 className="font-black uppercase tracking-tighter text-xl leading-none text-[#1f1c1a]">Participants</h4>
                     <p className="text-[10px] font-black text-[#5d4d49] tracking-widest uppercase mt-2 mb-6">
                       {participants.length} / {room.maxParticipants} Joined
                     </p>
                     {participants.length < (room.maxParticipants || 4) && (
                       <p className="text-xs text-zinc-400">Waiting for { (room.maxParticipants || 4) - participants.length } more participant(s)...</p>
                     )}
                     
                     <div className="flex flex-col gap-4 mt-6 w-full">
                       <div className="bg-[#fff8f6] p-4 rounded-2xl border border-[#eaded8] text-center">
                         <span className="text-xs text-[#5d4d49] block mb-1">ROOM CODE</span>
                         <span className="break-all text-2xl font-black tracking-widest text-[#1f1c1a]">{roomId}</span>
                       </div>
                       <div className="bg-[#fff8f6] p-4 rounded-2xl border border-[#eaded8] text-center">
                         <span className="text-xs text-[#5d4d49] block mb-1">FRAME SLOTS</span>
                         <span className="text-xl font-black tracking-widest text-[#1f1c1a]">{template.slots.length} slots</span>
                       </div>
                       <Button 
                         variant="secondary" 
                         className="w-full text-xs font-black uppercase tracking-widest border border-[#eaded8] bg-[#fffaf8] text-[#1f1c1a]"
                         onClick={() => {
                           navigator.clipboard.writeText(window.location.href);
                           alert('Room link copied to clipboard!');
                         }}
                       >
                         <LinkIcon className="h-4 w-4 mr-2" /> Copy Link
                       </Button>
                     </div>
                     
                     <div className="mt-8 bg-[#fffaf8] p-4 rounded-[2rem] shadow-xl relative group cursor-pointer border border-[#eaded8]">
                        <QRCodeSVG value={window.location.href} size={150} />
                        <div className="absolute inset-0 bg-primary/10 opacity-0 group-hover:opacity-100 transition-opacity rounded-[2rem] flex items-center justify-center">
                           <LinkIcon className="h-8 w-8 text-primary animate-pulse" />
                        </div>
                     </div>
                  </Card>
               </div>
            </div>

            {/* Sidebar: Participants & Social */}
            <div className="lg:col-span-4 space-y-10">
               <div className="space-y-6">
                  <h3 className="text-xs font-black uppercase tracking-[0.2em] text-[#5d4d49] flex items-center gap-3">
                     <div className="h-[1px] flex-1 bg-[#eaded8]" />
                     Participants
                     <div className="h-[1px] flex-1 bg-[#eaded8]" />
                  </h3>
                  
                  <div className="space-y-4 bg-[#fffaf8] p-4 rounded-3xl border border-[#eaded8]">
                    {room.participants.map((pId) => (
                      <motion.div 
                        initial={{ x: 20, opacity: 0 }}
                        animate={{ x: 0, opacity: 1 }}
                        key={pId} 
                        className="glass-panel p-5 flex items-center justify-between group transition-all hover:bg-[#fff8f5] rounded-3xl"
                      >
                         <div className="flex items-center gap-4">
                           <div className={cn(
                              "h-3 w-3 rounded-full",
                              pId === userId ? "bg-[#d94d77] shadow-[0_0_15px_rgba(217,77,119,0.35)]" : "bg-[#8a6f68] shadow-[0_0_10px_rgba(138,111,104,0.25)]"
                           )} />
                           <div>
                              <span className="text-sm font-black italic uppercase tracking-tight block text-[#1f1c1a]">
                                 {pId === userId ? "You" : participantNames[pId]}
                              </span>
                              {pId === userId && <span className="text-[8px] font-black uppercase tracking-widest text-primary">Studio Host</span>}
                              {isHost && pId !== userId && (
                                <Button 
                                  variant="destructive" 
                                  size="sm"
                                  className="h-6 text-[8px] font-black uppercase tracking-widest mt-1"
                                  onClick={async () => {
                                    const roomRef = doc(db, 'rooms', roomId);
                                    const updatedParticipants = room.participants.filter(pid => pid !== pId);
                                    const updatedParticipantNames = { ...room.participantNames };
                                    const updatedPresence = { ...(room.presence || {}) };
                                    const updatedParticipantUids = { ...(room.participantUids || {}) };
                                    delete updatedParticipantNames[pId];
                                    delete updatedPresence[pId];
                                    delete updatedParticipantUids[pId];
                                    
                                    await updateDoc(roomRef, {
                                      participants: updatedParticipants,
                                      participantNames: updatedParticipantNames,
                                      presence: updatedPresence,
                                      participantUids: updatedParticipantUids,
                                    });
                                  }}
                                >
                                  Kick
                                </Button>
                              )}
                           </div>
                         </div>
                         {room.capturedPhotos?.[pId] ? (
                            <div className="flex items-center gap-2">
                               <span className="text-[9px] font-black uppercase tracking-widest text-emerald-600">Ready</span>
                               <div className="h-10 w-7 bg-[#efe3df] rounded-md border border-[#eaded8] overflow-hidden shadow-lg rotate-3 group-hover:rotate-0 transition-transform">
                                  <img src={Array.isArray(room.capturedPhotos[pId]) ? room.capturedPhotos[pId][0] : room.capturedPhotos[pId]} alt="cap" className="w-full h-full object-cover" />
                               </div>
                            </div>
                         ) : (
                            <div className="flex items-center gap-2 opacity-60">
                               <div className="h-1 w-1 bg-[#8a6f68] rounded-full animate-ping" />
                               <span className="text-[9px] font-black uppercase tracking-widest text-[#5d4d49] tracking-tighter">Waiting</span>
                            </div>
                         )}
                      </motion.div>
                    ))}
                  </div>
               </div>

                <Card className="glass-panel p-8 bg-[#fff7f7] border-[#eaded8] rounded-[2rem] relative overflow-hidden">
                  <div className="absolute -top-10 -right-10 h-32 w-32 bg-primary/20 blur-[60px] rounded-full" />
                  <LayoutTemplate className="h-6 w-6 text-primary mb-4" />
                  <h4 className="text-lg font-black uppercase italic tracking-tighter mb-2 text-[#1f1c1a]">Selected Frame</h4>
                  <img src={template.frameImageUrl} alt="Frame Layout" className="w-full h-auto rounded-xl border border-[#eaded8]" />
               </Card>

               <Card className="glass-panel p-8 bg-[#fff7f7] border-[#eaded8] rounded-[2rem] relative overflow-hidden">
                  <div className="absolute -top-10 -right-10 h-32 w-32 bg-primary/20 blur-[60px] rounded-full" />
                  <Sparkles className="h-6 w-6 text-primary mb-4" />
                  <h4 className="text-lg font-black uppercase italic tracking-tighter mb-2 text-[#1f1c1a]">College Project Mode</h4>
                  <p className="text-[#5d4d49] text-xs font-medium leading-relaxed">
                    This session is being recorded as a premium digital asset. Your photos will be processed with specialized filters after capture.
                  </p>
               </Card>
            </div>
         </div>
      </main>
    </div>
  );
}
