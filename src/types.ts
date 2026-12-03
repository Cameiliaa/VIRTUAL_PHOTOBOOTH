import type { Timestamp } from 'firebase/firestore';

export interface User {
  id: string;
  name: string;
  photoURL?: string;
  email?: string; // Add email if needed
}

export interface Room {
  id: string;
  name: string;
  hostId: string;
  status: 'waiting' | 'countdown' | 'active' | 'capturing' | 'editing' | 'completed' | 'ended';
  currentTemplateId: string;
  participants: string[];                // User IDs
  participantNames: Record<string, string>; // userId -> userName
  participantUids?: Record<string, string>; // guestId -> Firebase Auth UID
  presence?: Record<string, Timestamp>; // userId -> last heartbeat timestamp
  createdAt: any;
  lastActivity: any;
  countdownStart?: number;
  captureStartTime?: any;
  finalLayoutUrl?: string;
  capturedPhotos: Record<string, string[]>; // userId -> public photo URLs
  maxParticipants?: number;
  photoCount?: number;
}

export interface Slot {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Template {
  width: number;
  height: number;
  id: string;
  name: string;
  category: string;
  thumbnailUrl: string;
  frameImageUrl: string;
  slots: Slot[];
}

export interface TemplatePreview {
  id: string;
  name: string;
}

export interface Sticker {
  id: string;
  name: string;
  url: string;
  category?: string;
  active?: boolean;
}

export interface PhotoFilter {
  id: string;
  name: string;
  filter: string; // CSS filter string
  active?: boolean;
}

export const FILTERS: PhotoFilter[] = [
  { id: 'none', name: 'None', filter: 'none' },
  { id: 'grayscale', name: 'Grayscale', filter: 'grayscale(100%)' },
  { id: 'sepia', name: 'Sepia', filter: 'sepia(100%)' },
  { id: 'vintage', name: 'Vintage', filter: 'sepia(50%) contrast(120%) brightness(90%)' },
  { id: 'cool', name: 'Cool', filter: 'hue-rotate(180deg) brightness(1.1)' },
  { id: 'warm', name: 'Warm', filter: 'sepia(30%) saturate(150%) brightness(1.1)' },
  { id: 'invert', name: 'Invert', filter: 'invert(100%)' },
];
