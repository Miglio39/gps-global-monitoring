// src/components/HiddenHistoryManager.jsx
import React, { useState } from 'react';
import { parseHiddenRanges } from '../utils/historyFilter';

const BASE_URL = 'https://api.globalmonitorgps.com';

export default function HiddenHistoryManager({
  devices,
  token,
  currentUser,
  onDeviceUpdated
}) {
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [untilToday, setUntilToday] = useState(true);
  const [hideForAdmin, setHideForAdmin] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  if (!currentUser?.administrator) return null;

  const saveDeviceRanges = async (device, updatedRanges) => {
    setIsSaving(true);
    try {
      const updatedAttributes = { ...(device.attributes || {}) };
      if (updatedRanges.length === 0) {
        delete updatedAttributes.hiddenRangesJson;
      } else {
        updatedAttributes.hiddenRangesJson = JSON.stringify(updatedRanges);
      }

      const res = await fetch(`${BASE_URL}/api/devices/${device.id}`, {
        method: 'PUT',
        headers: {
          Authorization: `Basic ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({ ...device, attributes: updatedAttributes })
      });

      if (!res.ok) {
        const errText = await res.text();
        alert(`Error guardando en Traccar (${res.status}): ${errText}`);
        return false;
      }

      const savedDevice = await res.json();
      if (onDeviceUpdated) onDeviceUpdated(savedDevice);
      return true;
    } catch (err) {
      console.error(err);
      alert('Error de conexión con el servidor.');
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddRule = async (e) => {
    e.preventDefault();
    if (!selectedDeviceId || !fromDate) {
      return alert('Selecciona un vehículo y la fecha inicial.');
    }
    if (!untilToday && (!toDate || toDate < fromDate)) {
      return alert('La fecha final debe ser igual o posterior a la fecha inicial.');
    }

    const device = devices.find((d) => String(d.id) === String(selectedDeviceId));
    if (!device) return;

    const currentRanges = parseHiddenRanges(device);
    const newRule = {
      id: `hide_${Date.now()}`,
      from: fromDate,
      to: untilToday ? '' : toDate,
      hideForAdmin,
      createdAt: new Date().toISOString()
    };

    const ok = await saveDeviceRanges(device, [...currentRanges, newRule]);
    if (ok) {
      alert(`Historial ocultado correctamente para ${device.name}.`);
      setFromDate('');
      setToDate('');
    }
  };

  const handleRemoveRule = async (device, ruleId) => {
    if (!window.confirm(`¿Restaurar ese rango de historial para ${device.name}?`)) return;
    const remaining = parseHiddenRanges(device).filter((r) => r.id !== ruleId);
    await saveDeviceRanges(device, remaining);
  };

  const activeRules = devices.flatMap((device) =>
    parseHiddenRanges(device).map((rule) => ({ device, rule }))
  );

  return (
    <div style={styles.card}>
      <h3 style={styles.title}>Control de Visibilidad de Historial (Solo Administrador)</h3>
      <p style={styles.subtitle}>
        Oculta recorridos, informes y alertas para los usuarios sin borrar información de la base de datos.
      </p>

      <form onSubmit={handleAddRule} style={styles.form}>
        <div style={{ flex: 1, minWidth: '180px' }}>
          <label style={styles.label}>Vehículo / Placa:</label>
          <select
            required
            value={selectedDeviceId}
            onChange={(e) => setSelectedDeviceId(e.target.value)}
            style={styles.input}
          >
            <option value="">-- Seleccionar --</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </div>

        <div style={{ minWidth: '160px' }}>
          <label style={styles.label}>Ocultar desde:</label>
          <input
            type="date"
            required
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            style={{ ...styles.input, colorScheme: 'dark' }}
          />
        </div>

        <div style={{ minWidth: '160px' }}>
          <label style={styles.label}>Ocultar hasta:</label>
          <input
            type="date"
            disabled={untilToday}
            required={!untilToday}
            value={untilToday ? '' : toDate}
            onChange={(e) => setToDate(e.target.value)}
            style={{ ...styles.input, colorScheme: 'dark', opacity: untilToday ? 0.4 : 1 }}
          />
        </div>

        <div style={styles.checks}>
          <label style={styles.checkLabel}>
            <input
              type="checkbox"
              checked={untilToday}
              onChange={(e) => setUntilToday(e.target.checked)}
            />
            Hasta la fecha (en adelante)
          </label>
          <label style={styles.checkLabel}>
            <input
              type="checkbox"
              checked={hideForAdmin}
              onChange={(e) => setHideForAdmin(e.target.checked)}
            />
            Ocultar también a Admin (para exportar Excel limpio)
          </label>
        </div>

        <button type="submit" disabled={isSaving} style={styles.btnPrimary}>
          {isSaving ? 'Guardando...' : 'Ocultar Historial'}
        </button>
      </form>

      <div style={{ marginTop: '20px', overflowX: 'auto' }}>
        <table style={styles.table}>
          <thead>
            <tr style={{ color: 'white', fontSize: '13px' }}>
              <th style={styles.th}>Vehículo</th>
              <th style={styles.th}>Desde</th>
              <th style={styles.th}>Hasta</th>
              <th style={styles.th}>Alcance</th>
              <th style={styles.th}>Acción</th>
            </tr>
          </thead>
          <tbody>
            {activeRules.length === 0 ? (
              <tr>
                <td colSpan="5" style={styles.empty}>
                  No hay días ocultos configurados en ningún vehículo.
                </td>
              </tr>
            ) : (
              activeRules.map(({ device, rule }) => (
                <tr key={`${device.id}_${rule.id}`} style={{ borderBottom: '1px solid #1F2937' }}>
                  <td style={{ ...styles.td, color: '#3B82F6', fontWeight: 'bold' }}>{device.name}</td>
                  <td style={styles.td}>{rule.from}</td>
                  <td style={styles.td}>{rule.to || 'Hasta la fecha (continuo)'}</td>
                  <td style={styles.td}>{rule.hideForAdmin ? 'Clientes y Admin' : 'Solo Clientes'}</td>
                  <td style={styles.td}>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => handleRemoveRule(device, rule.id)}
                      style={styles.btnRestore}
                    >
                      Restaurar
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const styles = {
  card: { backgroundColor: '#111827', padding: '20px', borderRadius: '12px', border: '1px solid #1F2937', marginTop: '20px' },
  title: { margin: '0 0 6px 0', color: 'white', fontSize: '16px' },
  subtitle: { margin: '0 0 16px 0', color: '#9CA3AF', fontSize: '13px' },
  form: { display: 'flex', gap: '15px', flexWrap: 'wrap', alignItems: 'flex-end' },
  label: { color: '#9CA3AF', fontSize: '12px', fontWeight: 'bold', display: 'block', marginBottom: '5px' },
  input: { backgroundColor: '#0B1120', border: '1px solid #1F2937', borderRadius: '6px', padding: '9px', color: 'white', width: '100%', boxSizing: 'border-box' },
  checks: { display: 'flex', flexDirection: 'column', gap: '6px', justifyContent: 'center' },
  checkLabel: { color: '#D1D5DB', fontSize: '12px', display: 'flex', gap: '6px', alignItems: 'center' },
  btnPrimary: { backgroundColor: '#EF4444', color: 'white', border: 'none', padding: '10px 18px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' },
  btnRestore: { backgroundColor: '#10B981', color: 'white', border: 'none', padding: '6px 12px', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', fontWeight: 'bold' },
  table: { width: '100%', borderCollapse: 'collapse', textAlign: 'left', color: '#9CA3AF' },
  th: { padding: '10px', borderBottom: '1px solid #1F2937' },
  td: { padding: '10px', fontSize: '13px' },
  empty: { padding: '20px', textAlign: 'center', color: '#6B7280', fontSize: '13px' }
};