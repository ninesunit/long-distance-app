import '../lib/devmock';
import React from 'react';
import ReactDOM from 'react-dom/client';
import '../styles/base.css';
import './hub.css';
import './pages.css';
import HubApp from './HubApp';
import { installUiSounds } from '../lib/sfx';
import { preloadAll } from '../lib/sprites';

installUiSounds();
preloadAll();
ReactDOM.createRoot(document.getElementById('root')!).render(<HubApp />);
