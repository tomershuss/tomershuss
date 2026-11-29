import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import * as runtime from './app/runtime';
import { useStore } from './app/store';

// Handy for debugging and scripted tests.
(window as any).__astrolabe = { client: runtime.client, store: useStore, runtime, get renderer() { return runtime.getRenderer(); } };

createRoot(document.getElementById('root')!).render(<App />);
