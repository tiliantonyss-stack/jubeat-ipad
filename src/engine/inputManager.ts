export const PANEL_KEY_LABELS: readonly string[] = [
  '1', '2', '3', '4',
  'Q', 'W', 'E', 'R',
  'A', 'S', 'D', 'F',
  'Z', 'X', 'C', 'V',
];

const KEY_TO_PANEL: Record<string, number> = {
  Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3,
  KeyQ: 4, KeyW: 5, KeyE: 6, KeyR: 7,
  KeyA: 8, KeyS: 9, KeyD: 10, KeyF: 11,
  KeyZ: 12, KeyX: 13, KeyC: 14, KeyV: 15,
};

export interface PanelPressState {
  active: boolean;
  lastPressPerfMs: number;
}

export class InputManager {
  private canvas: HTMLCanvasElement;
  private onPanelDown: (panel: number) => void;
  private activeTouches = new Map<number, number>(); // touchId -> panel
  private activeKeys = new Set<string>();
  private mousePanel: number | null = null;
  private lastTouchPerfMs = -10000;

  private panelStates: PanelPressState[] = Array.from({ length: 16 }, () => ({
    active: false,
    lastPressPerfMs: -10000,
  }));

  private enabled = true;
  private gridPadding = 12;

  constructor(canvas: HTMLCanvasElement, onPanelDown: (panel: number) => void) {
    this.canvas = canvas;
    this.onPanelDown = onPanelDown;
    this.bindEvents();
  }

  setGridPadding(px: number): void {
    this.gridPadding = px;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.activeTouches.clear();
      this.activeKeys.clear();
      this.mousePanel = null;
      this.recomputePressedStates();
    }
  }

  getPanelStates(): readonly PanelPressState[] {
    return this.panelStates;
  }

  private getPanelFromClientPoint(clientX: number, clientY: number): number | null {
    const rect = this.canvas.getBoundingClientRect();
    const pad = this.gridPadding;
    const innerWidth = rect.width - pad * 2;
    const innerHeight = rect.height - pad * 2;
    if (innerWidth <= 0 || innerHeight <= 0) return null;

    const x = clientX - rect.left - pad;
    const y = clientY - rect.top - pad;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null;

    const col = Math.min(3, Math.max(0, Math.floor((x / innerWidth) * 4)));
    const row = Math.min(3, Math.max(0, Math.floor((y / innerHeight) * 4)));
    return row * 4 + col;
  }

  private triggerPanelDown(panel: number): void {
    this.panelStates[panel].lastPressPerfMs = performance.now();
    this.panelStates[panel].active = true;
    if (this.enabled) {
      this.onPanelDown(panel);
    }
  }

  private recomputePressedStates(): void {
    for (let i = 0; i < 16; i++) {
      this.panelStates[i].active = false;
    }
    for (const p of this.activeTouches.values()) {
      this.panelStates[p].active = true;
    }
    for (const code of this.activeKeys) {
      const p = KEY_TO_PANEL[code];
      if (p !== undefined) this.panelStates[p].active = true;
    }
    if (this.mousePanel !== null) {
      this.panelStates[this.mousePanel].active = true;
    }
  }

  private handleTouchStart = (e: TouchEvent): void => {
    e.preventDefault();
    this.lastTouchPerfMs = performance.now();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const touch = e.changedTouches[i];
      const panel = this.getPanelFromClientPoint(touch.clientX, touch.clientY);
      if (panel !== null) {
        this.activeTouches.set(touch.identifier, panel);
        this.triggerPanelDown(panel);
      }
    }
    this.recomputePressedStates();
  };

  private handleTouchMove = (e: TouchEvent): void => {
    e.preventDefault();
    this.lastTouchPerfMs = performance.now();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const touch = e.changedTouches[i];
      const prevPanel = this.activeTouches.get(touch.identifier);
      const nextPanel = this.getPanelFromClientPoint(touch.clientX, touch.clientY);
      if (nextPanel === null) {
        this.activeTouches.delete(touch.identifier);
      } else if (nextPanel !== prevPanel) {
        // Classic jubeat slide feel: sliding a finger into an adjacent panel triggers that panel!
        this.activeTouches.set(touch.identifier, nextPanel);
        this.triggerPanelDown(nextPanel);
      }
    }
    this.recomputePressedStates();
  };

  private handleTouchEnd = (e: TouchEvent): void => {
    e.preventDefault();
    this.lastTouchPerfMs = performance.now();
    for (let i = 0; i < e.changedTouches.length; i++) {
      this.activeTouches.delete(e.changedTouches[i].identifier);
    }
    this.recomputePressedStates();
  };

  private handleMouseDown = (e: MouseEvent): void => {
    // Ignore synthetic mouse events emitted by iOS Safari right after touch events
    if (performance.now() - this.lastTouchPerfMs < 500) return;
    if (e.button !== 0) return;
    const panel = this.getPanelFromClientPoint(e.clientX, e.clientY);
    if (panel !== null) {
      this.mousePanel = panel;
      this.triggerPanelDown(panel);
      this.recomputePressedStates();
    }
  };

  private handleMouseUp = (): void => {
    if (this.mousePanel !== null) {
      this.mousePanel = null;
      this.recomputePressedStates();
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    const panel = KEY_TO_PANEL[e.code];
    if (panel === undefined) return;
    e.preventDefault();
    this.activeKeys.add(e.code);
    this.triggerPanelDown(panel);
    this.recomputePressedStates();
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (this.activeKeys.delete(e.code)) {
      this.recomputePressedStates();
    }
  };

  private bindEvents(): void {
    this.canvas.addEventListener('touchstart', this.handleTouchStart, { passive: false });
    this.canvas.addEventListener('touchmove', this.handleTouchMove, { passive: false });
    this.canvas.addEventListener('touchend', this.handleTouchEnd, { passive: false });
    this.canvas.addEventListener('touchcancel', this.handleTouchEnd, { passive: false });
    this.canvas.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
  }

  destroy(): void {
    this.canvas.removeEventListener('touchstart', this.handleTouchStart);
    this.canvas.removeEventListener('touchmove', this.handleTouchMove);
    this.canvas.removeEventListener('touchend', this.handleTouchEnd);
    this.canvas.removeEventListener('touchcancel', this.handleTouchEnd);
    this.canvas.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
  }
}
