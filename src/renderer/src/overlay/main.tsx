import '../lib/devmock';
import React from 'react';
import ReactDOM from 'react-dom/client';
import '../styles/base.css';
import './overlay.css';
import OverlayApp from './OverlayApp';
import { preloadAll } from '../lib/sprites';

preloadAll().finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<OverlayApp />);
});
