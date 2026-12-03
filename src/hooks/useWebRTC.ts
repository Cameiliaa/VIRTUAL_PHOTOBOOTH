import { useCallback, useEffect, useRef, useState } from 'react';
import { addDoc, collection, deleteDoc, doc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { db, ensureSignedIn } from '@/lib/firebase';

const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
];

function parseUrls(value?: string) {
  return value?.split(',').map((url) => url.trim()).filter(Boolean) || [];
}

function makeIceServers(): RTCIceServer[] {
  const stunUrls = [...new Set([...parseUrls(import.meta.env.VITE_STUN_URLS), ...DEFAULT_STUN_URLS])];
  const turnUrls = parseUrls(import.meta.env.VITE_TURN_URLS);
  const iceServers: RTCIceServer[] = stunUrls.map((urls) => ({ urls }));
  const username = import.meta.env.VITE_TURN_USERNAME;
  const credential = import.meta.env.VITE_TURN_CREDENTIAL;

  if (turnUrls.length > 0 && username && credential) {
    iceServers.push({ urls: turnUrls, username, credential });
  } else if (turnUrls.length > 0) {
    console.warn('[WebRTC] TURN URLs are configured without both username and credential.');
  } else {
    console.warn('[WebRTC] No TURN server configured. Calls may fail across restrictive networks.');
  }

  return iceServers;
}

const ICE_SERVERS = makeIceServers();
const ICE_CONFIGURATION: RTCConfiguration = { iceServers: ICE_SERVERS };
const TURN_CONFIGURED = ICE_SERVERS.some((server) =>
  (Array.isArray(server.urls) ? server.urls : [server.urls]).some((url) => url.startsWith('turn:') || url.startsWith('turns:')),
);

type SignalType = 'offer' | 'answer' | 'candidate';
type SignalPayload = {
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  peerSessionId?: string | null;
  restartIceRequest?: boolean;
};
type SignalMessage = {
  from?: string;
  to?: string;
  type?: SignalType;
  sessionId?: string;
  payload?: SignalPayload;
  createdAt?: { toMillis?: () => number } | null;
};
type PendingCandidate = {
  sessionId: string;
  candidate: RTCIceCandidateInit;
};
type PeerContext = {
  peerId: string;
  pc: RTCPeerConnection;
  sender: RTCRtpSender | null;
  localVideoTrackCount: number;
  remoteTrackEventCount: number;
  remoteTrackKinds: string[];
  localCandidateType: string | null;
  remoteCandidateType: string | null;
  remoteVideoRendered: boolean;
  remoteSrcObjectAttached: boolean;
  sessionId: string;
  remoteSessionId: string | null;
  remoteSessionCreatedAt: number;
  remoteUfrags: Set<string>;
  createdAt: number;
  polite: boolean;
  offerer: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  lastRemoteOfferSdp: string | null;
  pendingCandidates: PendingCandidate[];
  restartAttempted: boolean;
  disconnectedTimer: number | null;
  recoveryTimer: number | null;
  statsRetryTimer: number | null;
  statsLogged: boolean;
  closed: boolean;
};

export type PeerDiagnosticState = {
  status: 'connecting' | 'connected' | 'disconnected' | 'retrying';
  route: 'direct' | 'relay' | 'unknown';
  connectionState: RTCPeerConnectionState;
  iceConnectionState: RTCIceConnectionState;
  signalingState: RTCSignalingState;
  localVideoTrackCount: number;
  remoteTrackEventCount: number;
  remoteTrackCount: number;
  remoteTrackKinds: string[];
  localCandidateType: string | null;
  remoteCandidateType: string | null;
  videoElementRendered: boolean;
  srcObjectAttached: boolean;
};

const RESTART_AFTER_DISCONNECTED_MS = 4_000;
const RECREATE_AFTER_FAILED_RESTART_MS = 8_000;
const MAX_VIDEO_BITRATE = 600_000;

function createSessionId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function messageCreatedAt(message: SignalMessage) {
  return typeof message.createdAt?.toMillis === 'function' ? message.createdAt.toMillis() : 0;
}

function getIceUfrags(sdp?: string) {
  return new Set(
    [...(sdp || '').matchAll(/^a=ice-ufrag:(.+)$/gm)]
      .map((match) => match[1].trim())
      .filter(Boolean),
  );
}

function getCandidateUfrag(candidate: RTCIceCandidateInit) {
  if (candidate.usernameFragment) return candidate.usernameFragment;
  return candidate.candidate?.match(/(?:^|\s)ufrag\s+(\S+)/)?.[1];
}

function matchesRemoteUfrag(context: PeerContext, candidate: RTCIceCandidateInit) {
  const ufrag = getCandidateUfrag(candidate);
  return !ufrag || context.remoteUfrags.size === 0 || context.remoteUfrags.has(ufrag);
}

function getPeerDiagnosticState(context: PeerContext): PeerDiagnosticState {
  const { connectionState } = context.pc;
  const route = context.localCandidateType === 'relay' || context.remoteCandidateType === 'relay'
    ? 'relay'
    : context.localCandidateType && context.remoteCandidateType
      ? 'direct'
      : 'unknown';
  const status = connectionState === 'connected'
    ? 'connected'
    : connectionState === 'failed' || connectionState === 'closed'
      ? 'disconnected'
      : connectionState === 'disconnected'
        ? 'retrying'
        : 'connecting';
  if (connectionState === 'connected') {
    return {
      status,
      route,
      connectionState,
      iceConnectionState: context.pc.iceConnectionState,
      signalingState: context.pc.signalingState,
      localVideoTrackCount: context.localVideoTrackCount,
      remoteTrackEventCount: context.remoteTrackEventCount,
      remoteTrackCount: context.remoteTrackKinds.length,
      remoteTrackKinds: [...context.remoteTrackKinds],
      localCandidateType: context.localCandidateType,
      remoteCandidateType: context.remoteCandidateType,
      videoElementRendered: context.remoteVideoRendered,
      srcObjectAttached: context.remoteSrcObjectAttached,
    };
  }
  return {
    status,
    route,
    connectionState,
    iceConnectionState: context.pc.iceConnectionState,
    signalingState: context.pc.signalingState,
    localVideoTrackCount: context.localVideoTrackCount,
    remoteTrackEventCount: context.remoteTrackEventCount,
    remoteTrackCount: context.remoteTrackKinds.length,
    remoteTrackKinds: [...context.remoteTrackKinds],
    localCandidateType: context.localCandidateType,
    remoteCandidateType: context.remoteCandidateType,
    videoElementRendered: context.remoteVideoRendered,
    srcObjectAttached: context.remoteSrcObjectAttached,
  };
}

async function applyVideoSenderQuality(sender: RTCRtpSender, track: MediaStreamTrack) {
  const settings = track.getSettings();
  const scaleResolutionDownBy = Math.max(
    1,
    (settings.width || 640) / 640,
    (settings.height || 360) / 360,
  );
  const parameters = sender.getParameters();
  parameters.encodings = (parameters.encodings?.length ? parameters.encodings : [{}]).map((encoding) => ({
    ...encoding,
    maxBitrate: MAX_VIDEO_BITRATE,
    maxFramerate: 24,
    scaleResolutionDownBy,
  }));
  await sender.setParameters(parameters);
}

export function useWebRTC(
  roomId: string,
  userId: string,
  localStream: MediaStream | null,
  participants: string[],
  sessionKey: string,
  enabled: boolean,
) {
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [peerDiagnostics, setPeerDiagnostics] = useState<Record<string, PeerDiagnosticState>>({});
  const [remotePlaybackBlocked, setRemotePlaybackBlocked] = useState<Record<string, boolean>>({});
  const [pageLifecycleRevision, setPageLifecycleRevision] = useState(0);
  const peerConnections = useRef(new Map<string, PeerContext>());
  const peerCreationCounts = useRef(new Map<string, number>());
  const remoteStreamRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const remoteVideoRefCallbacks = useRef(new Map<string, (element: HTMLVideoElement | null) => void>());
  const remoteStreamsRef = useRef<Record<string, MediaStream>>({});
  const playbackAttempts = useRef(new Map<string, number>());
  const processedSignalIds = useRef(new Set<string>());
  const processingSignalIds = useRef(new Set<string>());
  const loggedSignalWriteErrors = useRef(new Set<string>());
  const signalingUnsubscribe = useRef<(() => void) | null>(null);
  const participantsRef = useRef(participants);
  const localStreamRef = useRef(localStream);
  const scopeKeyRef = useRef('');
  const getPeerRef = useRef<((peerId: string) => PeerContext | null) | null>(null);
  const processSignalRef = useRef<((message: SignalMessage) => Promise<void>) | null>(null);
  const logSelectedCandidatePairRef = useRef<((context: PeerContext) => Promise<void>) | null>(null);
  const participantsKey = participants.join('|');

  participantsRef.current = participants;
  localStreamRef.current = localStream;

  const attemptRemotePlayback = useCallback((peerId: string, video: HTMLVideoElement, stream: MediaStream) => {
    const attempt = (playbackAttempts.current.get(peerId) || 0) + 1;
    playbackAttempts.current.set(peerId, attempt);
    void video.play().then(() => {
      if (playbackAttempts.current.get(peerId) !== attempt || video.srcObject !== stream || !video.isConnected) return;
      setRemotePlaybackBlocked((previous) => ({ ...previous, [peerId]: false }));
    }).catch((error: unknown) => {
      if (playbackAttempts.current.get(peerId) !== attempt || video.srcObject !== stream || !video.isConnected) return;
      const errorName = typeof error === 'object' && error !== null && 'name' in error
        ? String(error.name)
        : '';
      if (errorName !== 'NotAllowedError' && errorName !== 'AbortError') {
        console.warn(`[WebRTC] Remote playback failed for ${peerId}:`, error);
      }
      setRemotePlaybackBlocked((previous) => ({ ...previous, [peerId]: true }));
    });
  }, []);

  const closePeer = useCallback((peerId: string, updateStreams = true) => {
    const context = peerConnections.current.get(peerId);
    if (!context) return;
    context.closed = true;
    if (context.disconnectedTimer !== null) window.clearTimeout(context.disconnectedTimer);
    if (context.recoveryTimer !== null) window.clearTimeout(context.recoveryTimer);
    if (context.statsRetryTimer !== null) window.clearTimeout(context.statsRetryTimer);
    context.pc.ontrack = null;
    context.pc.onicecandidate = null;
    context.pc.onconnectionstatechange = null;
    context.pc.oniceconnectionstatechange = null;
    context.pc.onsignalingstatechange = null;
    context.pc.onnegotiationneeded = null;
    context.pc.close();
    peerConnections.current.delete(peerId);
    remoteVideoRefCallbacks.current.delete(peerId);
    playbackAttempts.current.delete(peerId);
    if (updateStreams) {
      delete remoteStreamsRef.current[peerId];
      setRemoteStreams((previous) => {
        if (!(peerId in previous)) return previous;
        const next = { ...previous };
        delete next[peerId];
        return next;
      });
      setRemotePlaybackBlocked((previous) => {
        if (!(peerId in previous)) return previous;
        const next = { ...previous };
        delete next[peerId];
        return next;
      });
    }
    setPeerDiagnostics((previous) => {
      if (!(peerId in previous)) return previous;
      const next = { ...previous };
      delete next[peerId];
      return next;
    });
  }, []);

  const resetPeerConnections = useCallback(() => {
    for (const peerId of peerConnections.current.keys()) closePeer(peerId);
    peerConnections.current.clear();
    remoteStreamsRef.current = {};
    remoteVideoRefCallbacks.current.clear();
    setRemoteStreams({});
    setPeerDiagnostics({});
    setRemotePlaybackBlocked({});
  }, [closePeer]);

  const logPeerState = useCallback((context: PeerContext, event: string) => {
    console.info(`[WebRTC] ${event}`, {
      peer: context.peerId,
      connectionState: context.pc.connectionState,
      iceConnectionState: context.pc.iceConnectionState,
      signalingState: context.pc.signalingState,
      localVideoTracks: context.pc.getSenders().filter((sender) => sender.track?.kind === 'video').length,
      remoteTrackCount: context.remoteTrackKinds.length,
      remoteTrackKinds: [...context.remoteTrackKinds],
      localCandidateType: context.localCandidateType,
      remoteCandidateType: context.remoteCandidateType,
    });
  }, []);

  const updatePeerDiagnostic = useCallback((context: PeerContext) => {
    if (context.closed) return;
    setPeerDiagnostics((previous) => ({
      ...previous,
      [context.peerId]: getPeerDiagnosticState(context),
    }));
  }, []);

  const getRemoteVideoRef = useCallback((peerId: string) => {
    const existing = remoteVideoRefCallbacks.current.get(peerId);
    if (existing) return existing;
    const callback = (element: HTMLVideoElement | null) => {
      remoteStreamRefs.current[peerId] = element;
      const context = peerConnections.current.get(peerId);
      if (!context) return;
      context.remoteVideoRendered = Boolean(element);
      const stream = remoteStreamsRef.current[peerId];
      if (element && stream) {
        element.srcObject = stream;
        context.remoteSrcObjectAttached = element.srcObject === stream;
        attemptRemotePlayback(peerId, element, stream);
      } else {
        context.remoteSrcObjectAttached = false;
      }
      updatePeerDiagnostic(context);
    };
    remoteVideoRefCallbacks.current.set(peerId, callback);
    return callback;
  }, [attemptRemotePlayback, updatePeerDiagnostic]);

  const logSelectedCandidatePair = useCallback(async (context: PeerContext) => {
    if (context.closed || context.statsLogged) return;
    context.statsLogged = true;
    try {
      const stats = await context.pc.getStats();
      const reports = [...stats.values()];
      const transport = reports.find((report) =>
        report.type === 'transport' && report.selectedCandidatePairId,
      );
      const pair = (transport && stats.get(transport.selectedCandidatePairId))
        || reports.find((report) => report.type === 'candidate-pair' && report.selected);
      const local = pair?.localCandidateId ? stats.get(pair.localCandidateId) : undefined;
      const remote = pair?.remoteCandidateId ? stats.get(pair.remoteCandidateId) : undefined;
      if (!pair || !local || !remote) {
        context.statsLogged = false;
        if (context.statsRetryTimer === null) {
          context.statsRetryTimer = window.setTimeout(() => {
            context.statsRetryTimer = null;
            void logSelectedCandidatePairRef.current?.(context);
          }, 1_000);
        }
        return;
      }
      const localCandidateType = local?.candidateType || 'unknown';
      const remoteCandidateType = remote?.candidateType || 'unknown';
      const route = localCandidateType === 'relay' || remoteCandidateType === 'relay'
        ? 'relay'
        : localCandidateType === 'unknown' || remoteCandidateType === 'unknown'
          ? 'unknown'
          : 'direct';
      context.localCandidateType = localCandidateType === 'unknown' ? null : localCandidateType;
      context.remoteCandidateType = remoteCandidateType === 'unknown' ? null : remoteCandidateType;

      console.info('[WebRTC] Selected ICE candidate pair', {
        peer: context.peerId,
        connectionState: context.pc.connectionState,
        iceConnectionState: context.pc.iceConnectionState,
        signalingState: context.pc.signalingState,
        localCandidateType,
        remoteCandidateType,
        route,
        currentRoundTripTime: pair?.currentRoundTripTime ?? null,
        availableOutgoingBitrate: pair?.availableOutgoingBitrate ?? null,
      });
      updatePeerDiagnostic(context);
      if (!context.closed && context.pc.connectionState === 'connected') {
        setPeerDiagnostics((previous) => ({
          ...previous,
          [context.peerId]: { ...getPeerDiagnosticState(context), status: 'connected', route },
        }));
      }
    } catch (error) {
      context.statsLogged = false;
      console.warn(`[WebRTC] Could not read selected candidate pair for ${context.peerId}:`, error);
    }
  }, [updatePeerDiagnostic]);
  logSelectedCandidatePairRef.current = logSelectedCandidatePair;

  const recreatePeerConnection = useCallback((context: PeerContext) => {
    if (context.closed || peerConnections.current.get(context.peerId) !== context) return;
    console.warn(`[WebRTC] Recreating peer connection for ${context.peerId} with a new session.`);
    closePeer(context.peerId);
    const replacement = getPeerRef.current?.(context.peerId);
    if (replacement) logPeerState(replacement, 'replacement connection created');
  }, [closePeer, logPeerState]);

  const sendSignal = useCallback(async (
    context: PeerContext,
    type: SignalType,
    payload: SignalPayload,
    sessionId = context.sessionId,
  ) => {
    try {
      await ensureSignedIn();
      await addDoc(collection(db, 'rooms', roomId, 'signaling'), {
        from: userId,
        to: context.peerId,
        type,
        sessionId,
        payload,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      const logKey = `${sessionId}:${type}`;
      if (!loggedSignalWriteErrors.current.has(logKey)) {
        loggedSignalWriteErrors.current.add(logKey);
        console.error('[WebRTC] Firestore rejected signaling write', {
          roomId,
          from: userId,
          to: context.peerId,
          type,
          senderInLocalParticipants: participantsRef.current.includes(userId),
          recipientInLocalParticipants: participantsRef.current.includes(context.peerId),
          errorCode: typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown',
        }, error);
      }
      throw error;
    }
  }, [roomId, userId]);

  const makeOffer = useCallback(async (context: PeerContext, iceRestart = false) => {
    const pc = context.pc;
    if (
      context.closed ||
      !context.offerer ||
      context.makingOffer ||
      pc.signalingState !== 'stable'
    ) return;

    const localVideoTrackCount = pc.getSenders().filter((sender) => sender.track?.kind === 'video').length;
    context.localVideoTrackCount = localVideoTrackCount;
    console.info('[WebRTC] Local tracks attached before offer', {
      peer: context.peerId,
      localVideoTrackCount,
      localTrackKinds: pc.getSenders().map((sender) => sender.track?.kind).filter(Boolean),
      signalingState: pc.signalingState,
    });
    if (localVideoTrackCount === 0) {
      console.error(`[WebRTC] Skipping offer for ${context.peerId}: no local video track is attached.`);
      updatePeerDiagnostic(context);
      return;
    }

    context.makingOffer = true;
    try {
      const offer = await pc.createOffer({ offerToReceiveVideo: true, offerToReceiveAudio: false, iceRestart });
      await pc.setLocalDescription(offer);
      if (context.closed || !pc.localDescription) return;
      await sendSignal(context, 'offer', {
        description: pc.localDescription.toJSON(),
        peerSessionId: context.remoteSessionId,
      });
      logPeerState(context, 'offer sent');
    } catch (error) {
      console.error(`[WebRTC] Failed to create offer for ${context.peerId}:`, error);
    } finally {
      context.makingOffer = false;
    }
  }, [logPeerState, sendSignal, updatePeerDiagnostic]);

  const scheduleRecovery = useCallback((context: PeerContext) => {
    if (context.recoveryTimer !== null) window.clearTimeout(context.recoveryTimer);
    context.recoveryTimer = window.setTimeout(() => {
      context.recoveryTimer = null;
      if (context.closed || context.pc.connectionState === 'connected') return;
      recreatePeerConnection(context);
    }, RECREATE_AFTER_FAILED_RESTART_MS);
  }, [recreatePeerConnection]);

  const restartPeerIce = useCallback((context: PeerContext) => {
    if (context.closed || context.restartAttempted) {
      if (!context.closed) scheduleRecovery(context);
      return;
    }
    context.restartAttempted = true;
    console.warn(`[WebRTC] Restarting ICE for ${context.peerId}.`);
    context.pc.restartIce();
    if (context.offerer) {
      void makeOffer(context, true);
    } else if (context.remoteSessionId) {
      void sendSignal(context, 'candidate', {
        restartIceRequest: true,
        peerSessionId: context.remoteSessionId,
      }).catch((error) => console.error(`[WebRTC] Failed to request ICE restart from ${context.peerId}:`, error));
    }
    scheduleRecovery(context);
  }, [makeOffer, scheduleRecovery, sendSignal]);

  const getOrCreatePeerConnection = useCallback((peerId: string) => {
    const existing = peerConnections.current.get(peerId);
    if (existing && existing.pc.signalingState !== 'closed') return existing;
    if (existing) closePeer(peerId);

    const activeLocalStream = localStreamRef.current;
    const track = activeLocalStream?.getVideoTracks().find((localTrack) => localTrack.readyState === 'live');
    if (!activeLocalStream || !track) {
      console.warn(`[WebRTC] Delaying peer ${peerId}: no live local camera track is available yet.`);
      return null;
    }

    const pc = new RTCPeerConnection(ICE_CONFIGURATION);
    const creationCount = (peerCreationCounts.current.get(peerId) || 0) + 1;
    peerCreationCounts.current.set(peerId, creationCount);
    const polite = userId.localeCompare(peerId) > 0;
    const context: PeerContext = {
      peerId,
      pc,
      sender: null,
      localVideoTrackCount: 0,
      remoteTrackEventCount: 0,
      remoteTrackKinds: [],
      localCandidateType: null,
      remoteCandidateType: null,
      remoteVideoRendered: Boolean(remoteStreamRefs.current[peerId]),
      remoteSrcObjectAttached: false,
      sessionId: createSessionId(),
      remoteSessionId: null,
      remoteSessionCreatedAt: 0,
      remoteUfrags: new Set<string>(),
      createdAt: Date.now(),
      polite,
      offerer: !polite,
      makingOffer: false,
      ignoreOffer: false,
      lastRemoteOfferSdp: null,
      pendingCandidates: [],
      restartAttempted: false,
      disconnectedTimer: null,
      recoveryTimer: null,
      statsRetryTimer: null,
      statsLogged: false,
      closed: false,
    };
    peerConnections.current.set(peerId, context);
    console.info('[WebRTC] Peer connection created', {
      peer: peerId,
      countForPeer: creationCount,
      sessionId: context.sessionId,
      strictModeOrEffectReplayMayRecreateSequentially: creationCount > 1,
    });
    updatePeerDiagnostic(context);

    pc.onicecandidate = (event) => {
      if (!event.candidate || context.closed) return;
      void sendSignal(context, 'candidate', {
        candidate: event.candidate.toJSON(),
        peerSessionId: context.remoteSessionId,
      }).catch((error) => console.error(`[WebRTC] Failed to send ICE candidate to ${peerId}:`, error));
    };
    pc.ontrack = (event) => {
      if (context.closed) return;
      const remoteStream = event.streams[0] || remoteStreamsRef.current[peerId] || new MediaStream();
      context.remoteTrackEventCount++;
      context.remoteTrackKinds.push(event.track.kind);
      if (!event.streams[0] && !remoteStream.getTracks().includes(event.track)) {
        remoteStream.addTrack(event.track);
      }
      remoteStreamsRef.current[peerId] = remoteStream;
      console.info('[WebRTC] Remote track received', {
        peer: peerId,
        eventTrackCount: context.remoteTrackEventCount,
        trackKind: event.track.kind,
        trackId: event.track.id,
        streamCount: event.streams.length,
        streamTrackKinds: remoteStream.getTracks().map((track) => track.kind),
        connectionState: pc.connectionState,
        iceConnectionState: pc.iceConnectionState,
        signalingState: pc.signalingState,
      });
      setRemoteStreams((previous) => previous[peerId] === remoteStream
        ? previous
        : { ...previous, [peerId]: remoteStream });
      updatePeerDiagnostic(context);
    };
    pc.onconnectionstatechange = () => {
      logPeerState(context, 'connection state changed');
      updatePeerDiagnostic(context);
      if (pc.connectionState === 'connected') {
        if (context.disconnectedTimer !== null) window.clearTimeout(context.disconnectedTimer);
        if (context.recoveryTimer !== null) window.clearTimeout(context.recoveryTimer);
        if (context.statsRetryTimer !== null) window.clearTimeout(context.statsRetryTimer);
        context.disconnectedTimer = null;
        context.recoveryTimer = null;
        context.restartAttempted = false;
        context.statsLogged = false;
        void logSelectedCandidatePair(context);
      } else {
        context.statsLogged = false;
      }
      if (pc.connectionState === 'disconnected') {
        if (context.disconnectedTimer !== null) window.clearTimeout(context.disconnectedTimer);
        context.disconnectedTimer = window.setTimeout(() => {
          context.disconnectedTimer = null;
          if (!context.closed && pc.connectionState === 'disconnected') restartPeerIce(context);
        }, RESTART_AFTER_DISCONNECTED_MS);
      } else if (pc.connectionState === 'failed') {
        restartPeerIce(context);
      } else if (pc.connectionState === 'closed') {
        delete remoteStreamsRef.current[peerId];
        setRemoteStreams((previous) => {
          if (!(peerId in previous)) return previous;
          const next = { ...previous };
          delete next[peerId];
          return next;
        });
      }
    };
    pc.oniceconnectionstatechange = () => {
      logPeerState(context, 'ICE state changed');
      updatePeerDiagnostic(context);
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        void logSelectedCandidatePair(context);
      } else if (pc.iceConnectionState === 'failed') {
        restartPeerIce(context);
      }
    };
    pc.onsignalingstatechange = () => logPeerState(context, 'signaling state changed');
    pc.onnegotiationneeded = () => {
      if (context.offerer) void makeOffer(context);
    };

    const sender = pc.addTrack(track, activeLocalStream);
    context.sender = sender;
    context.localVideoTrackCount = pc.getSenders().filter((sender) => sender.track?.kind === 'video').length;
    console.info('[WebRTC] Raw local camera track added before offer', {
      peer: peerId,
      streamId: activeLocalStream.id,
      trackId: track.id,
      kind: track.kind,
      localVideoTrackCount: context.localVideoTrackCount,
      settings: track.getSettings(),
    });
    logPeerState(context, 'local camera track attached');
    void applyVideoSenderQuality(sender, track).catch((error) => {
      console.warn(`[WebRTC] Failed to apply video quality limits for ${peerId}:`, error);
    });
    updatePeerDiagnostic(context);

    return context;
  }, [closePeer, logPeerState, logSelectedCandidatePair, makeOffer, restartPeerIce, sendSignal, updatePeerDiagnostic, userId]);

  getPeerRef.current = getOrCreatePeerConnection;

  const applyPendingCandidates = useCallback(async (context: PeerContext) => {
    const pending = context.pendingCandidates;
    context.pendingCandidates = [];
    for (const item of pending) {
      if (
        item.sessionId !== context.remoteSessionId ||
        !matchesRemoteUfrag(context, item.candidate)
      ) continue;
      try {
        await context.pc.addIceCandidate(item.candidate);
      } catch (error) {
        console.warn(`[WebRTC] Ignored stale ICE candidate from ${context.peerId}:`, error);
      }
    }
  }, []);

  const processSignal = useCallback(async (message: SignalMessage) => {
    if (
      message.to !== userId ||
      !message.from ||
      !participantsRef.current.includes(message.from) ||
      !message.sessionId ||
      !message.type
    ) return;

    const context = getPeerRef.current?.(message.from);
    if (!context || context.closed) return;

    const { pc } = context;
    const payload = message.payload || {};
    const createdAt = messageCreatedAt(message);
    console.info(`[WebRTC] Processing ${message.type}`, {
      from: message.from,
      to: message.to,
      sessionId: message.sessionId,
      localSessionId: context.sessionId,
    });

    if (message.type === 'offer') {
      if (context.offerer || !payload.description?.sdp) return;
      if (payload.peerSessionId && payload.peerSessionId !== context.sessionId && context.remoteSessionId === message.sessionId) return;
      if (createdAt > 0 && createdAt < context.createdAt - 10_000) {
        console.info(`[WebRTC] Ignored old offer from ${message.from}.`);
        context.pendingCandidates = context.pendingCandidates.filter((candidate) => candidate.sessionId !== message.sessionId);
        return;
      }
      if (context.remoteSessionId && context.remoteSessionId !== message.sessionId) {
        if (createdAt <= context.remoteSessionCreatedAt) return;
        context.pendingCandidates = [];
      }
      if (context.lastRemoteOfferSdp === payload.description.sdp) return;

      const offerCollision = context.makingOffer || pc.signalingState !== 'stable';
      if (offerCollision && !context.polite) {
        context.ignoreOffer = true;
        return;
      }
      if (offerCollision && context.polite && pc.signalingState !== 'stable') {
        await pc.setLocalDescription({ type: 'rollback' });
      }

      context.ignoreOffer = false;
      context.remoteSessionId = message.sessionId;
      context.remoteSessionCreatedAt = createdAt;
      await pc.setRemoteDescription(payload.description);
      context.remoteUfrags = getIceUfrags(payload.description.sdp);
      context.lastRemoteOfferSdp = payload.description.sdp;
      await applyPendingCandidates(context);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (context.closed || !pc.localDescription) return;
      await sendSignal(context, 'answer', {
        description: pc.localDescription.toJSON(),
        peerSessionId: context.remoteSessionId,
      });
      logPeerState(context, 'answer sent');
      return;
    }

    if (message.type === 'answer') {
      if (!context.offerer || !payload.description?.sdp || payload.peerSessionId !== context.sessionId) return;
      if (context.remoteSessionId && context.remoteSessionId !== message.sessionId) return;
      if (pc.signalingState !== 'have-local-offer') return;
      context.remoteSessionId = message.sessionId;
      context.remoteSessionCreatedAt = createdAt;
      await pc.setRemoteDescription(payload.description);
      context.remoteUfrags = getIceUfrags(payload.description.sdp);
      await applyPendingCandidates(context);
      logPeerState(context, 'answer received');
      return;
    }

    if (payload.restartIceRequest) {
      if (
        context.offerer &&
        !context.restartAttempted &&
        message.sessionId === context.remoteSessionId &&
        payload.peerSessionId === context.sessionId
      ) {
        context.restartAttempted = true;
        pc.restartIce();
        void makeOffer(context, true);
        scheduleRecovery(context);
      }
      return;
    }

    if (!payload.candidate) return;
    if (context.remoteSessionId && context.remoteSessionId !== message.sessionId) return;
    if (!matchesRemoteUfrag(context, payload.candidate)) return;

    const candidate: PendingCandidate = {
      sessionId: message.sessionId,
      candidate: payload.candidate,
    };
    if (!context.remoteSessionId || !pc.remoteDescription) {
      context.pendingCandidates.push(candidate);
      return;
    }

    try {
      await pc.addIceCandidate(candidate.candidate);
    } catch (error) {
      if (!context.ignoreOffer) {
        console.warn(`[WebRTC] Ignored ICE candidate from ${message.from}:`, error);
      }
    }
  }, [applyPendingCandidates, logPeerState, makeOffer, scheduleRecovery, sendSignal, userId]);

  processSignalRef.current = processSignal;

  useEffect(() => {
    if (!userId || !enabled) {
      resetPeerConnections();
      scopeKeyRef.current = '';
      return;
    }

    const nextScopeKey = `${roomId}:${userId}:${sessionKey}`;
    if (scopeKeyRef.current !== nextScopeKey) {
      resetPeerConnections();
      scopeKeyRef.current = nextScopeKey;
    }

    const currentParticipants = new Set(participants.filter((participantId) => participantId !== userId));
    for (const peerId of peerConnections.current.keys()) {
      if (!currentParticipants.has(peerId)) closePeer(peerId);
    }
    for (const peerId of currentParticipants) {
      getOrCreatePeerConnection(peerId);
    }
  }, [roomId, userId, participantsKey, sessionKey, enabled, closePeer, getOrCreatePeerConnection, resetPeerConnections, pageLifecycleRevision]);

  useEffect(() => {
    if (!userId || !enabled) return;
    let active = true;
    let queue: Promise<void> = Promise.resolve();
    let unsubscribe: (() => void) | null = null;
    void ensureSignedIn().then(() => {
      if (!active) return;
      unsubscribe = onSnapshot(collection(db, 'rooms', roomId, 'signaling'), (snapshot) => {
        snapshot.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const message = change.doc.data() as SignalMessage;
          if (message.to !== userId) return;
          const signalId = change.doc.id;
          if (processedSignalIds.current.has(signalId) || processingSignalIds.current.has(signalId)) return;
          processingSignalIds.current.add(signalId);
          queue = queue.then(async () => {
            if (!active) {
              processingSignalIds.current.delete(signalId);
              return;
            }
            processedSignalIds.current.add(signalId);
            try {
              await processSignalRef.current?.(message);
            } catch (error) {
              console.error(`[WebRTC] Failed to process ${message.type || 'unknown'} message:`, error);
            } finally {
              try {
                await ensureSignedIn();
                await deleteDoc(doc(db, 'rooms', roomId, 'signaling', signalId));
              } catch (error) {
                console.warn(`[WebRTC] Could not consume signaling message ${signalId}:`, error);
              }
              processingSignalIds.current.delete(signalId);
            }
          });
        });
      }, (error) => {
        console.error('[WebRTC] Signaling listener error:', error);
      });
      signalingUnsubscribe.current = unsubscribe;
    }).catch((error: unknown) => {
      console.error('[WebRTC] Firebase sign-in failed before signaling subscription:', error);
    });

    return () => {
      active = false;
      unsubscribe?.();
      if (signalingUnsubscribe.current === unsubscribe) signalingUnsubscribe.current = null;
    };
  }, [roomId, userId, enabled, pageLifecycleRevision]);

  useEffect(() => {
    const track = localStream?.getVideoTracks()[0] || null;
    for (const context of peerConnections.current.values()) {
      if (!context.sender || context.sender.track === track) continue;
      if (track) {
        console.info('[WebRTC] Replacing raw local video track', {
          peer: context.peerId,
          streamId: localStream?.id,
          trackId: track.id,
          settings: track.getSettings(),
        });
      }
      const sender = context.sender;
      void sender.replaceTrack(track).then(async () => {
        if (!track) return;
        try {
          await applyVideoSenderQuality(sender, track);
        } catch (error) {
          console.warn(`[WebRTC] Failed to apply video quality limits for ${context.peerId}:`, error);
        }
      }).catch((error) => {
        console.error(`[WebRTC] Failed to update local video for ${context.peerId}:`, error);
      });
    }
  }, [localStream, participantsKey, sessionKey, enabled]);

  useEffect(() => {
    for (const [peerId, video] of Object.entries(remoteStreamRefs.current)) {
      if (!video) continue;
      const stream = remoteStreams[peerId] || null;
      const context = peerConnections.current.get(peerId);
      if (video.srcObject !== stream) {
        video.srcObject = stream;
        if (stream) {
          setRemotePlaybackBlocked((previous) => ({ ...previous, [peerId]: false }));
          attemptRemotePlayback(peerId, video, stream);
        }
      }
      if (context) {
        context.remoteSrcObjectAttached = Boolean(stream && video.srcObject === stream);
        updatePeerDiagnostic(context);
      }
    }
  }, [remoteStreams, attemptRemotePlayback, updatePeerDiagnostic]);

  const retryRemotePlayback = useCallback((peerId: string) => {
    const video = remoteStreamRefs.current[peerId];
    if (!video) return;
    const stream = video.srcObject;
    if (!(stream instanceof MediaStream)) return;
    attemptRemotePlayback(peerId, video, stream);
  }, [attemptRemotePlayback]);

  useEffect(() => {
    const closeAllPeers = () => {
      for (const context of peerConnections.current.values()) {
        context.closed = true;
        if (context.disconnectedTimer !== null) window.clearTimeout(context.disconnectedTimer);
        if (context.recoveryTimer !== null) window.clearTimeout(context.recoveryTimer);
        context.pc.ontrack = null;
        context.pc.onicecandidate = null;
        context.pc.onconnectionstatechange = null;
        context.pc.oniceconnectionstatechange = null;
        context.pc.onsignalingstatechange = null;
        context.pc.onnegotiationneeded = null;
        context.pc.close();
      }
      peerConnections.current.clear();
      scopeKeyRef.current = '';
      signalingUnsubscribe.current?.();
      signalingUnsubscribe.current = null;
    };
    const handlePageHide = () => {
      closeAllPeers();
      remoteStreamsRef.current = {};
      setRemoteStreams({});
      setPeerDiagnostics({});
      setRemotePlaybackBlocked({});
    };
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        remoteStreamsRef.current = {};
        setRemoteStreams({});
        setPeerDiagnostics({});
        setRemotePlaybackBlocked({});
        scopeKeyRef.current = '';
        setPageLifecycleRevision((revision) => revision + 1);
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      closeAllPeers();
      remoteStreamsRef.current = {};
      setRemoteStreams({});
      setPeerDiagnostics({});
      setRemotePlaybackBlocked({});
    };
  }, []);

  useEffect(() => () => {
    processedSignalIds.current.clear();
    processingSignalIds.current.clear();
  }, [roomId, userId]);

  return {
    remoteStreams,
    remoteStreamRefs,
    getRemoteVideoRef,
    resetPeerConnections,
    peerDiagnostics,
    remotePlaybackBlocked,
    retryRemotePlayback,
    turnConfigured: TURN_CONFIGURED,
  };
}
