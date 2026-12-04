import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import PublicTracking from './components/PublicTracking';
import ChristmasTheme from './components/ChristmasTheme';

function App() {
  return (
    <BrowserRouter>
      {/* Apariencia navideña global (activa en diciembre y se apaga sola el 1 de enero) */}
      <ChristmasTheme />

      <Routes>
        {/* Ruta principal: Te lleva al Login por defecto */}
        <Route path="/" element={<Navigate to="/login" />} />
        
        {/* Pantallas de uso interno */}
        <Route path="/login" element={<Login />} />
        <Route path="/dashboard" element={<Dashboard />} />

        {/* 2. NUEVA RUTA PÚBLICA DE SEGUIMIENTO */}
        <Route path="/track/:token" element={<PublicTracking />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;