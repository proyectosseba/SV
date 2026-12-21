import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';

window.location.replace('/legacy/index.html');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <div className="min-h-screen bg-gray-100 flex items-center justify-center">
      <p>Redirigiendo a la interfaz antigua...</p>
    </div>
  </React.StrictMode>
);
