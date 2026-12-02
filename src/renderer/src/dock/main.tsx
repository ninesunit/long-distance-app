import '../lib/devmock';
import React from 'react';
import ReactDOM from 'react-dom/client';
import '../styles/base.css';
import './dock.css';
import DockApp from './DockApp';
import { installUiSounds } from '../lib/sfx';

installUiSounds();
ReactDOM.createRoot(document.getElementById('root')!).render(<DockApp />);
