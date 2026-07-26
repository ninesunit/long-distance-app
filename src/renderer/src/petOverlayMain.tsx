import React from 'react';
import ReactDOM from 'react-dom/client';
import PetOverlay from './features/pet/PetOverlay';
import PetCanvas from './features/pet/PetCanvas';
import './styles/index.css';

// Phase 1e: the canvas + Matter.js engine is now the DEFAULT. The old DOM
// overlay is kept as a fallback — opt out with localStorage 'engine' = 'dom'
// (Settings → Classic engine).
const useCanvas = localStorage.getItem('engine') !== 'dom';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{useCanvas ? <PetCanvas /> : <PetOverlay />}</React.StrictMode>
);
