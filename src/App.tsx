import React, { useState, useEffect, useRef, useCallback, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CameraView } from '@/components/CameraView';
import { PhotoEditor } from '@/components/PhotoEditor';
import { VirtualRoom } from '@/components/VirtualRoom';
import { Camera, LogOut, RefreshCw } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { db, ensureSignedIn, getOrCreateGuestId } from '@/lib/firebase';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Template } from '@/types';
import { Home } from '@/components/Home';
import { RoomSetup } from '@/components/RoomSetup';
import { AdminPanel } from '@/components/AdminPanel';
import { useTemplates } from '@/hooks/useTemplates';
import { useEditorContent } from '@/hooks/useEditorContent';
import { BackButton } from '@/components/BackButton';
import { AdminLoginDialog } from '@/components/AdminLoginDialog';
import { signOutAdmin, useAdminSession } from '@/lib/auth';

type AppState = 'home' | 'session-type' | 'layout-select' | 'filter-select' | 'camera' | 'post-capture-preview' | 'editor' | 'room' | 'join-room' | 'template-select' | 'preview-template' | 'setup-room' | 'admin';

function generateRoomId() {
  const randomBytes = new Uint32Array(2);
  if (globalThis.crypto && 'getRandomValues' in globalThis.crypto) {
    globalThis.crypto.getRandomValues(randomBytes);
    return `${Date.now().toString(36).slice(-4).toUpperCase()}${Array.from(randomBytes)
      .map((value) => value.toString(36).padStart(3, '0').toUpperCase())
      .join('')}`.slice(0, 10);
  }

  return `${Date.now().toString(36).slice(-4).toUpperCase()}${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
}

async function generateUniqueRoomId() {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const roomId = generateRoomId();
    const existingRoom = await getDoc(doc(db, 'rooms', roomId));

    if (!existingRoom.exists()) {
      return roomId;
    }
  }

  throw new Error('Failed to generate a unique room ID. Please try again.');
}

type AppErrorBoundaryProps = { children: ReactNode };
type AppErrorBoundaryState = { hasError: boolean };

class AppErrorBoundary extends React.Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-app flex items-center justify-center bg-background px-6 py-12 text-center">
          <div className="max-w-md rounded-[2rem] border border-[#eaded8] bg-white p-8 shadow-xl">
            <p className="text-[10px] font-black uppercase tracking-[0.25em] text-[#a6425d]">ROOM ERROR</p>
            <h2 className="mt-4 text-2xl font-black tracking-tight text-[#1f1c1a]">Room gagal dimuat</h2>
            <p className="mt-3 text-sm text-[#5d4d49]">Halaman room sedang error. Coba refresh dan buat room baru.</p>
            <button
              className="mt-6 h-12 rounded-full bg-primary px-6 font-black uppercase tracking-widest text-white"
              onClick={() => window.location.reload()}
            >
              Refresh
            </button>
          </div>
        </div>
      );
    }

    const { children } = (this as unknown as { props: AppErrorBoundaryProps }).props;
    return children;
  }
}

export default function App() {
  const { templates, getTemplateById: findTemplate, error: templateError, loading: templatesLoading, refreshTemplates } = useTemplates();
  const { photoEffects, stickers, errors: assetErrors } = useEditorContent();
  const { isAdmin, loading: adminLoading, user: adminUser } = useAdminSession();
  const startsAtAdmin = window.location.pathname === '/admin' || window.location.hash === '#admin';
  const [state, setState] = useState<AppState>(startsAtAdmin ? 'admin' : 'home');
  const stateRef = useRef(state);
  const currentRoomIdRef = useRef('');
  const backHandlerRef = useRef<(() => void) | null>(null);
  const bypassNextPopGuard = useRef(false);
  const adminTaps = useRef<number[]>([]);
  const longPressTimer = useRef<number | null>(null);
  const longPressTriggered = useRef(false);
  const [showCameraBackConfirm, setShowCameraBackConfirm] = useState(false);
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const [sessionType, setSessionType] = useState<'solo' | 'party' | null>(null);
  const [selectedLayout, setSelectedLayout] = useState<number>(4);
  const [selectedFilter, setSelectedFilter] = useState<string>('Normal');
  const [capturedPhotos, setCapturedPhotos] = useState<string[]>([]);
  const initialTemplate = findTemplate('duo-frame') ?? templates[0];
  const [selectedTemplate, setSelectedTemplate] = useState<Template>(initialTemplate);
  const [roomSetup, setRoomSetup] = useState({ maxParticipants: 2, photoCount: initialTemplate.slots.length, templateId: initialTemplate.id });
  const [currentRoomId, setCurrentRoomId] = useState<string>('');
  const [joinRoomCode, setJoinRoomCode] = useState<string>('');
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);
  const [roomError, setRoomError] = useState('');
  const [adminActionError, setAdminActionError] = useState('');

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    currentRoomIdRef.current = currentRoomId;
  }, [currentRoomId]);

  useEffect(() => {
    if (state !== 'admin' || adminLoading) return;
    setShowAdminLogin(!isAdmin);
  }, [adminLoading, isAdmin, state]);

  const registerBackHandler = useCallback((handler: () => void) => {
    backHandlerRef.current = handler;
    return () => {
      if (backHandlerRef.current === handler) backHandlerRef.current = null;
    };
  }, []);

  const leaveHistoryState = useCallback(() => {
    bypassNextPopGuard.current = true;
    window.history.back();
  }, []);

  const requestBack = useCallback(() => {
    const currentState = stateRef.current;
    if (currentState === 'camera') {
      setShowCameraBackConfirm(true);
      return;
    }
    if ((currentState === 'editor' || currentState === 'room') && backHandlerRef.current) {
      backHandlerRef.current();
      return;
    }
    window.history.back();
  }, []);

  const exitRoom = useCallback(() => {
    window.history.replaceState({ photobooxState: 'home' }, '', '/');
    currentRoomIdRef.current = '';
    setCurrentRoomId('');
    stateRef.current = 'home';
    setState('home');
  }, []);

  useEffect(() => {
    const isAdminRoute = () => window.location.pathname === '/admin' || window.location.hash === '#admin';
    const applyHistoryState = (historyState: unknown) => {
      if (isAdminRoute()) {
        currentRoomIdRef.current = '';
        setCurrentRoomId('');
        stateRef.current = 'admin';
        setState('admin');
        return;
      }

      const match = window.location.pathname.match(/^\/room\/([^/?#]+)/);
      const roomId = match ? match[1] : '';
      if (roomId) {
        currentRoomIdRef.current = roomId;
        setCurrentRoomId(roomId);
        stateRef.current = 'room';
        setState('room');
        return;
      }

      currentRoomIdRef.current = '';
      setCurrentRoomId('');
      const nextState = (historyState as { photobooxState?: AppState } | null)?.photobooxState;
      const targetState = nextState && nextState !== 'room' ? nextState : 'home';
      stateRef.current = targetState;
      setState(targetState);
    };

    const syncRoomRoute = (event: PopStateEvent) => {
      if (bypassNextPopGuard.current) {
        bypassNextPopGuard.current = false;
        applyHistoryState(event.state);
        return;
      }

      if (isAdminRoute()) {
        applyHistoryState(event.state);
        return;
      }

      const match = window.location.pathname.match(/^\/room\/([^/?#]+)/);
      if (match) {
        applyHistoryState(event.state);
        return;
      }

      const currentState = stateRef.current;
      if (currentState === 'room' && backHandlerRef.current) {
        const roomId = currentRoomIdRef.current;
        window.history.pushState({ photobooxState: 'room', roomId }, '', `/room/${roomId}`);
        backHandlerRef.current();
        return;
      }
      if (currentState === 'camera') {
        window.history.pushState({ photobooxState: 'camera' }, '', '/');
        setShowCameraBackConfirm(true);
        return;
      }
      if (currentState === 'editor') {
        window.history.pushState({ photobooxState: 'editor' }, '', '/');
        backHandlerRef.current?.();
        return;
      }

      applyHistoryState(event.state);
    };

    const syncHashRoute = () => applyHistoryState(window.history.state);
    const match = window.location.pathname.match(/^\/room\/([^/?#]+)/);
    if (isAdminRoute()) {
      window.history.replaceState({ photobooxState: 'admin' }, '', window.location.href);
      stateRef.current = 'admin';
      setState('admin');
    } else if (match) {
      const roomId = match[1];
      if ((window.history.state as { photobooxState?: AppState } | null)?.photobooxState !== 'room') {
        const path = window.location.pathname;
        window.history.replaceState({ photobooxState: 'home' }, '', '/');
        window.history.pushState({ photobooxState: 'room', roomId }, '', path);
      }
      currentRoomIdRef.current = roomId;
      setCurrentRoomId(roomId);
      stateRef.current = 'room';
      setState('room');
    } else {
      window.history.replaceState({ photobooxState: 'home' }, '', '/');
      stateRef.current = 'home';
    }
    window.addEventListener('popstate', syncRoomRoute);
    window.addEventListener('hashchange', syncHashRoute);

    return () => {
      window.removeEventListener('popstate', syncRoomRoute);
      window.removeEventListener('hashchange', syncHashRoute);
    };
  }, []);

  useEffect(() => {
    if (!templates.length) return;
    const setupTemplate = findTemplate(roomSetup.templateId);
    if (!setupTemplate) {
      const firstTemplate = templates[0];
      setRoomSetup(current => ({ ...current, templateId: firstTemplate.id, photoCount: firstTemplate.slots.length }));
    } else {
      setRoomSetup(current => current.photoCount === setupTemplate.slots.length
        ? current
        : { ...current, photoCount: setupTemplate.slots.length });
    }

    const currentTemplate = findTemplate(selectedTemplate.id);
    if (currentTemplate && currentTemplate !== selectedTemplate) setSelectedTemplate(currentTemplate);
    else if (!currentTemplate) setSelectedTemplate(templates[0]);
  }, [findTemplate, roomSetup.templateId, selectedTemplate, templates]);

  const createRoom = async (setup: { maxParticipants: number, photoCount: number, templateId: string }) => {
    if (isCreatingRoom) return;
    setRoomError('');

    setIsCreatingRoom(true);
    try {
      const authUser = await ensureSignedIn();
      const guestId = getOrCreateGuestId();
      const roomId = await generateUniqueRoomId();
      await setDoc(doc(db, 'rooms', roomId), {
        name: 'Guest Party',
        hostId: guestId,
        status: 'waiting',
        currentTemplateId: setup.templateId,
        participants: [guestId],
        participantNames: {
          [guestId]: 'You'
        },
        participantUids: {
          [guestId]: authUser.uid,
        },
        createdAt: serverTimestamp(),
        lastActivity: serverTimestamp(),
        capturedPhotos: {},
        presence: {
          [guestId]: serverTimestamp(),
        },
        maxParticipants: setup.maxParticipants,
        photoCount: setup.photoCount,
      });

      setCurrentRoomId(roomId);
      currentRoomIdRef.current = roomId;
      window.history.pushState({ photobooxState: 'room', roomId }, '', '/room/' + roomId);
      stateRef.current = 'room';
      setState('room');
    } catch (error) {
      console.error('Error creating room:', error);
      const code = error instanceof Error && 'code' in error
        ? String((error as { code?: string }).code)
        : '';
      const message = code === 'auth/operation-not-allowed'
        ? 'Login guest belum aktif. Aktifkan Anonymous Authentication di Firebase Console.'
        : code === 'permission-denied'
          ? 'Tidak punya izin membuat room. Pastikan pengguna sudah login sebagai guest dan Firestore Rules terbaru sudah dipublikasikan.'
          : code
            ? `Room gagal dibuat (${code}). Periksa konfigurasi Firebase dan coba lagi.`
            : 'Room belum berhasil dibuat. Periksa koneksi, lalu coba lagi.';
      setRoomError(message);
    } finally {
      setIsCreatingRoom(false);
    }
  };

  const navigateTo = (newState: AppState) => {
    window.history.pushState({ photobooxState: newState }, '', newState === 'admin' ? '/admin' : '/');
    if (newState === 'home' || newState === 'admin' || newState === 'template-select') {
      setCurrentRoomId('');
      currentRoomIdRef.current = '';
      setJoinRoomCode('');
    }
    stateRef.current = newState;
    setState(newState);
  };

  const revealAdminPortal = () => {
    adminTaps.current = [];
    if (window.location.pathname !== '/admin') {
      window.history.pushState({ photobooxState: 'admin' }, '', '/admin');
    }
    stateRef.current = 'admin';
    setState('admin');
    setShowAdminLogin(!isAdmin && !adminLoading);
  };

  const handleLogoClick = () => {
    if (longPressTriggered.current) {
      longPressTriggered.current = false;
      return;
    }
    const now = Date.now();
    adminTaps.current = [...adminTaps.current.filter((timestamp) => now - timestamp < 3000), now];
    console.debug('[Admin access] Logo tap count:', adminTaps.current.length, '/ 5');
    if (adminTaps.current.length >= 5) revealAdminPortal();
  };

  const startAdminLongPress = (pointerType: string) => {
    if (pointerType !== 'touch') return;
    if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => {
      longPressTriggered.current = true;
      revealAdminPortal();
    }, 2000);
  };

  const cancelAdminLongPress = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const handleAdminSignOut = async () => {
    setAdminActionError('');
    try {
      await signOutAdmin();
      navigateTo('home');
    } catch (error) {
      console.error('[Admin auth] Gagal keluar:', error);
      setAdminActionError(error instanceof Error ? error.message : 'Gagal keluar dari akun admin.');
    }
  };


  return (
    <div className="min-h-app bg-background text-foreground font-sans selection:bg-primary selection:text-white">
      {/* Header */}
      <header className="sticky top-0 z-50 bg-background/95 backdrop-blur-md border-b border-[#e8ded7]" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="max-w-[1168px] mx-auto px-3 sm:px-6 py-4 flex items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-4">
            {state !== 'home' && state !== 'editor' && state !== 'admin' && <BackButton onClick={requestBack} />}
            <button type="button" aria-label="Photoboox" onClick={handleLogoClick}
              onPointerDown={(event) => startAdminLongPress(event.pointerType)}
              onPointerUp={cancelAdminLongPress} onPointerCancel={cancelAdminLongPress}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border-0 bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#a6425d]">
              <span className="bg-[#a6425d] p-2 rounded-xl"><Camera className="h-5 w-5 text-white" /></span>
              <span className="text-2xl font-semibold tracking-tighter">photoboox<span className="text-[#a6425d]">.</span></span>
            </button>
          </div>
          <span className="hidden md:block text-[10px] tracking-[0.2em] text-[#9b8b80]">CAPTURE THE GOOD STUFF</span>
          
          <div className="flex items-center gap-4">
            {isAdmin && <details className="relative">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-full border border-[#eaded8] bg-white/90 px-3 text-xs font-semibold text-[#a6425d] shadow-sm focus-visible:outline-2 focus-visible:outline-[#a6425d]">
                <span className="h-2 w-2 rounded-full bg-emerald-500" /> Admin
              </summary>
              <div className="absolute right-0 top-full z-[70] mt-2 w-52 rounded-xl border border-[#eaded8] bg-white p-2 shadow-xl">
                {adminUser?.email && <p className="truncate px-3 py-2 text-xs text-[#82756e]">{adminUser.email}</p>}
                <button type="button" onClick={() => navigateTo('admin')} className="min-h-11 w-full rounded-lg px-3 text-left text-sm hover:bg-[#fff2f5]">Panel Admin</button>
                <button type="button" onClick={() => void handleAdminSignOut()} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm text-red-700 hover:bg-red-50"><LogOut size={15} /> Keluar</button>
              </div>
            </details>}
          </div>
        </div>
      </header>

      <main className={`app-main max-w-7xl mx-auto px-3 sm:px-6 ${state === 'home' ? 'pt-5' : 'py-12'}`}>
        {adminActionError && <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800" role="alert">{adminActionError}</p>}
        {(assetErrors.length > 0 || templateError) && state !== 'admin' && <div role="status" className="mb-6 break-words rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Sebagian konten online gagal dimuat. Konten bawaan tetap bisa dipakai. {[...assetErrors, ...(templateError ? [templateError] : [])].join(' · ')}</div>}
        <AnimatePresence mode="wait">
          {state === 'admin' && adminLoading && (
            <div className="flex min-h-48 items-center justify-center gap-3 text-sm text-[#82756e]" role="status">
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#a6425d] border-r-transparent" /> Memeriksa sesi admin…
            </div>
          )}
          {state === 'admin' && isAdmin && (
            <motion.div key="admin" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <AdminPanel onBack={() => navigateTo('home')} />
            </motion.div>
          )}
          {state === 'home' && (
            <motion.div
              key="home"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="space-y-16"
            >
              <Home onSolo={() => navigateTo('template-select')} onCreateRoom={() => navigateTo('setup-room')} onJoinRoom={() => navigateTo('join-room')} />
            </motion.div>
          )}

          {state === 'setup-room' && (
            <motion.div key="setup-room" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <RoomSetup value={roomSetup} onChange={setRoomSetup} onCreate={() => void createRoom(roomSetup)} busy={isCreatingRoom} error={roomError} templates={templates} templatesLoading={templatesLoading} onReloadTemplates={() => void refreshTemplates()} />
            </motion.div>
          )}

          {state === 'join-room' && (
            <motion.div
              key="join-room"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 1.05 }}
              className="w-full max-w-lg mx-auto space-y-6 sm:space-y-8 p-5 sm:p-10 glass-panel rounded-3xl sm:rounded-[3rem]"
            >
               <div className="space-y-3 text-center">
                 <p className="text-[10px] tracking-[0.2em] text-[#a6425d]">JOIN THE PARTY</p>
                 <h2 className="text-3xl font-black italic tracking-tighter uppercase">Join Room</h2>
                 <p className="text-sm text-[#82756e]">Masukkan kode dari host atau buka link dari QR yang dibagikan.</p>
               </div>
               <div className="rounded-2xl border border-[#e8ded7] bg-[#fff6f4] p-4 text-center">
                 <p className="text-[10px] tracking-[0.2em] text-[#a6425d]">NO LOGIN REQUIRED</p>
                 <p className="mt-2 text-sm text-[#5c4d49]">Kamu bisa langsung ikut tanpa akun. Cukup paste kode room dan mulai.</p>
               </div>
               <Input 
                 placeholder="Enter Room Code (e.g. ABCD1234)" 
                 value={joinRoomCode}
                 onChange={(e) => setJoinRoomCode(e.target.value.toUpperCase())}
                 className="h-14 bg-white/5 border-white/10 rounded-2xl text-center text-lg font-bold"
               />
               <Button onClick={() => {
                 const joinedRoomId = joinRoomCode.trim().toUpperCase();
                 if (joinedRoomId) {
                   setCurrentRoomId(joinedRoomId);
                   currentRoomIdRef.current = joinedRoomId;
                   setJoinRoomCode(joinedRoomId);
                   window.history.pushState({ photobooxState: 'room', roomId: joinedRoomId }, '', '/room/' + joinedRoomId);
                   stateRef.current = 'room';
                   setState('room');
                 }
               }} className="w-full h-14 bg-primary text-white rounded-2xl font-black uppercase">Join</Button>
            </motion.div>
          )}

          {state === 'template-select' && (
            <motion.div
              key="template-select"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="space-y-12"
            >
               <div className="text-center space-y-3"><p className="text-xs tracking-[.25em] text-[#a6425d]">MAKE IT YOURS</p><h2 className="text-4xl font-semibold tracking-tight">Pilih frame favoritmu</h2><p className="text-sm text-[#82756e]">Empat pose, satu cerita. Pilih bingkai untuk kenanganmu.</p><button type="button" onClick={() => void refreshTemplates()} disabled={templatesLoading} className="mx-auto inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#e6dbd1] bg-white px-4 text-sm text-[#6f5c53] disabled:opacity-60"><RefreshCw size={16} className={templatesLoading ? 'animate-spin' : ''} />{templatesLoading ? 'Memuat…' : 'Muat ulang'}</button></div>
               <div className="template-grid">
                  {templates.map((template) => (
                    <button
                      key={template.id}
                      className="template-card group cursor-pointer space-y-3 sm:space-y-4 rounded-2xl focus-visible:outline-2 focus-visible:outline-[#a6425d]"
                      onClick={() => {
                        setSelectedTemplate(template);
                        navigateTo('preview-template');
                      }}
                    >
                      <div className="template-art bg-[#eee7df] rounded-2xl p-3 sm:p-5 border border-[#e6dbd1] group-hover:border-[#a6425d] transition-colors" style={{ aspectRatio: `${template.width} / ${template.height}` }}><img src={template.thumbnailUrl} alt={`Preview frame ${template.name}`} className="h-full w-full object-contain shadow-lg group-hover:-translate-y-1 transition-transform" /></div>
                      <div className="text-center">
                        <p className="font-bold">{template.name}</p>
                        <p className="text-xs text-muted-foreground">{template.slots.length} foto · {template.category}</p>
                      </div>
                    </button>
                  ))}
               </div>
            </motion.div>
          )}

          {state === 'preview-template' && (
            <motion.div
              key="preview-template"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="max-w-md mx-auto items-center justify-center space-y-8"
            >
               <div className="text-center space-y-3"><h2 className="text-2xl font-semibold">{selectedTemplate.name}</h2><p className="text-sm text-[#82756e]">{selectedTemplate.slots.length} foto · {selectedTemplate.width} × {selectedTemplate.height} piksel</p></div>
               <img src={selectedTemplate.thumbnailUrl} alt="Preview frame dengan area foto" className="template-preview-image mx-auto shadow-xl" />
               <Button className="w-full h-14 rounded-full font-black uppercase" onClick={() => navigateTo('camera')}>Start Session</Button>
            </motion.div>
          )}

          {state === 'camera' && (
            <motion.div
              key="camera"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 1.05 }}
              className="space-y-8"
            >
              <div className="flex items-center gap-4 max-w-[1080px] mx-auto">
                 <div><p className="text-[10px] tracking-[.2em] text-[#a6425d] mb-2">YOUR MOMENT TO SHINE</p><h2 className="text-2xl font-semibold tracking-tight">Satu pose, satu kenangan.</h2></div>
              </div>
           <CameraView 
                template={selectedTemplate} 
                onCaptureComplete={(photos) => {
                  setCapturedPhotos(photos);
                  navigateTo('editor');
                }} 
              />
            </motion.div>
          )}

          {state === 'editor' && (
            <motion.div
              key="editor"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <PhotoEditor 
                photos={capturedPhotos} 
                template={selectedTemplate}
                effects={photoEffects}
                stickers={stickers}
                onAdminLogoClick={handleLogoClick}
                onAdminLogoPointerDown={startAdminLongPress}
                onAdminLogoPointerUp={cancelAdminLongPress}
                onSave={() => {}}
                onCancel={leaveHistoryState}
                registerBackHandler={registerBackHandler}
              />
            </motion.div>
          )}

          {state === 'room' && (
            <motion.div
              key="room"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <AppErrorBoundary>
                <VirtualRoom
                  key={currentRoomId}
                  roomId={currentRoomId}
                  templates={templates}
                  templatesLoading={templatesLoading}
                  effects={photoEffects}
                  stickers={stickers}
                  onAdminLogoClick={handleLogoClick}
                  onAdminLogoPointerDown={startAdminLongPress}
                  onAdminLogoPointerUp={cancelAdminLongPress}
                  registerBackHandler={registerBackHandler}
                  onExit={exitRoom}
                  onTemplateUnavailable={() => navigateTo('template-select')}
                  onSessionComplete={(uid, photos, templateId) => {
                    setSelectedTemplate(templates.find(t => t.id === templateId) ?? templates[0]);
                    setCapturedPhotos(photos);
                  }}
                />
              </AppErrorBoundary>
            </motion.div>
          )}
        </AnimatePresence>
        {showCameraBackConfirm && (
          <div className="navigation-confirm-overlay fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4" role="presentation">
            <section className="w-full max-w-sm rounded-3xl border border-[#eaded8] bg-[#fffaf8] p-6 text-[#302a29] shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="camera-back-title">
              <h2 id="camera-back-title" className="text-xl font-bold">Keluar dari sesi foto?</h2>
              <p className="mt-3 text-sm leading-6 text-[#6d5d57]">Kembali ke preview frame. Progres foto yang belum selesai tidak akan dilanjutkan.</p>
              <div className="mt-6 flex justify-end gap-3">
                <Button variant="ghost" onClick={() => setShowCameraBackConfirm(false)}>Lanjut foto</Button>
                <Button onClick={() => { setShowCameraBackConfirm(false); leaveHistoryState(); }}>Kembali</Button>
              </div>
            </section>
          </div>
        )}
      </main>

      {showAdminLogin && !isAdmin && !adminLoading && (
        <AdminLoginDialog
          onClose={() => { setShowAdminLogin(false); navigateTo('home'); }}
          onSuccess={() => { setShowAdminLogin(false); navigateTo('admin'); }}
        />
      )}

      {/* Background Decor */}
      <div className="fixed inset-0 -z-10 pointer-events-none opacity-[0.03] overflow-clip">
        <div className="absolute top-[10%] left-[5%] w-[min(24rem,80vw)] aspect-square bg-pink-500 rounded-full blur-[120px]" />
        <div className="absolute bottom-[10%] right-[5%] w-[min(30rem,80vw)] aspect-square bg-violet-500 rounded-full blur-[150px]" />
      </div>
    </div>
  );
}
