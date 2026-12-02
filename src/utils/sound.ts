const SOUND_MUTED_KEY = 'nightbite_sound_muted';

type BrowserAudioContext = AudioContext & { resume: () => Promise<void> };

let sharedAudioCtx: BrowserAudioContext | null = null;
let unlockListenersInstalled = false;

function getAudioContextClass(): (new () => BrowserAudioContext) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: new () => BrowserAudioContext;
    webkitAudioContext?: new () => BrowserAudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function getOrCreateAudioContext(): BrowserAudioContext | null {
  const Ctor = getAudioContextClass();
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

export function isSoundMuted(): boolean {
  try {
    return window.localStorage.getItem(SOUND_MUTED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setSoundMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(SOUND_MUTED_KEY, muted ? 'true' : 'false');
  } catch {
    // Ignore storage access errors
  }
}

export function getCustomSound(soundKey: string): string | null {
  try {
    return window.localStorage.getItem(`nightbite_custom_sound_${soundKey}`);
  } catch {
    return null;
  }
}

export function setCustomSound(soundKey: string, dataUrl: string | null): void {
  try {
    if (dataUrl) {
      window.localStorage.setItem(`nightbite_custom_sound_${soundKey}`, dataUrl);
    } else {
      window.localStorage.removeItem(`nightbite_custom_sound_${soundKey}`);
    }
  } catch {
    // Ignore storage errors
  }
}

export function unlockNotificationAudio(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {
      // Browser may still require a direct user gesture
    });
  }
}

function installGlobalUnlockListeners(): void {
  if (typeof window === 'undefined' || unlockListenersInstalled) return;
  unlockListenersInstalled = true;

  const handleGesture = () => {
    unlockNotificationAudio();
  };

  window.addEventListener('pointerdown', handleGesture, { passive: true });
  window.addEventListener('keydown', handleGesture, { passive: true });
  window.addEventListener('touchstart', handleGesture, { passive: true });
}

installGlobalUnlockListeners();

interface ToneStep {
  freq: number;
  startOffset: number;
  duration: number;
  gain: number;
  type?: OscillatorType;
}

function playToneSequence(steps: ToneStep[]): void {
  if (isSoundMuted()) return;
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  const trigger = () => {
    const baseTime = ctx.currentTime + 0.01;
    for (const step of steps) {
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      const start = baseTime + step.startOffset;
      const end = start + step.duration;

      osc.type = step.type ?? 'sine';
      osc.frequency.setValueAtTime(step.freq, start);

      gainNode.gain.setValueAtTime(0.0001, start);
      gainNode.gain.exponentialRampToValueAtTime(step.gain, start + 0.015);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(gainNode);
      gainNode.connect(ctx.destination);

      osc.start(start);
      osc.stop(end + 0.02);
    }
  };

  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(() => {
        if (ctx.state === 'running') {
          trigger();
        }
      })
      .catch(() => {
        // Autoplay blocked prior to first user interaction
      });
    return;
  }

  trigger();
}

function playNotification(soundKey: string, fallbackTones: ToneStep[]): void {
  if (isSoundMuted()) return;
  const custom = getCustomSound(soundKey);
  if (custom) {
    try {
      const audio = new Audio(custom);
      audio.volume = 0.9;
      void audio.play().catch(() => {
        playToneSequence(fallbackTones);
      });
      return;
    } catch {
      playToneSequence(fallbackTones);
      return;
    }
  }
  playToneSequence(fallbackTones);
}

/** Crisp double-chime ping when a new customer order arrives on Admin Dashboard */
export function playNewOrderAdminPing(): void {
  playNotification('admin_order_accepted', [
    { freq: 880, startOffset: 0, duration: 0.16, gain: 0.22, type: 'triangle' },
    { freq: 1174.66, startOffset: 0.12, duration: 0.28, gain: 0.24, type: 'sine' },
    { freq: 1760, startOffset: 0.12, duration: 0.22, gain: 0.08, type: 'sine' },
  ]);
}

/** Admin collection completed chime */
export function playAdminCollectionCompletedPing(): void {
  playNotification('admin_order_completed', [
    { freq: 523.25, startOffset: 0, duration: 0.12, gain: 0.2, type: 'sine' },
    { freq: 783.99, startOffset: 0.1, duration: 0.25, gain: 0.22, type: 'sine' },
  ]);
}

/** Clean confirmation ping when a customer places an order */
export function playOrderPlacedPing(): void {
  playToneSequence([
    { freq: 659.25, startOffset: 0, duration: 0.12, gain: 0.18, type: 'sine' },
    { freq: 987.77, startOffset: 0.1, duration: 0.24, gain: 0.2, type: 'sine' },
  ]);
}

/** Bright ascending 3-note chime when customer's order is confirmed/accepted */
export function playOrderConfirmedPing(): void {
  playNotification('user_order_accept', [
    { freq: 587.33, startOffset: 0, duration: 0.11, gain: 0.18, type: 'sine' },
    { freq: 880, startOffset: 0.09, duration: 0.12, gain: 0.2, type: 'sine' },
    { freq: 1174.66, startOffset: 0.19, duration: 0.3, gain: 0.22, type: 'sine' },
  ]);
}

/** Clear descending 2-tone ping when customer's order is rejected */
export function playOrderRejectedPing(): void {
  playNotification('user_order_reject', [
    { freq: 523.25, startOffset: 0, duration: 0.15, gain: 0.2, type: 'triangle' },
    { freq: 349.23, startOffset: 0.14, duration: 0.28, gain: 0.2, type: 'triangle' },
  ]);
}

/** Customer order completed chime */
export function playOrderCompletedPing(): void {
  playNotification('user_order_completed', [
    { freq: 659.25, startOffset: 0, duration: 0.14, gain: 0.2, type: 'sine' },
    { freq: 1318.5, startOffset: 0.12, duration: 0.3, gain: 0.24, type: 'sine' },
  ]);
}

/** Double alert ping when customer's order expires */
export function playOrderExpiredPing(): void {
  playToneSequence([
    { freq: 440, startOffset: 0, duration: 0.14, gain: 0.18, type: 'triangle' },
    { freq: 329.63, startOffset: 0.15, duration: 0.26, gain: 0.18, type: 'triangle' },
  ]);
}
