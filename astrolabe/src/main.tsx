import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import * as runtime from './app/runtime';
import { useStore } from './app/store';
import { useUI } from './ui/uiStore';
import { SCENARIOS, scenarioById } from './data/scenarios';

// Handy for debugging in the console and for scripted checks.
(window as any).__astrolabe = {
  client: runtime.client, store: useStore, runtime, ui: useUI, scenarios: SCENARIOS, scenarioById,
  get renderer() { return runtime.getRenderer(); },
};

createRoot(document.getElementById('root')!).render(<App />);
