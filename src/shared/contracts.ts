export type RollMode = 'normal' | 'advantage' | 'disadvantage';
export type RollVisibility = 'public' | 'gm';
export const THEME_NAMES = ['parchment', 'obsidian', 'verdant', 'arcane', 'frost'] as const;
export type ThemeName = typeof THEME_NAMES[number];
export interface GuestSession { id: string; displayName: string }
export interface DiceValue { sides: number; value: number; kept: boolean; sign: 1 | -1; termIndex: number }
export interface RollEvaluation { originalExpression: string; expression: string; mode: RollMode; dice: DiceValue[]; flatModifier: number; total: number }
export interface RollReceipt extends RollEvaluation { id: string; roomId: string; sequence: number; authorId: string; authorName: string; characterName?: string; label: string; visibility: RollVisibility; createdAt: string }
export interface PresetStep { name: string; expression: string; modifierKey?: string; bonus?: number; mode: RollMode }
export interface PresetInput { name: string; steps: PresetStep[] }
export interface Preset extends PresetInput { id: string; version: number }
export interface CharacterInput { name: string; ancestry: string; className: string; level: number; hp: number; maxHp: number; ac: number; speed: number; modifiers: Record<string, number> }
export interface Character extends CharacterInput { id: string; ownerId: string; version: number; presets: Preset[] }
export type CharacterSummary = Omit<Character, 'ownerId' | 'presets'>;
export interface RoomSummary { id: string; title: string; gmId: string; archived: boolean; version: number }
export interface RoomMember { sessionId: string; displayName: string; characterId?: string; character?: CharacterSummary; present: boolean }
export interface InitiativeEntry { id: string; name: string; initiative: number }
export interface InitiativeState { entries: InitiativeEntry[]; activeId: string | null; round: number; version: number }
export interface Note { text: string; version: number }
export interface RoomSnapshot { room: RoomSummary; members: RoomMember[]; rolls: RollReceipt[]; initiative: InitiativeState; sharedNote: Note; privateNote: Note }
export interface CreatedRoom { snapshot: RoomSnapshot; inviteUrl: string }
export type RoomEvent =
  | { kind: 'roll'; roomId: string; receipt: RollReceipt }
  | { kind: 'room'; roomId: string; snapshot: RoomSnapshot }
  | { kind: 'initiative'; roomId: string; initiative: InitiativeState }
  | { kind: 'shared-note'; roomId: string; note: Note }
  | { kind: 'presence'; roomId: string; members: RoomMember[] }
  | { kind: 'room-deleted'; roomId: string };
export interface RollRequest { expression?: string; presetId?: string; stepIndex?: number; characterId?: string; mode?: RollMode; visibility?: RollVisibility; requestId: string; label?: string }
export type InitiativeAction =
  | { type: 'add'; name: string; initiative: number }
  | { type: 'edit'; id: string; name: string; initiative: number }
  | { type: 'remove'; id: string }
  | { type: 'start' | 'next' | 'reset' }
  | { type: 'reorder'; ids: string[] };
export interface ApiError { code: string; message: string }
