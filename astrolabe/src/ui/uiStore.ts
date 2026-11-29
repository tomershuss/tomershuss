/**
 * Layout state for the shell: which panels, popovers and dialogs are open. Kept separate from the
 * application store so that panel chrome never causes simulation-facing components to re-render.
 */
import { create } from 'zustand';

export type LeftTab = 'objects' | 'scenarios' | 'add';
export type PopoverId = 'view' | 'physics' | 'log' | null;
export type DialogId = 'save' | 'help' | null;
export type HelpTab = 'shortcuts' | 'physics' | 'legend';
/** auto: shown while something is selected · open: always shown · closed: hidden until the next selection. */
export type InspectorMode = 'auto' | 'open' | 'closed';

export interface Notice {
  key: number;
  text: string;
  kind?: 'info' | 'ok' | 'warn';
  actionLabel?: string;
  onAction?: () => void;
  /** Milliseconds before the notice disappears (default 5000). */
  ttl?: number;
  born: number;
}

export interface UIState {
  leftOpen: boolean;
  leftTab: LeftTab;
  inspectorMode: InspectorMode;
  popover: PopoverId;
  chartsOpen: boolean;
  dialog: DialogId;
  helpTab: HelpTab;
  searchOpen: boolean;
  /** Experiment card expanded (false = title pill only). */
  experimentOpen: boolean;
  /** Current tutorial step index, or null when the tour is not running. */
  tutorialStep: number | null;
  notices: Notice[];

  set: (patch: Partial<UIState>) => void;
  /** Open the left panel on a tab (or collapse it if that tab is already showing). */
  showLeft: (tab: LeftTab, toggle?: boolean) => void;
  togglePopover: (id: Exclude<PopoverId, null>) => void;
  toggleCharts: (open?: boolean) => void;
  openDialog: (id: DialogId, helpTab?: HelpTab) => void;
  /** Close the topmost transient surface. Returns true if something was closed. */
  dismiss: () => boolean;
  notify: (text: string, opts?: Partial<Omit<Notice, 'key' | 'text' | 'born'>>) => number;
  dropNotice: (key: number) => void;
}

let noticeKey = 1;

export const useUI = create<UIState>()((set, get) => ({
  leftOpen: false,
  leftTab: 'objects',
  inspectorMode: 'auto',
  popover: null,
  chartsOpen: false,
  dialog: null,
  helpTab: 'shortcuts',
  searchOpen: false,
  experimentOpen: false,
  tutorialStep: null,
  notices: [],

  set: (patch) => set(patch),
  showLeft: (tab, toggle = false) => set((s) => (toggle && s.leftOpen && s.leftTab === tab ? { leftOpen: false } : { leftOpen: true, leftTab: tab })),
  togglePopover: (id) => set((s) => ({ popover: s.popover === id ? null : id })),
  toggleCharts: (open) => set((s) => ({ chartsOpen: open ?? !s.chartsOpen })),
  openDialog: (id, helpTab) => set((s) => ({ dialog: id, popover: null, searchOpen: false, helpTab: helpTab ?? s.helpTab })),
  dismiss: () => {
    const s = get();
    if (s.searchOpen) { set({ searchOpen: false }); return true; }
    if (s.dialog) { set({ dialog: null }); return true; }
    if (s.popover) { set({ popover: null }); return true; }
    return false;
  },
  notify: (text, opts = {}) => {
    const key = noticeKey++;
    set((s) => ({ notices: [...s.notices.slice(-3), { key, text, born: performance.now(), ...opts }] }));
    return key;
  },
  dropNotice: (key) => set((s) => ({ notices: s.notices.filter((n) => n.key !== key) })),
}));
