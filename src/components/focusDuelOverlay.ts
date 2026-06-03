// 25-second hand-coded canvas swordfight that overlays the Focus Mode popup
// on session start. Hero (cyan/gold) duels villain (crimson) across five
// scripted acts ending in a wizard-spell finisher. See AGENTS.md for the
// beat sheet; the keyframe table below is the actual choreography.

import type { FocusSession } from '../utils/focusSession';

const DURATION_MS = 25000;
const FPS_TARGET = 60;

export type FocusDuelOverlay = {
  setSession: (session: FocusSession | null) => void;
  setVisible: (visible: boolean) => void;
  destroy: () => void;
};

// =====================================================================
// Geometry + pose types
// =====================================================================

type Joint = { x: number; y: number };

type FighterPose = {
  x: number;
  y: number;
  facing: number;
  crouch: number;
  lean: number;
  chest: number;
  head: number;
  frontFootX: number;
  frontFootY: number;
  backFootX: number;
  backFootY: number;
  swordHandX: number;
  swordHandY: number;
  offHandX: number;
  offHandY: number;
  swordAngle: number;
  swordLen: number;
  alpha: number;
  hasSword: boolean;
  hasHat: boolean;
  hasWand: boolean;
};

type FighterJoints = {
  hip: Joint;
  chest: Joint;
  neck: Joint;
  head: Joint;
  frontFoot: Joint;
  backFoot: Joint;
  frontKnee: Joint;
  backKnee: Joint;
  swordShoulder: Joint;
  offShoulder: Joint;
  swordElbow: Joint;
  offElbow: Joint;
  swordHand: Joint;
  offHand: Joint;
  bladeBase: Joint;
  bladeTip: Joint;
  facing: number;
  scale: number;
  alpha: number;
  hasSword: boolean;
  hasHat: boolean;
  hasWand: boolean;
};

type Keyframe = {
  t: number;
  hero?: Partial<FighterPose>;
  villain?: Partial<FighterPose>;
};

type ScriptedEvent =
  | { t: number; kind: 'shake'; intensity: number; duration: number }
  | { t: number; kind: 'flash'; alpha: number; duration: number }
  | { t: number; kind: 'spark'; intensity: number }
  | { t: number; kind: 'sparkAt'; x: number; y: number; intensity: number }
  | { t: number; kind: 'dust'; side: 'hero' | 'villain' }
  | { t: number; kind: 'hatPoof' }
  | { t: number; kind: 'wandPoof' }
  | { t: number; kind: 'spellFire' }
  | { t: number; kind: 'spellImpact' }
  | { t: number; kind: 'dissolveStart' };

const HERO_DEFAULT: FighterPose = {
  x: -0.5,
  y: 0,
  facing: 1,
  crouch: 0.08,
  lean: 0.02,
  chest: 0,
  head: 0,
  frontFootX: 22,
  frontFootY: 0,
  backFootX: 18,
  backFootY: 0,
  swordHandX: 22,
  swordHandY: -55,
  offHandX: -8,
  offHandY: -42,
  swordAngle: -0.62,
  swordLen: 50,
  alpha: 1,
  hasSword: true,
  hasHat: false,
  hasWand: false,
};

const VILLAIN_DEFAULT: FighterPose = {
  ...HERO_DEFAULT,
  x: 0.5,
  facing: -1,
  swordLen: 54,
  hasSword: true,
};

// =====================================================================
// Choreography: 25-second beat sheet
// =====================================================================

const KEYFRAMES: Keyframe[] = [
  // ===== ACT 1: SETUP (0-3s) — both ready, slow circle, eye contact =====
  { t: 0.0,
    hero:    { x: -0.55, crouch: 0.06, lean: 0, swordHandX: 16, swordHandY: -50, swordAngle: -0.3, offHandX: -10, offHandY: -38 },
    villain: { x:  0.55, crouch: 0.06, lean: 0, swordHandX: 16, swordHandY: -50, swordAngle: -0.3, offHandX: -10, offHandY: -38 } },
  { t: 1.2,
    hero:    { x: -0.55, crouch: 0.10, lean: -0.05, swordHandX: 18, swordHandY: -64, swordAngle: -0.85, offHandX: -10, offHandY: -42 },
    villain: { x:  0.55, crouch: 0.10, lean: -0.05, swordHandX: 18, swordHandY: -64, swordAngle: -0.85, offHandX: -10, offHandY: -42 } },
  { t: 2.4,
    hero:    { x: -0.45, crouch: 0.14, lean: 0.05, swordHandX: 24, swordHandY: -56, swordAngle: -0.45 },
    villain: { x:  0.45, crouch: 0.14, lean: 0.05, swordHandX: 24, swordHandY: -56, swordAngle: -0.45 } },

  // ===== ACT 2: FIRST EXCHANGE (3-8s) — accelerating clashes, blade lock =====
  { t: 3.2,
    hero:    { x: -0.32, crouch: 0.20, lean: 0.45, frontFootX: 32, swordHandX: 38, swordHandY: -58, swordAngle: -0.20, offHandX: -4, offHandY: -54 },
    villain: { x:  0.42, crouch: 0.20, lean: -0.10, swordHandX: 22, swordHandY: -68, swordAngle: -1.05, offHandX: -14, offHandY: -42 } },
  { t: 3.8,
    hero:    { x: -0.28, crouch: 0.24, lean: 0.55, frontFootX: 38, swordHandX: 46, swordHandY: -50, swordAngle: 0.10, offHandX: -2, offHandY: -56 },
    villain: { x:  0.34, crouch: 0.36, lean: 0.05, frontFootX: 28, swordHandX: 32, swordHandY: -54, swordAngle: -0.55, offHandX: -8, offHandY: -48 } },
  { t: 4.4,
    hero:    { x: -0.42, crouch: 0.18, lean: -0.15, swordHandX: 22, swordHandY: -66, swordAngle: -0.95, offHandX: -16, offHandY: -40 },
    villain: { x:  0.30, crouch: 0.24, lean: 0.50, frontFootX: 36, swordHandX: 44, swordHandY: -56, swordAngle: -0.30, offHandX: -4, offHandY: -56 } },
  { t: 4.9,
    hero:    { x: -0.35, crouch: 0.26, lean: 0.30, frontFootX: 30, swordHandX: 36, swordHandY: -50, swordAngle: -0.10, offHandX: -8, offHandY: -52 },
    villain: { x:  0.38, crouch: 0.28, lean: 0.10, swordHandX: 30, swordHandY: -52, swordAngle: -0.40, offHandX: -10, offHandY: -50 } },
  { t: 5.4,
    hero:    { x: -0.30, crouch: 0.30, lean: 0.55, frontFootX: 36, swordHandX: 46, swordHandY: -56, swordAngle: -0.15, offHandX: -2, offHandY: -56 },
    villain: { x:  0.34, crouch: 0.34, lean: 0.20, swordHandX: 32, swordHandY: -58, swordAngle: -0.55, offHandX: -8, offHandY: -50 } },
  { t: 5.8,
    hero:    { x: -0.36, crouch: 0.28, lean: 0.40, swordHandX: 42, swordHandY: -52, swordAngle: 0.12, offHandX: -6, offHandY: -54 },
    villain: { x:  0.36, crouch: 0.30, lean: -0.05, swordHandX: 28, swordHandY: -58, swordAngle: -0.65, offHandX: -10, offHandY: -48 } },
  { t: 6.2, // BLADE LOCK
    hero:    { x: -0.20, crouch: 0.42, lean: 0.62, frontFootX: 42, swordHandX: 48, swordHandY: -56, swordAngle: -0.18, offHandX: -2, offHandY: -58 },
    villain: { x:  0.20, crouch: 0.42, lean: 0.62, frontFootX: 42, swordHandX: 48, swordHandY: -56, swordAngle: -0.18, offHandX: -2, offHandY: -58 } },
  { t: 7.0, // SHOVE BACK
    hero:    { x: -0.50, crouch: 0.16, lean: -0.30, frontFootX: 22, swordHandX: 16, swordHandY: -64, swordAngle: -0.95, offHandX: -16, offHandY: -38 },
    villain: { x:  0.50, crouch: 0.16, lean: -0.30, frontFootX: 22, swordHandX: 16, swordHandY: -64, swordAngle: -0.95, offHandX: -16, offHandY: -38 } },

  // ===== ACT 3: VILLAIN DOMINATES (8-13s) — telegraph, snap, kick, disarm, slow-mo =====
  { t: 8.0, // VILLAIN ANTICIPATION (sword overhead, big wind-up)
    hero:    { x: -0.40, crouch: 0.22, lean: -0.05, swordHandX: 22, swordHandY: -60, swordAngle: -0.70, offHandX: -14, offHandY: -42 },
    villain: { x:  0.30, crouch: 0.50, lean: -0.15, frontFootX: 24, backFootX: 32, swordHandX: 18, swordHandY: -86, swordAngle: -1.55, offHandX: -16, offHandY: -50 } },
  { t: 8.6, // VILLAIN STRIKE DOWN (snap)
    hero:    { x: -0.36, crouch: 0.32, lean: 0.20, swordHandX: 28, swordHandY: -68, swordAngle: -1.10, offHandX: -10, offHandY: -56 },
    villain: { x:  0.20, crouch: 0.18, lean: 0.55, frontFootX: 38, swordHandX: 40, swordHandY: -38, swordAngle: 0.65, offHandX: -2, offHandY: -44 } },
  { t: 9.0, // PARRY (high block)
    hero:    { x: -0.34, crouch: 0.38, lean: 0.05, swordHandX: 26, swordHandY: -78, swordAngle: -1.35, offHandX: -8, offHandY: -60 },
    villain: { x:  0.20, crouch: 0.20, lean: 0.50, swordHandX: 38, swordHandY: -42, swordAngle: 0.50, offHandX: -2, offHandY: -46 } },
  { t: 9.5, // VILLAIN KICK / shoulder check
    hero:    { x: -0.30, crouch: 0.30, lean: -0.10, swordHandX: 22, swordHandY: -66, swordAngle: -1.05, offHandX: -16, offHandY: -42 },
    villain: { x:  0.18, crouch: 0.20, lean: 0.45, frontFootX: 44, backFootX: 18, swordHandX: 30, swordHandY: -54, swordAngle: -0.20, offHandX: 6, offHandY: -54 } },
  { t: 10.0, // HERO STUMBLE BACK
    hero:    { x: -0.55, crouch: 0.12, lean: -0.45, frontFootX: 14, backFootX: 30, swordHandX: 12, swordHandY: -50, swordAngle: -0.50, offHandX: -20, offHandY: -32 },
    villain: { x:  0.32, crouch: 0.22, lean: 0.30, swordHandX: 28, swordHandY: -56, swordAngle: -0.40, offHandX: -8, offHandY: -50 } },
  { t: 10.8, // HERO RECOVER
    hero:    { x: -0.46, crouch: 0.18, lean: -0.05, swordHandX: 20, swordHandY: -60, swordAngle: -0.70, offHandX: -14, offHandY: -40 },
    villain: { x:  0.30, crouch: 0.24, lean: 0.20, swordHandX: 26, swordHandY: -62, swordAngle: -0.80, offHandX: -10, offHandY: -46 } },
  { t: 11.2, // VILLAIN COILS for disarming strike
    hero:    { x: -0.42, crouch: 0.18, lean: 0.10, swordHandX: 22, swordHandY: -58, swordAngle: -0.65, offHandX: -14, offHandY: -40 },
    villain: { x:  0.32, crouch: 0.36, lean: -0.05, frontFootX: 26, swordHandX: 14, swordHandY: -76, swordAngle: -1.40, offHandX: -16, offHandY: -52 } },
  { t: 11.6, // DISARMING STRIKE (sparks BIG, sword flies)
    hero:    { x: -0.36, crouch: 0.34, lean: -0.05, swordHandX: 32, swordHandY: -38, swordAngle: 0.70, offHandX: -8, offHandY: -42 },
    villain: { x:  0.18, crouch: 0.16, lean: 0.60, frontFootX: 42, swordHandX: 44, swordHandY: -52, swordAngle: -0.10, offHandX: -2, offHandY: -56 } },
  { t: 11.9, // HERO HAS NO SWORD; sword now embedded in floor at right edge
    hero:    { x: -0.40, crouch: 0.38, lean: -0.20, swordHandX: 12, swordHandY: -42, swordAngle: 0, offHandX: -16, offHandY: -36, hasSword: false },
    villain: { x:  0.22, crouch: 0.18, lean: 0.30, swordHandX: 36, swordHandY: -56, swordAngle: -0.30, offHandX: -6, offHandY: -52 } },
  { t: 12.3, // HERO ON KNEE (slow-mo)
    hero:    { x: -0.36, crouch: 0.78, lean: 0.10, frontFootX: 26, backFootX: 6, frontFootY: 0, backFootY: 4, swordHandX: 16, swordHandY: -22, offHandX: -18, offHandY: -28, hasSword: false },
    villain: { x:  0.22, crouch: 0.20, lean: 0.10, swordHandX: 24, swordHandY: -76, swordAngle: -1.45, offHandX: -10, offHandY: -54 } },
  { t: 13.0, // VILLAIN SWORD HIGH OVERHEAD (slow-mo holds), hero defiant
    hero:    { x: -0.36, crouch: 0.78, lean: 0.05, frontFootX: 26, backFootX: 6, frontFootY: 0, backFootY: 4, swordHandX: 14, swordHandY: -20, offHandX: -22, offHandY: -22, head: 0.6, hasSword: false },
    villain: { x:  0.22, crouch: 0.16, lean: -0.10, swordHandX: 20, swordHandY: -90, swordAngle: -1.60, offHandX: -16, offHandY: -56 } },

  // ===== ACT 4: HERO DEFENSIVE/DODGE (13-17s) — recovers, dodges, sees opening =====
  { t: 13.6, // HERO ROLLS sideways (right) to escape
    hero:    { x: -0.20, crouch: 0.50, lean: 0.40, frontFootX: 30, backFootX: 0, swordHandX: 18, swordHandY: -32, offHandX: -12, offHandY: -36, head: 0, hasSword: false },
    villain: { x:  0.22, crouch: 0.50, lean: 0.50, frontFootX: 26, swordHandX: 28, swordHandY: -22, swordAngle: 1.30, offHandX: -6, offHandY: -32 } },
  { t: 14.2, // VILLAIN BLADE STRIKES FLOOR (where hero was), hero now on the right of villain
    hero:    { x:  0.05, crouch: 0.20, lean: -0.05, swordHandX: 14, swordHandY: -52, offHandX: -16, offHandY: -42, hasSword: false },
    villain: { x:  0.20, crouch: 0.66, lean: 0.30, swordHandX: 32, swordHandY: -8, swordAngle: 1.55, offHandX: -8, offHandY: -28 } },
  { t: 14.9, // VILLAIN STANDS, PULLS BLADE FREE
    hero:    { x: -0.05, crouch: 0.18, lean: -0.10, swordHandX: 12, swordHandY: -50, offHandX: -18, offHandY: -38, hasSword: false },
    villain: { x:  0.30, crouch: 0.22, lean: 0.05, swordHandX: 20, swordHandY: -56, swordAngle: -0.50, offHandX: -10, offHandY: -46 } },
  { t: 15.5, // HERO BACKS UP (defensive)
    hero:    { x: -0.20, crouch: 0.20, lean: -0.20, swordHandX: 8, swordHandY: -48, offHandX: -22, offHandY: -38, hasSword: false },
    villain: { x:  0.30, crouch: 0.24, lean: 0.15, swordHandX: 24, swordHandY: -60, swordAngle: -0.70, offHandX: -8, offHandY: -50 } },
  { t: 16.0, // VILLAIN SWINGS, HERO DUCKS LOW
    hero:    { x: -0.20, crouch: 0.62, lean: 0.05, swordHandX: 6, swordHandY: -22, offHandX: -16, offHandY: -18, head: -0.3, hasSword: false },
    villain: { x:  0.20, crouch: 0.18, lean: 0.55, frontFootX: 36, swordHandX: 38, swordHandY: -48, swordAngle: 0.20, offHandX: -2, offHandY: -52 } },
  { t: 16.6, // HERO RISES, VILLAIN SWINGS BACK, HERO LEANS BACK
    hero:    { x: -0.22, crouch: 0.16, lean: -0.40, swordHandX: 6, swordHandY: -50, offHandX: -22, offHandY: -34, hasSword: false },
    villain: { x:  0.18, crouch: 0.22, lean: 0.40, swordHandX: 32, swordHandY: -56, swordAngle: -0.40, offHandX: -4, offHandY: -50 } },
  { t: 17.0, // HERO STANDS TALL, RAISES PALM ("stop")
    hero:    { x: -0.25, crouch: 0.04, lean: 0, swordHandX: 8, swordHandY: -56, offHandX: -2, offHandY: -88, head: 0.2, hasSword: false },
    villain: { x:  0.20, crouch: 0.18, lean: 0.10, swordHandX: 22, swordHandY: -56, swordAngle: -0.45, offHandX: -8, offHandY: -46 } },

  // ===== ACT 5: WIZARD REVEAL + FINISHER (17-25s) =====
  { t: 17.4, // VILLAIN HEAD-TILT LAUGH
    hero:    { x: -0.25, crouch: 0.04, lean: 0, swordHandX: 8, swordHandY: -56, offHandX: -2, offHandY: -90, head: 0.2, hasSword: false },
    villain: { x:  0.20, crouch: 0.10, lean: -0.15, swordHandX: 18, swordHandY: -50, swordAngle: -0.20, offHandX: -14, offHandY: -38, head: -0.7 } },
  { t: 17.9, // HAT MATERIALIZES + DROPS ON HEAD
    hero:    { x: -0.25, crouch: 0.04, lean: 0, swordHandX: 8, swordHandY: -56, offHandX: -2, offHandY: -68, head: 0, hasSword: false, hasHat: true },
    villain: { x:  0.20, crouch: 0.10, lean: -0.10, swordHandX: 18, swordHandY: -52, swordAngle: -0.20, offHandX: -14, offHandY: -38, head: -0.5 } },
  { t: 18.4, // WAND APPEARS in offhand
    hero:    { x: -0.25, crouch: 0.06, lean: 0, swordHandX: 8, swordHandY: -56, offHandX: -16, offHandY: -52, head: 0, hasSword: false, hasHat: true, hasWand: true },
    villain: { x:  0.22, crouch: 0.12, lean: 0, swordHandX: 20, swordHandY: -54, swordAngle: -0.30, offHandX: -10, offHandY: -42, head: 0 } },
  { t: 18.9, // VILLAIN REGISTERS THE THREAT (chest forward, head straight)
    hero:    { x: -0.28, crouch: 0.10, lean: 0.05, swordHandX: 8, swordHandY: -58, offHandX: -14, offHandY: -56, hasSword: false, hasHat: true, hasWand: true },
    villain: { x:  0.26, crouch: 0.20, lean: 0.10, swordHandX: 22, swordHandY: -64, swordAngle: -0.85, offHandX: -8, offHandY: -50 } },
  { t: 19.4, // VILLAIN CHARGES
    hero:    { x: -0.28, crouch: 0.14, lean: 0.10, swordHandX: 8, swordHandY: -58, offHandX: -10, offHandY: -64, hasSword: false, hasHat: true, hasWand: true },
    villain: { x:  0.10, crouch: 0.30, lean: 0.55, frontFootX: 36, swordHandX: 30, swordHandY: -68, swordAngle: -0.95, offHandX: -4, offHandY: -56 } },
  { t: 20.2, // HERO TRACES RUNE — wand sweeping
    hero:    { x: -0.30, crouch: 0.10, lean: 0.05, swordHandX: 6, swordHandY: -56, offHandX: -2, offHandY: -78, hasSword: false, hasHat: true, hasWand: true },
    villain: { x:  0.00, crouch: 0.30, lean: 0.50, frontFootX: 38, swordHandX: 36, swordHandY: -60, swordAngle: -0.50, offHandX: -2, offHandY: -56 } },
  { t: 20.9, // HERO POINTS WAND (anticipation, building glow)
    hero:    { x: -0.30, crouch: 0.16, lean: 0.30, frontFootX: 28, swordHandX: 6, swordHandY: -56, offHandX: 16, offHandY: -54, hasSword: false, hasHat: true, hasWand: true },
    villain: { x: -0.10, crouch: 0.22, lean: 0.45, swordHandX: 30, swordHandY: -42, swordAngle: 0.30, offHandX: -4, offHandY: -52 } },
  { t: 21.6, // SPELL FIRES
    hero:    { x: -0.32, crouch: 0.20, lean: 0.42, frontFootX: 32, swordHandX: 4, swordHandY: -54, offHandX: 22, offHandY: -56, hasSword: false, hasHat: true, hasWand: true },
    villain: { x: -0.04, crouch: 0.18, lean: 0.40, swordHandX: 32, swordHandY: -38, swordAngle: 0.45, offHandX: -2, offHandY: -50 } },
  { t: 22.0, // BOLT IMPACTS VILLAIN — bent backward
    hero:    { x: -0.32, crouch: 0.20, lean: 0.42, frontFootX: 32, swordHandX: 4, swordHandY: -54, offHandX: 22, offHandY: -56, hasSword: false, hasHat: true, hasWand: true },
    villain: { x: -0.02, crouch: 0.10, lean: -0.55, chest: -0.6, swordHandX: 28, swordHandY: -28, swordAngle: 0.95, offHandX: -16, offHandY: -36 } },
  { t: 22.8, // VILLAIN STARTS DISSOLVING
    hero:    { x: -0.32, crouch: 0.16, lean: 0.30, swordHandX: 4, swordHandY: -54, offHandX: 18, offHandY: -52, hasSword: false, hasHat: true, hasWand: true },
    villain: { x:  0.02, crouch: 0.06, lean: -0.40, chest: -0.5, swordHandX: 26, swordHandY: -22, swordAngle: 0.85, offHandX: -16, offHandY: -32, alpha: 0.85 } },
  { t: 23.7, // VILLAIN HALF GONE
    hero:    { x: -0.32, crouch: 0.12, lean: 0.20, swordHandX: 4, swordHandY: -54, offHandX: 14, offHandY: -50, hasSword: false, hasHat: true, hasWand: true },
    villain: { x:  0.04, crouch: 0.04, lean: -0.30, chest: -0.4, swordHandX: 22, swordHandY: -18, swordAngle: 0.75, offHandX: -14, offHandY: -28, alpha: 0.35 } },
  { t: 24.4, // VILLAIN GONE; hero lowers wand
    hero:    { x: -0.32, crouch: 0.06, lean: 0.05, swordHandX: 4, swordHandY: -54, offHandX: 8, offHandY: -46, hasSword: false, hasHat: true, hasWand: true },
    villain: { x:  0.05, crouch: 0.04, lean: -0.30, swordHandX: 20, swordHandY: -16, swordAngle: 0.70, offHandX: -12, offHandY: -26, alpha: 0 } },
  { t: 25.0, // FINAL HOLD — hero settled, hat tipped, wand at side
    hero:    { x: -0.32, crouch: 0.04, lean: 0, swordHandX: 4, swordHandY: -54, offHandX: 4, offHandY: -42, head: -0.05, hasSword: false, hasHat: true, hasWand: true },
    villain: { x:  0.05, crouch: 0.04, lean: -0.30, swordHandX: 20, swordHandY: -16, swordAngle: 0.70, offHandX: -12, offHandY: -26, alpha: 0 } },
];

// =====================================================================
// Scripted effect events (sparks, shake, flash, magic, dissolve)
// =====================================================================

const EVENTS: ScriptedEvent[] = [
  // First exchange clashes
  { t: 3.85, kind: 'spark',  intensity: 0.8 },
  { t: 3.85, kind: 'shake',  intensity: 6, duration: 0.2 },
  { t: 4.45, kind: 'spark',  intensity: 0.7 },
  { t: 4.45, kind: 'shake',  intensity: 5, duration: 0.15 },
  { t: 5.45, kind: 'spark',  intensity: 0.85 },
  { t: 5.45, kind: 'shake',  intensity: 6, duration: 0.18 },
  { t: 6.25, kind: 'spark',  intensity: 0.6 },
  { t: 7.05, kind: 'dust',   side: 'hero' },
  { t: 7.05, kind: 'dust',   side: 'villain' },
  // Villain dominance
  { t: 8.65, kind: 'shake',  intensity: 8, duration: 0.22 },
  { t: 9.05, kind: 'spark',  intensity: 1.0 },
  { t: 9.05, kind: 'shake',  intensity: 9, duration: 0.25 },
  { t: 9.55, kind: 'shake',  intensity: 7, duration: 0.18 },
  { t: 9.55, kind: 'dust',   side: 'hero' },
  { t: 10.05, kind: 'dust',  side: 'hero' },
  // Disarm — biggest clash
  { t: 11.65, kind: 'spark', intensity: 1.4 },
  { t: 11.65, kind: 'shake', intensity: 14, duration: 0.32 },
  { t: 11.65, kind: 'flash', alpha: 0.45, duration: 0.16 },
  // Hero on knee — quiet beat (slow-mo feel via wide keyframe spacing)
  // Villain blade strikes floor where hero was
  { t: 14.20, kind: 'shake', intensity: 11, duration: 0.28 },
  { t: 14.20, kind: 'sparkAt', x: 0.20, y: 0.0, intensity: 0.7 },
  { t: 14.20, kind: 'dust',  side: 'villain' },
  // Hero stands defiant
  { t: 17.90, kind: 'hatPoof' },
  { t: 18.40, kind: 'wandPoof' },
  // Spell sequence
  { t: 21.60, kind: 'spellFire' },
  { t: 22.00, kind: 'spellImpact' },
  { t: 22.00, kind: 'shake', intensity: 18, duration: 0.45 },
  { t: 22.00, kind: 'flash', alpha: 0.78, duration: 0.18 },
  { t: 22.80, kind: 'dissolveStart' },
];

// =====================================================================
// Public mount
// =====================================================================

const STAGE_WIDTH = 380;
const STAGE_HEIGHT = 240;
const STAGE_GAP = 10;

export function mountFocusDuelOverlay(anchor: HTMLElement): FocusDuelOverlay {
  const canvas = document.createElement('canvas');
  canvas.className = 'focus-duel-overlay';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d', { alpha: true });
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let visible = false;
  let runningSessionId: string | null = null;
  let finishedSessionId: string | null = null;
  let startedAt = 0;
  let pausedAt = 0;
  let pausedAccum = 0;
  let lastFrameTime = 0;
  let rafHandle: number | null = null;

  function reposition(): void {
    const rect = anchor.getBoundingClientRect();
    // Place above the chip, right-aligned to it. Clamp into viewport.
    const left = Math.max(8, Math.min(window.innerWidth - STAGE_WIDTH - 8, rect.right - STAGE_WIDTH));
    const top = Math.max(8, rect.top - STAGE_HEIGHT - STAGE_GAP);
    canvas.style.left = `${left}px`;
    canvas.style.top = `${top}px`;
    canvas.style.width = `${STAGE_WIDTH}px`;
    canvas.style.height = `${STAGE_HEIGHT}px`;
  }
  reposition();

  // Effect state
  const sparks: { x: number; y: number; vx: number; vy: number; born: number; ttl: number; size: number }[] = [];
  const dust: { x: number; y: number; vx: number; vy: number; born: number; ttl: number; size: number }[] = [];
  const shakes: { startT: number; duration: number; intensity: number }[] = [];
  const flashes: { startT: number; duration: number; alpha: number }[] = [];
  const motes: { x: number; y: number; vy: number; size: number; phase: number }[] = [];
  let hatPoofTime = -1;
  let wandPoofTime = -1;
  let spellFireTime = -1;
  let spellImpactTime = -1;
  let dissolveStartTime = -1;
  let firedEventIds = new Set<number>();
  let prevHeroBladeTip: Joint | null = null;
  let prevVillainBladeTip: Joint | null = null;

  // Background motes
  for (let i = 0; i < 32; i++) {
    motes.push({
      x: Math.random(),
      y: Math.random(),
      vy: 0.0008 + Math.random() * 0.0014,
      size: 0.6 + Math.random() * 1.4,
      phase: Math.random() * Math.PI * 2,
    });
  }

  function resetEffects(): void {
    sparks.length = 0;
    dust.length = 0;
    shakes.length = 0;
    flashes.length = 0;
    hatPoofTime = -1;
    wandPoofTime = -1;
    spellFireTime = -1;
    spellImpactTime = -1;
    dissolveStartTime = -1;
    firedEventIds = new Set();
    prevHeroBladeTip = null;
    prevVillainBladeTip = null;
  }

  function setSession(session: FocusSession | null): void {
    if (!session) {
      runningSessionId = null;
      finishedSessionId = null;
      stopRaf();
      hideCanvas();
      return;
    }
    if (session.id === runningSessionId) {
      // Track pause/resume
      if (session.pausedAt && pausedAt === 0) {
        pausedAt = performance.now();
      } else if (!session.pausedAt && pausedAt !== 0) {
        pausedAccum += performance.now() - pausedAt;
        pausedAt = 0;
      }
      return;
    }
    // New session — start fresh playback
    runningSessionId = session.id;
    finishedSessionId = null;
    startedAt = performance.now();
    pausedAt = 0;
    pausedAccum = 0;
    resetEffects();
    reposition();
    if (visible) startRaf();
  }

  function setVisible(next: boolean): void {
    // Refuse to show again once this session's animation has finished.
    const shouldShow = next && runningSessionId !== null && runningSessionId !== finishedSessionId;
    if (visible === shouldShow) return;
    visible = shouldShow;
    canvas.classList.toggle('focus-duel-overlay--visible', shouldShow);
    if (shouldShow) {
      reposition();
      startRaf();
    } else {
      stopRaf();
    }
  }

  function destroy(): void {
    stopRaf();
    window.removeEventListener('resize', onWindowResize);
    canvas.remove();
  }

  function onWindowResize(): void {
    reposition();
    resizeCanvas();
  }

  function startRaf(): void {
    if (rafHandle != null || !ctx) return;
    lastFrameTime = performance.now();
    rafHandle = requestAnimationFrame(frame);
  }

  function stopRaf(): void {
    if (rafHandle != null) {
      cancelAnimationFrame(rafHandle);
      rafHandle = null;
    }
  }

  function frame(now: number): void {
    rafHandle = null;
    if (!ctx || !visible || !runningSessionId) return;

    resizeCanvas();
    const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
    lastFrameTime = now;

    // Compute animation time, accounting for pause
    const wallElapsed = pausedAt
      ? pausedAt - startedAt - pausedAccum
      : now - startedAt - pausedAccum;
    const tSec = Math.max(0, Math.min(DURATION_MS / 1000, wallElapsed / 1000));

    drawScene(ctx, tSec, now, dt);

    // Auto-finish: hold final pose 1.5s then mark this session done and hide
    if (wallElapsed > DURATION_MS + 1500) {
      finishedSessionId = runningSessionId;
      visible = false;
      canvas.classList.remove('focus-duel-overlay--visible');
      stopRaf();
      return;
    }
    rafHandle = requestAnimationFrame(frame);
  }

  function resizeCanvas(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const tw = Math.round(STAGE_WIDTH * dpr);
    const th = Math.round(STAGE_HEIGHT * dpr);
    if (canvas.width !== tw || canvas.height !== th) {
      canvas.width = tw;
      canvas.height = th;
    }
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function hideCanvas(): void {
    canvas.classList.remove('focus-duel-overlay--visible');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  window.addEventListener('resize', onWindowResize);

  function drawScene(ctx: CanvasRenderingContext2D, t: number, now: number, dt: number): void {
    const w = STAGE_WIDTH;
    const h = STAGE_HEIGHT;
    const arenaWidth = w * 0.85;
    const floorY = h * 0.78;
    const baseScale = Math.min(0.55, w / 700, h / 460) * (reduceMotion ? 1 : 1);

    // Fire any newly-crossed scripted events
    fireEvents(t, w, floorY, arenaWidth, baseScale);

    // Compute camera transforms
    const zoomBase = 1 + (t / 25) * 0.04;
    const dramaticZoom = t > 12 && t < 13.4 ? 1 + smoothstep(12, 12.6, t) * 0.06 - smoothstep(13.0, 13.4, t) * 0.06 : 0;
    const zoom = zoomBase + dramaticZoom;
    const shakeOffset = computeShake(t);

    ctx.clearRect(0, 0, w, h);

    // Background void + drifting motes
    drawBackground(ctx, w, h, t, dt);

    ctx.save();
    ctx.translate(w / 2 + shakeOffset.x, floorY + shakeOffset.y);
    ctx.scale(zoom, zoom);
    ctx.translate(-w / 2, -floorY);

    // Floor glow ellipse
    drawFloorGlow(ctx, w / 2, floorY, arenaWidth);

    // Stuck sword (after 11.9s)
    if (t >= 11.9) drawStuckSword(ctx, w / 2 + 0.85 * arenaWidth, floorY, baseScale);

    // Compute fighter joints
    const heroPose = poseAt(t, 'hero');
    const villainPose = poseAt(t, 'villain');
    const hero = poseToJoints(heroPose, w / 2, floorY, arenaWidth, baseScale);
    const villain = poseToJoints(villainPose, w / 2, floorY, arenaWidth, baseScale);

    // Sword trails (when held and moving)
    if (hero.hasSword && prevHeroBladeTip) drawSwordTrail(ctx, prevHeroBladeTip, hero.bladeTip, baseScale, 'hero');
    if (villain.hasSword && prevVillainBladeTip) drawSwordTrail(ctx, prevVillainBladeTip, villain.bladeTip, baseScale, 'villain');
    prevHeroBladeTip = hero.hasSword ? { ...hero.bladeTip } : null;
    prevVillainBladeTip = villain.hasSword ? { ...villain.bladeTip } : null;

    // Spell bolt (between fire and impact + brief afterglow)
    if (spellFireTime >= 0 && t >= spellFireTime && t <= spellImpactTime + 0.25) {
      drawSpellBolt(ctx, hero.swordHand, villain.chest, t, spellFireTime, baseScale);
    }

    // Villain dissolve overrides alpha + spawns rising embers
    let villainEffectiveAlpha = villain.alpha;
    if (dissolveStartTime >= 0 && t >= dissolveStartTime) {
      const p = clamp((t - dissolveStartTime) / 1.6, 0, 1);
      villainEffectiveAlpha = (1 - p) * villain.alpha;
      spawnDissolveEmbers(villain, t, p);
    }

    // Cape (villain only) drawn behind body
    if (villainEffectiveAlpha > 0.02) drawCape(ctx, villain, baseScale, t, villainEffectiveAlpha);

    // Draw fighters back-to-front by hip y
    const drawList: Array<{ joints: FighterJoints; alpha: number; isHero: boolean }> = [
      { joints: hero, alpha: hero.alpha, isHero: true },
      { joints: villain, alpha: villainEffectiveAlpha, isHero: false },
    ];
    drawList.sort((a, b) => a.joints.hip.y - b.joints.hip.y);
    drawList.forEach((entry) => drawFighter(ctx, entry.joints, baseScale, entry.alpha, entry.isHero, t));

    // Foreground effects: sparks, dust, magic poofs
    drawAndUpdateSparks(ctx, now, dt);
    drawAndUpdateDust(ctx, now, dt);
    if (hatPoofTime >= 0 && t - hatPoofTime < 0.6) drawMagicPoof(ctx, hero.head, t - hatPoofTime, baseScale);
    if (wandPoofTime >= 0 && t - wandPoofTime < 0.6) drawMagicPoof(ctx, hero.offHand, t - wandPoofTime, baseScale);

    ctx.restore();

    // Screen flashes (outside camera transform)
    drawFlashes(ctx, w, h, t);
  }

  // ===== Event firing =====
  function fireEvents(t: number, w: number, floorY: number, arenaWidth: number, baseScale: number): void {
    EVENTS.forEach((ev, idx) => {
      if (firedEventIds.has(idx)) return;
      if (t < ev.t) return;
      firedEventIds.add(idx);
      switch (ev.kind) {
        case 'shake':
          shakes.push({ startT: t, duration: ev.duration, intensity: ev.intensity });
          break;
        case 'flash':
          flashes.push({ startT: t, duration: ev.duration, alpha: ev.alpha });
          break;
        case 'spark': {
          // Place at midpoint of fighters' blade tips (approximate)
          const heroPose = poseAt(t, 'hero');
          const villainPose = poseAt(t, 'villain');
          const hero = poseToJoints(heroPose, w / 2, floorY, arenaWidth, baseScale);
          const villain = poseToJoints(villainPose, w / 2, floorY, arenaWidth, baseScale);
          const cx = (hero.bladeTip.x + villain.bladeTip.x) / 2;
          const cy = (hero.bladeTip.y + villain.bladeTip.y) / 2;
          spawnSparks(cx, cy, ev.intensity, baseScale);
          break;
        }
        case 'sparkAt': {
          spawnSparks(w / 2 + ev.x * arenaWidth, floorY + ev.y * 60, ev.intensity, baseScale);
          break;
        }
        case 'dust': {
          const pose = poseAt(t, ev.side);
          const px = w / 2 + pose.x * arenaWidth;
          spawnDust(px, floorY, baseScale);
          break;
        }
        case 'hatPoof':
          hatPoofTime = t;
          break;
        case 'wandPoof':
          wandPoofTime = t;
          break;
        case 'spellFire':
          spellFireTime = t;
          break;
        case 'spellImpact':
          spellImpactTime = t;
          break;
        case 'dissolveStart':
          dissolveStartTime = t;
          break;
      }
    });
  }

  // ===== Particles =====
  function spawnSparks(x: number, y: number, intensity: number, scale: number): void {
    const count = Math.floor(8 + intensity * 14);
    const now = performance.now();
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (90 + Math.random() * 220) * intensity;
      sparks.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 50 * intensity,
        born: now,
        ttl: 280 + Math.random() * 360,
        size: (1.2 + Math.random() * 2.4) * scale,
      });
    }
  }

  function spawnDust(x: number, y: number, scale: number): void {
    const now = performance.now();
    for (let i = 0; i < 8; i++) {
      sparks; // no-op so linter doesn't complain
      dust.push({
        x: x + (Math.random() - 0.5) * 30 * scale,
        y: y - Math.random() * 4 * scale,
        vx: (Math.random() - 0.5) * 80,
        vy: -30 - Math.random() * 60,
        born: now,
        ttl: 500 + Math.random() * 400,
        size: (3 + Math.random() * 4) * scale,
      });
    }
  }

  function spawnDissolveEmbers(v: FighterJoints, _t: number, _p: number): void {
    if (Math.random() > 0.5) return;
    const now = performance.now();
    const ranges = [v.frontFoot, v.backFoot, v.hip, v.chest, v.swordHand, v.offHand];
    const origin = ranges[Math.floor(Math.random() * ranges.length)];
    sparks.push({
      x: origin.x + (Math.random() - 0.5) * 12,
      y: origin.y + (Math.random() - 0.5) * 12,
      vx: (Math.random() - 0.5) * 30,
      vy: -40 - Math.random() * 90,
      born: now,
      ttl: 700 + Math.random() * 700,
      size: 1.4 + Math.random() * 2.2,
    });
  }

  function drawAndUpdateSparks(ctx: CanvasRenderingContext2D, now: number, dt: number): void {
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      const age = now - s.born;
      if (age > s.ttl) { sparks.splice(i, 1); continue; }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 320 * dt; // gravity
      const alpha = 1 - age / s.ttl;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#fff7c2';
      ctx.shadowColor = '#f6c453';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size * (0.6 + alpha * 0.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawAndUpdateDust(ctx: CanvasRenderingContext2D, now: number, dt: number): void {
    for (let i = dust.length - 1; i >= 0; i--) {
      const d = dust[i];
      const age = now - d.born;
      if (age > d.ttl) { dust.splice(i, 1); continue; }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy += 120 * dt;
      d.vx *= 0.96;
      const alpha = (1 - age / d.ttl) * 0.42;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#cbb88e';
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.size * (1 + age / d.ttl * 0.6), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // ===== Screen shake =====
  function computeShake(t: number): { x: number; y: number } {
    let x = 0, y = 0;
    for (let i = shakes.length - 1; i >= 0; i--) {
      const s = shakes[i];
      const age = t - s.startT;
      if (age > s.duration) { shakes.splice(i, 1); continue; }
      const intensity = s.intensity * (1 - age / s.duration);
      x += (Math.random() - 0.5) * intensity * 2;
      y += (Math.random() - 0.5) * intensity * 2;
    }
    return { x, y };
  }

  // ===== Screen flash =====
  function drawFlashes(ctx: CanvasRenderingContext2D, w: number, h: number, t: number): void {
    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i];
      const age = t - f.startT;
      if (age > f.duration) { flashes.splice(i, 1); continue; }
      const a = f.alpha * (1 - age / f.duration);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = '#fffbe9';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  // ===== Background =====
  function drawBackground(ctx: CanvasRenderingContext2D, w: number, h: number, _t: number, dt: number): void {
    // No backdrop fill — canvas stays transparent so it floats above the dashboard.
    // Drifting motes only.
    for (const m of motes) {
      m.y -= m.vy * dt * 60;
      m.phase += dt * 1.3;
      if (m.y < -0.05) { m.y = 1.05; m.x = Math.random(); }
      const alpha = 0.18 + Math.sin(m.phase) * 0.14;
      if (alpha < 0.04) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillStyle = '#ffd28a';
      ctx.beginPath();
      ctx.arc(m.x * w, m.y * h, m.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawFloorGlow(ctx: CanvasRenderingContext2D, cx: number, cy: number, arenaWidth: number): void {
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, arenaWidth * 0.6);
    grad.addColorStop(0, 'rgba(246, 196, 83, 0.22)');
    grad.addColorStop(0.55, 'rgba(246, 148, 24, 0.07)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - arenaWidth * 0.7, cy - arenaWidth * 0.4, arenaWidth * 1.4, arenaWidth * 0.7);
    // Floor line
    ctx.save();
    ctx.strokeStyle = 'rgba(246, 196, 83, 0.32)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(cx, cy, arenaWidth * 0.42, 8, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  return { setSession, setVisible, destroy };
}

// =====================================================================
// Pose interpolation
// =====================================================================

function poseAt(t: number, role: 'hero' | 'villain'): FighterPose {
  const defaults = role === 'hero' ? HERO_DEFAULT : VILLAIN_DEFAULT;
  // Find bracketing keyframes
  let aIdx = 0;
  for (let i = 0; i < KEYFRAMES.length; i++) {
    if (KEYFRAMES[i].t <= t) aIdx = i;
    else break;
  }
  const bIdx = Math.min(aIdx + 1, KEYFRAMES.length - 1);
  const a = KEYFRAMES[aIdx];
  const b = KEYFRAMES[bIdx];
  const aPose = (role === 'hero' ? a.hero : a.villain) || {};
  const bPose = (role === 'hero' ? b.hero : b.villain) || {};
  const span = Math.max(0.001, b.t - a.t);
  const localT = clamp((t - a.t) / span, 0, 1);
  const eased = easeInOutCubic(localT);

  // Numeric keys: interpolate. Boolean: take latest valid.
  const out: FighterPose = { ...defaults };
  const numericKeys: Array<keyof FighterPose> = [
    'x', 'y', 'facing', 'crouch', 'lean', 'chest', 'head',
    'frontFootX', 'frontFootY', 'backFootX', 'backFootY',
    'swordHandX', 'swordHandY', 'offHandX', 'offHandY',
    'swordAngle', 'swordLen', 'alpha',
  ];
  numericKeys.forEach((k) => {
    const av = (aPose[k] as number | undefined) ?? defaults[k] as number;
    const bv = (bPose[k] as number | undefined) ?? defaults[k] as number;
    (out[k] as number) = lerp(av, bv, eased);
  });

  // Latest defined boolean wins (stays stable through keyframes that don't redeclare)
  const boolKeys: Array<'hasSword' | 'hasHat' | 'hasWand'> = ['hasSword', 'hasHat', 'hasWand'];
  boolKeys.forEach((k) => {
    let value: boolean = defaults[k];
    for (let i = 0; i <= aIdx; i++) {
      const kf = KEYFRAMES[i];
      const p = role === 'hero' ? kf.hero : kf.villain;
      if (p && p[k] !== undefined) value = p[k] as boolean;
    }
    out[k] = value;
  });

  out.facing = role === 'hero' ? 1 : -1;
  return out;
}

function poseToJoints(
  pose: FighterPose,
  centerX: number,
  floorY: number,
  arenaWidth: number,
  scale: number,
): FighterJoints {
  const rootX = centerX + pose.x * arenaWidth * 0.5;
  const rootY = floorY + pose.y * scale;
  const facing = pose.facing || 1;
  const hip: Joint = {
    x: rootX + facing * pose.lean * 5 * scale,
    y: rootY - (32 - pose.crouch * 14) * scale,
  };
  const chest: Joint = {
    x: hip.x + facing * (pose.lean * 14 + pose.chest * 10) * scale,
    y: hip.y - (30 - pose.crouch * 9) * scale,
  };
  const neck: Joint = {
    x: chest.x + facing * (pose.lean * 4 + pose.head * 4) * scale,
    y: chest.y - 5 * scale,
  };
  const head: Joint = {
    x: neck.x + facing * pose.head * 3 * scale,
    y: neck.y - (10 - pose.crouch * 2) * scale,
  };
  const frontFoot: Joint = {
    x: rootX + facing * pose.frontFootX * scale,
    y: rootY + pose.frontFootY * scale,
  };
  const backFoot: Joint = {
    x: rootX - facing * pose.backFootX * scale,
    y: rootY + pose.backFootY * scale,
  };
  const frontKnee = bendPoint(hip, frontFoot, -facing * (8 + pose.crouch * 9) * scale, 0.54);
  const backKnee = bendPoint(hip, backFoot, facing * (8 + pose.crouch * 7) * scale, 0.52);
  const swordShoulder: Joint = { x: chest.x + facing * 8 * scale, y: chest.y + 3 * scale };
  const offShoulder: Joint = { x: chest.x - facing * 8 * scale, y: chest.y + 4 * scale };
  const swordHand: Joint = {
    x: rootX + facing * pose.swordHandX * scale,
    y: rootY + pose.swordHandY * scale,
  };
  const offHand: Joint = {
    x: rootX + facing * pose.offHandX * scale,
    y: rootY + pose.offHandY * scale,
  };
  const swordElbow = bendPoint(swordShoulder, swordHand, -facing * 8 * scale, 0.48);
  const offElbow = bendPoint(offShoulder, offHand, facing * 7 * scale, 0.52);
  const bladeAngle = facing === 1 ? pose.swordAngle : Math.PI - pose.swordAngle;
  const bladeBase: Joint = {
    x: swordHand.x + Math.cos(bladeAngle + Math.PI) * 2 * scale,
    y: swordHand.y + Math.sin(bladeAngle + Math.PI) * 2 * scale,
  };
  const bladeTip: Joint = {
    x: swordHand.x + Math.cos(bladeAngle) * pose.swordLen * scale,
    y: swordHand.y + Math.sin(bladeAngle) * pose.swordLen * scale,
  };
  return {
    hip, chest, neck, head,
    frontFoot, backFoot, frontKnee, backKnee,
    swordShoulder, offShoulder, swordElbow, offElbow,
    swordHand, offHand, bladeBase, bladeTip,
    facing, scale, alpha: pose.alpha,
    hasSword: pose.hasSword, hasHat: pose.hasHat, hasWand: pose.hasWand,
  };
}

// =====================================================================
// Drawing
// =====================================================================

function drawFighter(
  ctx: CanvasRenderingContext2D,
  f: FighterJoints,
  scale: number,
  alpha: number,
  isHero: boolean,
  t: number,
): void {
  if (alpha <= 0.02) return;
  ctx.save();
  ctx.globalAlpha = alpha;

  drawShadow(ctx, f.hip.x, Math.max(f.frontFoot.y, f.backFoot.y) + 2 * scale, scale);

  drawGlowLimb(ctx, [f.hip, f.backKnee, f.backFoot], scale, 0.62, isHero);
  drawGlowLimb(ctx, [f.hip, f.frontKnee, f.frontFoot], scale, 0.72, isHero);
  drawGlowLimb(ctx, [f.hip, f.chest, f.neck], scale, 0.92, isHero);
  drawGlowLimb(ctx, [f.offShoulder, f.offElbow, f.offHand], scale, 0.62, isHero);
  drawGlowLimb(ctx, [f.swordShoulder, f.swordElbow, f.swordHand], scale, 0.82, isHero);

  if (f.hasSword) {
    drawSword(ctx, f, scale, isHero);
  }

  drawHead(ctx, f.head, scale, isHero);

  if (f.hasHat) {
    drawHat(ctx, f.head, scale, t);
  }

  if (f.hasWand) {
    drawWand(ctx, f.offHand, f.offShoulder, scale, t);
  }

  ctx.restore();
}

function drawGlowLimb(
  ctx: CanvasRenderingContext2D,
  joints: Joint[],
  scale: number,
  alpha: number,
  isHero: boolean,
): void {
  if (joints.length < 2) return;
  const [outer, mid, light] = isHero
    ? ['rgba(123, 78, 6, 0.45)', 'rgba(246, 196, 83, 0.95)', 'rgba(255, 244, 200, 0.85)']
    : ['rgba(120, 14, 38, 0.5)', 'rgba(255, 60, 110, 0.95)', 'rgba(255, 220, 220, 0.78)'];
  drawSmoothPath(ctx, joints, outer, 9 * scale, alpha * 0.34, 11 * scale);
  drawSmoothPath(ctx, joints, mid, 5.4 * scale, alpha, 4 * scale);
  drawSmoothPath(ctx, joints, light, 1.7 * scale, alpha * 0.78, 0);
}

function drawSmoothPath(
  ctx: CanvasRenderingContext2D,
  joints: Joint[],
  stroke: string,
  width: number,
  alpha: number,
  blur: number,
): void {
  if (joints.length < 2) return;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, ctx.globalAlpha * alpha));
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = stroke;
  ctx.shadowBlur = blur;
  ctx.beginPath();
  ctx.moveTo(joints[0].x, joints[0].y);
  if (joints.length === 2) ctx.lineTo(joints[1].x, joints[1].y);
  else ctx.quadraticCurveTo(joints[1].x, joints[1].y, joints[2].x, joints[2].y);
  ctx.stroke();
  ctx.restore();
}

function drawHead(ctx: CanvasRenderingContext2D, head: Joint, scale: number, isHero: boolean): void {
  const r = 9 * scale;
  ctx.save();
  const grad = ctx.createRadialGradient(head.x - r * 0.35, head.y - r * 0.5, r * 0.1, head.x, head.y, r * 1.1);
  if (isHero) {
    grad.addColorStop(0, '#fff5d4');
    grad.addColorStop(0.34, '#f6c453');
    grad.addColorStop(1, '#7b4e06');
  } else {
    grad.addColorStop(0, '#ffe0e0');
    grad.addColorStop(0.34, '#ff3d6e');
    grad.addColorStop(1, '#640a24');
  }
  ctx.fillStyle = grad;
  ctx.shadowColor = isHero ? 'rgba(246, 196, 83, 0.8)' : 'rgba(255, 60, 110, 0.8)';
  ctx.shadowBlur = 10 * scale;
  ctx.beginPath();
  ctx.arc(head.x, head.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = isHero ? '#ffe9a8' : '#ffb5c5';
  ctx.lineWidth = 1.5 * scale;
  ctx.stroke();
  ctx.restore();
}

function drawSword(ctx: CanvasRenderingContext2D, f: FighterJoints, scale: number, isHero: boolean): void {
  const guardAngle = Math.atan2(f.bladeTip.y - f.bladeBase.y, f.bladeTip.x - f.bladeBase.x) + Math.PI / 2;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer glow halo
  ctx.shadowColor = isHero ? 'rgba(246, 196, 83, 0.85)' : 'rgba(255, 60, 110, 0.85)';
  ctx.shadowBlur = 12 * scale;
  ctx.strokeStyle = isHero ? 'rgba(123, 78, 6, 0.55)' : 'rgba(120, 14, 38, 0.55)';
  ctx.lineWidth = 5.6 * scale;
  ctx.beginPath();
  ctx.moveTo(f.bladeBase.x, f.bladeBase.y);
  ctx.lineTo(f.bladeTip.x, f.bladeTip.y);
  ctx.stroke();

  // Mid blade
  ctx.strokeStyle = isHero ? 'rgba(246, 196, 83, 0.95)' : 'rgba(255, 60, 110, 0.95)';
  ctx.lineWidth = 3.2 * scale;
  ctx.stroke();

  // White-hot edge
  ctx.shadowColor = '#ffffff';
  ctx.shadowBlur = 8 * scale;
  ctx.strokeStyle = '#fffbe5';
  ctx.lineWidth = 1.5 * scale;
  ctx.stroke();

  // Cross-guard
  ctx.shadowBlur = 4 * scale;
  ctx.strokeStyle = isHero ? '#ffe9a8' : '#ffb5c5';
  ctx.lineWidth = 3.4 * scale;
  ctx.beginPath();
  ctx.moveTo(f.bladeBase.x + Math.cos(guardAngle) * 6 * scale, f.bladeBase.y + Math.sin(guardAngle) * 6 * scale);
  ctx.lineTo(f.bladeBase.x - Math.cos(guardAngle) * 6 * scale, f.bladeBase.y - Math.sin(guardAngle) * 6 * scale);
  ctx.stroke();
  ctx.restore();
}

function drawSwordTrail(
  ctx: CanvasRenderingContext2D,
  prev: Joint,
  curr: Joint,
  scale: number,
  who: 'hero' | 'villain',
): void {
  const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
  if (dist < 5 * scale) return;
  ctx.save();
  ctx.globalAlpha = Math.min(0.55, dist / (110 * scale));
  ctx.strokeStyle = who === 'hero' ? 'rgba(246, 196, 83, 0.9)' : 'rgba(255, 60, 110, 0.9)';
  ctx.lineWidth = Math.min(14 * scale, 3.5 * scale + dist * 0.08);
  ctx.lineCap = 'round';
  ctx.shadowColor = who === 'hero' ? 'rgba(246, 196, 83, 0.95)' : 'rgba(255, 60, 110, 0.95)';
  ctx.shadowBlur = 14 * scale;
  ctx.beginPath();
  ctx.moveTo(prev.x, prev.y);
  ctx.lineTo(curr.x, curr.y);
  ctx.stroke();
  ctx.globalAlpha *= 0.8;
  ctx.strokeStyle = '#fffbe5';
  ctx.lineWidth = Math.max(1, 2 * scale);
  ctx.stroke();
  ctx.restore();
}

function drawHat(ctx: CanvasRenderingContext2D, head: Joint, scale: number, _t: number): void {
  const brimY = head.y - 7 * scale;
  const tipX = head.x - 4 * scale;
  const tipY = head.y - 38 * scale;
  ctx.save();
  // Brim
  ctx.fillStyle = '#0a0a0f';
  ctx.shadowColor = 'rgba(246, 196, 83, 0.4)';
  ctx.shadowBlur = 8 * scale;
  ctx.beginPath();
  ctx.ellipse(head.x - 2 * scale, brimY, 16 * scale, 4 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  // Cone
  ctx.beginPath();
  ctx.moveTo(head.x - 13 * scale, brimY);
  ctx.quadraticCurveTo(head.x - 8 * scale, brimY - 18 * scale, tipX, tipY);
  ctx.lineTo(head.x + 11 * scale, brimY - 1 * scale);
  ctx.closePath();
  ctx.fillStyle = '#101018';
  ctx.fill();
  ctx.strokeStyle = '#1a1a26';
  ctx.lineWidth = 1.2 * scale;
  ctx.stroke();
  // Gold star
  drawStar(ctx, head.x - 4 * scale, brimY - 14 * scale, 3.4 * scale, '#f6c453', '#fff5d4');
  ctx.restore();
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  fill: string,
  glow: string,
): void {
  ctx.save();
  ctx.shadowColor = glow;
  ctx.shadowBlur = size * 3;
  ctx.fillStyle = fill;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? size : size * 0.45;
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawWand(
  ctx: CanvasRenderingContext2D,
  hand: Joint,
  shoulder: Joint,
  scale: number,
  t: number,
): void {
  const dx = hand.x - shoulder.x;
  const dy = hand.y - shoulder.y;
  const angle = Math.atan2(dy, dx);
  const len = 30 * scale;
  const tipX = hand.x + Math.cos(angle) * len;
  const tipY = hand.y + Math.sin(angle) * len;
  ctx.save();
  // Shaft
  ctx.strokeStyle = '#3a2410';
  ctx.lineWidth = 2.2 * scale;
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(246, 196, 83, 0.6)';
  ctx.shadowBlur = 6 * scale;
  ctx.beginPath();
  ctx.moveTo(hand.x, hand.y);
  ctx.lineTo(tipX, tipY);
  ctx.stroke();
  // Glowing tip — pulsing
  const pulse = 0.5 + 0.5 * Math.sin(t * 8);
  ctx.shadowColor = '#fff5d4';
  ctx.shadowBlur = 14 * scale * (0.6 + pulse * 0.6);
  ctx.fillStyle = '#fff5d4';
  ctx.beginPath();
  ctx.arc(tipX, tipY, (2 + pulse * 1.5) * scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawCape(
  ctx: CanvasRenderingContext2D,
  v: FighterJoints,
  scale: number,
  t: number,
  alpha: number,
): void {
  const segments = 4;
  const seg: Joint[] = [];
  const startX = v.chest.x + v.facing * -4 * scale;
  const startY = v.chest.y + 2 * scale;
  const sway = Math.sin(t * 2.6) * 4 * scale;
  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const drop = i * 9 * scale;
    seg.push({
      x: startX - v.facing * f * 16 * scale + sway * f,
      y: startY + drop + Math.sin(t * 3 + i * 0.5) * 1.5 * scale,
    });
  }
  ctx.save();
  ctx.globalAlpha = 0.6 * alpha;
  ctx.strokeStyle = 'rgba(120, 14, 38, 0.85)';
  ctx.lineWidth = 8 * scale;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(255, 60, 110, 0.55)';
  ctx.shadowBlur = 10 * scale;
  ctx.beginPath();
  ctx.moveTo(seg[0].x, seg[0].y);
  for (let i = 1; i < seg.length; i++) {
    ctx.lineTo(seg[i].x, seg[i].y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawShadow(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number): void {
  ctx.save();
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = '#020610';
  ctx.beginPath();
  ctx.ellipse(x, y + 1 * scale, 18 * scale, 5 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawStuckSword(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number): void {
  ctx.save();
  // Blade buried 14% into floor at angle
  const angle = -Math.PI / 2 + 0.15;
  const len = 50 * scale;
  const baseX = x;
  const baseY = y + 7 * scale;
  const tipX = baseX + Math.cos(angle) * len;
  const tipY = baseY + Math.sin(angle) * len;
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(246, 196, 83, 0.7)';
  ctx.shadowBlur = 10 * scale;
  ctx.strokeStyle = 'rgba(123, 78, 6, 0.55)';
  ctx.lineWidth = 5 * scale;
  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.lineTo(tipX, tipY);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(246, 196, 83, 0.9)';
  ctx.lineWidth = 3 * scale;
  ctx.stroke();
  ctx.shadowBlur = 6 * scale;
  ctx.strokeStyle = '#fffbe5';
  ctx.lineWidth = 1.4 * scale;
  ctx.stroke();
  // Cross-guard
  const guardAngle = angle + Math.PI / 2;
  ctx.strokeStyle = '#ffe9a8';
  ctx.lineWidth = 3 * scale;
  ctx.beginPath();
  ctx.moveTo(tipX + Math.cos(guardAngle) * 6 * scale, tipY + Math.sin(guardAngle) * 6 * scale);
  ctx.lineTo(tipX - Math.cos(guardAngle) * 6 * scale, tipY - Math.sin(guardAngle) * 6 * scale);
  ctx.stroke();
  // Floor crack
  ctx.strokeStyle = 'rgba(246, 196, 83, 0.4)';
  ctx.lineWidth = 1 * scale;
  ctx.beginPath();
  ctx.moveTo(baseX - 14 * scale, baseY + 2 * scale);
  ctx.lineTo(baseX, baseY);
  ctx.lineTo(baseX + 12 * scale, baseY + 1 * scale);
  ctx.stroke();
  ctx.restore();
}

function drawSpellBolt(
  ctx: CanvasRenderingContext2D,
  from: Joint,
  to: Joint,
  t: number,
  fireT: number,
  scale: number,
): void {
  const age = t - fireT;
  const alpha = age < 0.05 ? age / 0.05 : Math.max(0, 1 - (age - 0.4) / 0.3);
  if (alpha <= 0) return;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  const segments = 14;
  const points: Joint[] = [];
  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const px = from.x + dx * f;
    const py = from.y + dy * f;
    const jitter = Math.sin(t * 60 + i * 1.7) * 14 * scale * (1 - Math.abs(f - 0.5) * 1.6);
    const nx = -dy / dist;
    const ny = dx / dist;
    points.push({ x: px + nx * jitter, y: py + ny * jitter });
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Outer wide glow
  ctx.strokeStyle = 'rgba(123, 78, 6, 0.5)';
  ctx.lineWidth = 16 * scale;
  ctx.shadowColor = 'rgba(246, 196, 83, 0.9)';
  ctx.shadowBlur = 24 * scale;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  points.slice(1).forEach((p) => ctx.lineTo(p.x, p.y));
  ctx.stroke();
  // Mid bright
  ctx.strokeStyle = 'rgba(246, 196, 83, 0.95)';
  ctx.lineWidth = 8 * scale;
  ctx.shadowBlur = 14 * scale;
  ctx.stroke();
  // Hot core
  ctx.strokeStyle = '#fffbe5';
  ctx.lineWidth = 2.4 * scale;
  ctx.shadowBlur = 8 * scale;
  ctx.stroke();
  ctx.restore();
}

function drawMagicPoof(ctx: CanvasRenderingContext2D, at: Joint, age: number, scale: number): void {
  const p = clamp(age / 0.6, 0, 1);
  const radius = (4 + p * 26) * scale;
  ctx.save();
  ctx.globalAlpha = (1 - p) * 0.85;
  // Sparkles ring
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const r = radius * (0.7 + Math.sin(age * 20 + i) * 0.2);
    const x = at.x + Math.cos(a) * r;
    const y = at.y + Math.sin(a) * r;
    drawStar(ctx, x, y, 1.6 * scale, '#fff5d4', '#f6c453');
  }
  ctx.restore();
}

// =====================================================================
// Math helpers
// =====================================================================

function bendPoint(a: Joint, b: Joint, bend: number, t: number): Joint {
  const x = a.x + (b.x - a.x) * t;
  const y = a.y + (b.y - a.y) * t;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: x + (-dy / len) * bend, y: y + (dx / len) * bend };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Silence noisy unused-var diagnostics for params kept for API symmetry.
void FPS_TARGET;
