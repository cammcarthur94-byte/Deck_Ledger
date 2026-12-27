import '@/src/lib/uuidPolyfill';
import {createRoot} from 'react-dom/client';
import {ToastProvider} from '@/src/components/ui/ToastProvider';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ToastProvider>
    <App />
  </ToastProvider>,
);
