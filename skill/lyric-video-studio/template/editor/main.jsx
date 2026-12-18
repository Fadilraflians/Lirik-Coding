import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './App';
import {ToastHost} from './ui';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <ToastHost>
    <App />
  </ToastHost>,
);
