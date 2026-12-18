import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './App';
import {ToastHost} from './ui';
import './styles.css';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {error: null};
  }
  static getDerivedStateFromError(error) {
    return {error};
  }
  render() {
    if (this.state.error) {
      return (
        <div className="center-msg">
          <p style={{color: '#ffb4c0', maxWidth: 520}}>Terjadi kesalahan tampilan: {String(this.state.error?.message || this.state.error)}</p>
          <div style={{display: 'flex', gap: 10}}>
            <button className="ghost" onClick={() => (window.location.href = '/')}>
              Kembali ke galeri
            </button>
            <button className="accent solid" onClick={() => window.location.reload()}>
              Muat ulang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <ToastHost>
      <App />
    </ToastHost>
  </ErrorBoundary>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
