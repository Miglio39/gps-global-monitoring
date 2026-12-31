import React, { useState, useEffect } from 'react';
import UserManagement from './UserManagement';
import DeviceManagement from './DeviceManagement';
import HiddenHistoryManager from './HiddenHistoryManager';

export default function AdminPanel({ devices, token, currentUser, onDeviceUpdated }) {
  const [activeTab, setActiveTab] = useState(
    () => sessionStorage.getItem('adminActiveTab') || 'usuarios'
  );

  useEffect(() => {
    sessionStorage.setItem('adminActiveTab', activeTab);
  }, [activeTab]);

  return (
    <main style={{ flex: 1, padding: '20px 30px', overflowY: 'auto', backgroundColor: '#0B1120' }}>
      <style>{`
        @media (max-width: 768px) {
          .admin-tabs { flex-direction: column; }
          .admin-tab-btn { width: 100%; text-align: center; }
          .admin-main { padding: 15px 10px !important; }
        }
      `}</style>
      
      <div className="admin-main" style={{ maxWidth: '1200px', margin: '0 auto' }}>
        <h2 style={{ color: 'white', margin: '0 0 20px 0' }}>Panel de Administración Global</h2>
        
        {/* PESTAÑAS DE NAVEGACIÓN RESPONSIVAS */}
        <div className="admin-tabs" style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '25px', borderBottom: '1px solid #1F2937', paddingBottom: '15px' }}>
          <button 
            className="admin-tab-btn"
            onClick={() => setActiveTab('usuarios')} 
            style={{ ...styles.tabBtn, backgroundColor: activeTab === 'usuarios' ? '#2563EB' : 'transparent', color: activeTab === 'usuarios' ? 'white' : '#9CA3AF' }}
          >
            👥 Gestión de Usuarios y Permisos
          </button>
          <button 
            className="admin-tab-btn"
            onClick={() => setActiveTab('dispositivos')} 
            style={{ ...styles.tabBtn, backgroundColor: activeTab === 'dispositivos' ? '#10B981' : 'transparent', color: activeTab === 'dispositivos' ? 'white' : '#9CA3AF' }}
          >
            📡 Gestión de Dispositivos GPS
          </button>
          {currentUser?.administrator && (
            <button 
              className="admin-tab-btn"
              onClick={() => setActiveTab('historial')} 
              style={{ ...styles.tabBtn, backgroundColor: activeTab === 'historial' ? '#EF4444' : 'transparent', color: activeTab === 'historial' ? 'white' : '#9CA3AF' }}
            >
              🔒 Ocultar Historial
            </button>
          )}
        </div>

        {/* RENDERIZADO DINÁMICO */}
        {activeTab === 'usuarios' && <UserManagement token={token} devices={devices} />}
        {activeTab === 'dispositivos' && <DeviceManagement token={token} devices={devices} />}
        {activeTab === 'historial' && currentUser?.administrator && (
          <HiddenHistoryManager
            devices={devices}
            token={token}
            currentUser={currentUser}
            onDeviceUpdated={onDeviceUpdated}
          />
        )}
      </div>
    </main>
  );
}

const styles = {
  tabBtn: { border: 'none', padding: '12px 20px', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '14px', transition: 'all 0.2s' }
};