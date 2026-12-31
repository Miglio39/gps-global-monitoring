import React, { useState, useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap, Polyline } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { getEffectiveQueryRange, filterHiddenRecords } from '../utils/historyFilter';

// CONSTANTES FÍSICAS UNIFICADAS (Idénticas a Reports.jsx)
const MAX_REAL_SPEED_KMH = 160;
const MIN_MOVING_SPEED_KMH = 3;
const MAX_SIGNAL_GAP_DIST_MS = 1800000; // Hasta 30 min para huecos en carretera rural

const getLocalDateStr = (isoString) => {
  if (!isoString) return '';
  const d = new Date(isoString);
  return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1)
    .toString()
    .padStart(2, '0')}/${d.getFullYear()}`;
};

const compareDateStr = (aStr, bStr) => {
  const [d1, m1, y1] = aStr.split('/');
  const [d2, m2, y2] = bStr.split('/');
  return new Date(y1, m1 - 1, d1) - new Date(y2, m2 - 1, d2);
};

const haversineMeters = (lat1, lon1, lat2, lon2) => {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

// Sanitizador universal de ruta (elimina coordenadas 0,0, picos >160 km/h y saltos imposibles)
const sanitizeRoute = (rawRoute) => {
  if (!Array.isArray(rawRoute) || rawRoute.length === 0) return [];

  const sorted = [...rawRoute]
    .filter((pos) => pos && pos.fixTime)
    .sort((a, b) => new Date(a.fixTime).getTime() - new Date(b.fixTime).getTime());

  const clean = [];
  for (let i = 0; i < sorted.length; i++) {
    const pos = sorted[i];
    const lat = Number(pos.latitude);
    const lon = Number(pos.longitude);
    const speedKmh = (Number(pos.speed) || 0) * 1.852;

    if (Number.isNaN(lat) || Number.isNaN(lon) || (lat === 0 && lon === 0)) continue;
    if (speedKmh > MAX_REAL_SPEED_KMH) continue;

    if (clean.length > 0) {
      const prev = clean[clean.length - 1];
      const dtSec = (new Date(pos.fixTime).getTime() - new Date(prev.fixTime).getTime()) / 1000;
      const distM = haversineMeters(prev.latitude, prev.longitude, lat, lon);

      if (dtSec === 0 && distM > 20) continue;
      if (dtSec > 0 && dtSec <= 1800) {
        const impliedKmh = (distM / dtSec) * 3.6;
        if (impliedKmh > MAX_REAL_SPEED_KMH + 20) continue;
      }
    }

    clean.push(pos);
  }
  return clean;
};

// Cálculo de kilometraje real (total + desglose diario en hora local) desde /api/reports/route
const calculateMileageFromRoute = (cleanRoute) => {
  const byDay = {};
  let totalDistanceM = 0;
  let prevPos = null;

  cleanRoute.forEach((pos) => {
    const dateStr = getLocalDateStr(pos.fixTime);
    const speedKmh = (Number(pos.speed) || 0) * 1.852;

    if (!byDay[dateStr]) {
      byDay[dateStr] = {
        dateStr,
        distanceM: 0,
        firstTime: pos.fixTime,
        firstLat: pos.latitude,
        firstLon: pos.longitude
      };
    }

    if (prevPos) {
      const dtMs = new Date(pos.fixTime).getTime() - new Date(prevPos.fixTime).getTime();
      const prevSpeedKmh = (Number(prevPos.speed) || 0) * 1.852;

      if (dtMs > 0 && dtMs <= MAX_SIGNAL_GAP_DIST_MS) {
        const distM = haversineMeters(
          prevPos.latitude,
          prevPos.longitude,
          pos.latitude,
          pos.longitude
        );
        const isRealMovement =
          ((speedKmh >= MIN_MOVING_SPEED_KMH || prevSpeedKmh >= MIN_MOVING_SPEED_KMH) && distM >= 2) ||
          distM >= 25;

        if (isRealMovement) {
          byDay[dateStr].distanceM += distM;
          totalDistanceM += distM;
        }
      }
    }

    prevPos = pos;
  });

  const dailyList = Object.values(byDay)
    .filter((d) => d.distanceM >= 50)
    .sort((a, b) => compareDateStr(a.dateStr, b.dateStr));

  return {
    totalKm: totalDistanceM / 1000,
    dailyList
  };
};

function ChangeView({ center }) {
  const map = useMap();
  useEffect(() => {
    if (center && center.length === 2) {
      map.setView(center, map.getZoom());
    }
  }, [center, map]);
  return null;
}

export default function Alerts({ devices, token, currentUser }) {
  const [reportConfig, setReportConfig] = useState({
    deviceId: '',
    from: '',
    to: '',
    speedLimit: 80,
    alertType: 'overspeed'
  });
  const [quickRange, setQuickRange] = useState('today');

  const [alertData, setAlertData] = useState([]);
  const [routeCoords, setRouteCoords] = useState([]);
  const [isFetching, setIsFetching] = useState(false);
  const [mapCenter, setMapCenter] = useState([4.142, -73.626]);

  const BASE_URL = 'https://api.globalmonitorgps.com';

  const createAlertMarker = (title, color) => {
    const html = `
      <div style="display: flex; flex-direction: column; align-items: center; margin-top: -15px;">
        <span style="background: ${color}; color: white; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: bold; white-space: nowrap; box-shadow: 0 2px 4px rgba(0,0,0,0.3); margin-bottom: 3px;">
          ${title}
        </span>
        <div style="width: 14px; height: 14px; background: white; border: 3px solid ${color}; border-radius: 50%; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 4px rgba(0,0,0,0.3);">
          <div style="width: 4px; height: 4px; background: ${color}; border-radius: 50%;"></div>
        </div>
      </div>
    `;
    return L.divIcon({
      className: 'traccar-alert-icon',
      html: html,
      iconSize: [20, 30],
      iconAnchor: [10, 25],
      popupAnchor: [0, -25]
    });
  };

  const handleRangeChange = (rangeValue) => {
    setQuickRange(rangeValue);
    if (rangeValue === 'custom') return;

    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const date = now.getDate();

    let start, end;

    if (rangeValue === 'today') {
      start = new Date(year, month, date, 0, 0, 0, 0);
      end = new Date(year, month, date, 23, 59, 59, 999);
    } else if (rangeValue === 'yesterday') {
      start = new Date(year, month, date - 1, 0, 0, 0, 0);
      end = new Date(year, month, date - 1, 23, 59, 59, 999);
    } else if (rangeValue === 'thisMonth') {
      start = new Date(year, month, 1, 0, 0, 0, 0);
      end = new Date(year, month, date, 23, 59, 59, 999);
    } else if (rangeValue === 'lastMonth') {
      start = new Date(year, month - 1, 1, 0, 0, 0, 0);
      end = new Date(year, month, 0, 23, 59, 59, 999);
    }

    const format = (d) =>
      `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}-${d
        .getDate()
        .toString()
        .padStart(2, '0')}T${d.getHours().toString().padStart(2, '0')}:${d
        .getMinutes()
        .toString()
        .padStart(2, '0')}`;

    setReportConfig((prev) => ({ ...prev, from: format(start), to: format(end) }));
  };

  useEffect(() => {
    handleRangeChange('today');
  }, []);

  const handleFetchAlerts = async (e) => {
    e.preventDefault();
    if (!reportConfig.deviceId || !reportConfig.from || !reportConfig.to) {
      alert('Por favor completa todos los filtros.');
      return;
    }

    setIsFetching(true);
    setAlertData([]);
    setRouteCoords([]);

    try {
      const isAdmin = Boolean(currentUser?.administrator);
      const selectedDevice = devices.find((d) => String(d.id) === String(reportConfig.deviceId));

      const rawFromDate = new Date(reportConfig.from);
      const rawToDate = new Date(reportConfig.to);
      if (reportConfig.to && reportConfig.to.endsWith('23:59')) {
        rawToDate.setSeconds(59, 999);
      }

      // 🔒 Filtro de historial oculto antes de consultar Traccar
      const effective = getEffectiveQueryRange(rawFromDate, rawToDate, selectedDevice, isAdmin);
      if (effective.skipFetch) {
        if (reportConfig.alertType === 'daily_mileage') {
          alert('No se encontraron recorridos en el rango seleccionado.');
        } else {
          alert('No se encontraron alertas de este tipo en el rango seleccionado.');
        }
        setIsFetching(false);
        return;
      }

      const fromIso = encodeURIComponent(effective.fromDate.toISOString());
      const toIso = encodeURIComponent(effective.toDate.toISOString());
      const headers = { Authorization: `Basic ${token}`, Accept: 'application/json' };

      const urlRoute = `${BASE_URL}/api/reports/route?deviceId=${reportConfig.deviceId}&from=${fromIso}&to=${toIso}`;
      const resRoute = await fetch(urlRoute, { headers });
      const fetchedRoute = resRoute.ok ? await resRoute.json() : [];
      const rawRoute = filterHiddenRecords(
        fetchedRoute,
        selectedDevice,
        isAdmin,
        (pos) => pos.fixTime
      );
      const cleanRoute = sanitizeRoute(rawRoute);

      let foundAlerts = [];

      // 🔥 LÓGICA: Kilometraje Diario (100% desde telemetría limpia /route)
      if (reportConfig.alertType === 'daily_mileage') {
        if (cleanRoute.length === 0) {
          alert('No se encontraron recorridos en el rango seleccionado.');
          setIsFetching(false);
          return;
        }

        const { totalKm, dailyList } = calculateMileageFromRoute(cleanRoute);
        const mileageAlerts = [];

        // Fila resumen del periodo completo
        mileageAlerts.push({
          id: 'km-total',
          type: 'Kilometraje Total',
          desc: `Total en el periodo: ${totalKm.toFixed(2)} km`,
          time: cleanRoute[0].fixTime,
          lat: cleanRoute[0].latitude,
          lon: cleanRoute[0].longitude,
          color: '#3B82F6'
        });

        // Si el rango abarca varios días con movimiento, añade el desglose diario
        if (dailyList.length > 1) {
          dailyList.forEach((day, idx) => {
            mileageAlerts.push({
              id: `km-day-${idx}`,
              type: `Día ${day.dateStr}`,
              desc: `Recorrido diario: ${(day.distanceM / 1000).toFixed(2)} km`,
              time: day.firstTime,
              lat: day.firstLat,
              lon: day.firstLon,
              color: '#10B981'
            });
          });
        }

        setAlertData(mileageAlerts);
        setRouteCoords(cleanRoute.map((p) => [p.latitude, p.longitude]));
        setMapCenter([cleanRoute[0].latitude, cleanRoute[0].longitude]);
        setIsFetching(false);
        return;
      }

      // 🔥 LÓGICA: Exceso de Velocidad General (sobre ruta limpia <= 160 km/h)
      if (reportConfig.alertType === 'overspeed') {
        const limit = parseFloat(reportConfig.speedLimit) || 80;
        foundAlerts = cleanRoute
          .filter((pos) => (Number(pos.speed) || 0) * 1.852 > limit)
          .map((pos) => ({
            id: pos.id,
            type: 'Exceso de Velocidad',
            time: pos.fixTime,
            lat: pos.latitude,
            lon: pos.longitude,
            desc: `${((Number(pos.speed) || 0) * 1.852).toFixed(1)} km/h (Límite Global: ${limit})`,
            color: '#EF4444'
          }));
      }

      // 🔥 LÓGICA: Velocidad DENTRO de Geocerca Automática (sobre ruta limpia)
      else if (reportConfig.alertType === 'geofence_overspeed') {
        let geofencesMap = {};
        try {
          const resGeo = await fetch(`${BASE_URL}/api/geofences`, { headers });
          if (resGeo.ok) {
            const geofences = await resGeo.json();
            geofences.forEach((g) => {
              const geoLimit = g.attributes?.speedLimitKmh
                ? Number(g.attributes.speedLimitKmh)
                : null;
              geofencesMap[g.id] = { name: g.name, limit: geoLimit };
            });
          }
        } catch (err) {
          console.warn('No se pudieron cargar las geocercas');
        }

        foundAlerts = cleanRoute.reduce((acc, pos) => {
          if (!pos.geofenceIds || pos.geofenceIds.length === 0) return acc;

          const speedKmh = (Number(pos.speed) || 0) * 1.852;
          const triggeredGeofences = [];

          pos.geofenceIds.forEach((id) => {
            const geo = geofencesMap[id];
            if (geo && geo.limit && speedKmh > geo.limit) {
              triggeredGeofences.push(`${geo.name} (Límite: ${geo.limit} km/h)`);
            }
          });

          if (triggeredGeofences.length > 0) {
            acc.push({
              id: pos.id,
              type: 'Infracción en Zona',
              time: pos.fixTime,
              lat: pos.latitude,
              lon: pos.longitude,
              desc: `${speedKmh.toFixed(1)} km/h en: ${triggeredGeofences.join(', ')}`,
              color: '#F97316'
            });
          }
          return acc;
        }, []);
      }

      // 🔥 LÓGICA: Eventos Nativos (Entrada/Salida, Motor, Alarmas, etc.)
      else {
        const urlEvents = `${BASE_URL}/api/reports/events?deviceId=${reportConfig.deviceId}&from=${fromIso}&to=${toIso}`;
        const resEvents = await fetch(urlEvents, { headers });
        const fetchedEvents = resEvents.ok ? await resEvents.json() : [];
        const eventsData = filterHiddenRecords(
          fetchedEvents,
          selectedDevice,
          isAdmin,
          (ev) => ev.eventTime || ev.serverTime || ev.fixTime
        );

        // Mantiene mapa con rawRoute ya filtrado para no perder referencias de positionId
        const posMap = {};
        rawRoute.forEach((p) => {
          posMap[p.id] = p;
        });

        const filteredEvents = eventsData.filter((ev) => ev.type === reportConfig.alertType);

        foundAlerts = filteredEvents.map((ev) => {
          const pos = posMap[ev.positionId] || {};
          let title = 'Evento';
          let desc = 'Registrado por el sistema';
          let color = '#F59E0B';

          if (ev.type === 'ignitionOn') {
            title = 'Motor Encendido';
            desc = 'El vehículo fue encendido';
            color = '#10B981';
          }
          if (ev.type === 'ignitionOff') {
            title = 'Motor Apagado';
            desc = 'El vehículo fue apagado';
            color = '#8B5CF6';
          }
          if (ev.type === 'deviceOffline') {
            title = 'Desconexión';
            desc = 'Pérdida de señal de datos';
            color = '#6B7280';
          }
          if (ev.type === 'alarm') {
            title = 'Alarma';
            desc = ev.attributes?.alarm || 'Alarma general detectada';
            color = '#EF4444';
          }
          if (ev.type === 'deviceStopped') {
            title = 'Parada';
            desc = 'El vehículo se detuvo';
            color = '#3B82F6';
          }
          if (ev.type === 'geofenceEnter') {
            title = 'Entrada a Zona';
            desc = 'Ingresó a una geocerca controlada';
            color = '#059669';
          }
          if (ev.type === 'geofenceExit') {
            title = 'Salida de Zona';
            desc = 'Salió de la geocerca controlada';
            color = '#D97706';
          }

          return {
            id: ev.id,
            type: title,
            time: ev.eventTime || ev.serverTime || ev.fixTime,
            lat: pos.latitude,
            lon: pos.longitude,
            desc: desc,
            color: color
          };
        });
      }

      setAlertData(foundAlerts);
      const firstValidAlert = foundAlerts.find((a) => a.lat && a.lon);

      if (firstValidAlert) {
        setMapCenter([firstValidAlert.lat, firstValidAlert.lon]);
      } else if (foundAlerts.length > 0) {
        alert(
          'Se encontraron alertas, pero no reportaron coordenadas exactas (ej: desconexiones bruscas). Revise la tabla.'
        );
      } else {
        alert('No se encontraron alertas de este tipo en el rango seleccionado.');
      }
    } catch (err) {
      console.error(err);
      alert('Error al conectarse con el servidor de Traccar.');
    }
    setIsFetching(false);
  };

  return (
    <main
      className="alerts-main"
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        overflow: 'hidden',
        padding: '20px 30px',
        boxSizing: 'border-box'
      }}
    >
      <style>
        {`
          @media (max-width: 768px) {
            .alerts-main { padding: 15px 10px !important; height: calc(100vh - 60px) !important; }
            .filter-container { flex-direction: column !important; align-items: stretch !important; }
            .filter-item { width: 100% !important; min-width: 100% !important; }
            .alerts-content-wrapper { flex-direction: column !important; overflow-y: auto !important; flex: 1 !important; }
            .alerts-map-box { flex: none !important; width: 100% !important; height: 350px !important; min-height: 350px !important; }
            .alerts-table-box { flex: 1 !important; width: 100% !important; min-height: 250px !important; }
            .btn-submit { width: 100% !important; margin-top: 10px !important; }
          }
        `}
      </style>

      <h2 style={{ color: 'white', margin: '0 0 20px 0', flexShrink: 0 }}>
        Centro de Alertas y Eventos
      </h2>

      <div style={{ ...styles.adminCard, flexShrink: 0 }}>
        <form
          onSubmit={handleFetchAlerts}
          className="filter-container"
          style={{ display: 'flex', gap: '15px', flexWrap: 'wrap', alignItems: 'flex-end' }}
        >
          <div className="filter-item" style={{ flex: 1, minWidth: '150px' }}>
            <label style={styles.label}>Vehículo:</label>
            <select
              required
              value={reportConfig.deviceId}
              onChange={(e) => setReportConfig({ ...reportConfig, deviceId: e.target.value })}
              style={styles.input}
            >
              <option value="">-- Seleccionar --</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <div className="filter-item" style={{ flex: 1, minWidth: '180px' }}>
            <label style={styles.label}>Tipo de Alerta:</label>
            <select
              value={reportConfig.alertType}
              onChange={(e) => {
                setReportConfig({ ...reportConfig, alertType: e.target.value });
                setAlertData([]);
                setRouteCoords([]);
              }}
              style={styles.input}
            >
              <option value="overspeed">⚡ Exceso de Vel. Global</option>
              <option value="geofence_overspeed">🚧 Infracción Vel. en Geocerca</option>
              <option value="daily_mileage">📏 Kilometraje Diario</option>
              <option value="geofenceEnter">🌐 Entrada a Geocerca</option>
              <option value="geofenceExit">⭕ Salida de Geocerca</option>
              <option value="ignitionOn">🟢 Motor Encendido</option>
              <option value="ignitionOff">🟣 Motor Apagado</option>
              <option value="deviceStopped">🔵 Paradas</option>
              <option value="deviceOffline">⚪ Desconexión de Señal</option>
              <option value="alarm">🚨 Alarmas (SOS/Corte)</option>
            </select>
          </div>

          {reportConfig.alertType === 'overspeed' && (
            <div className="filter-item" style={{ width: '100px', minWidth: '100px' }}>
              <label style={styles.label}>Límite (km/h):</label>
              <input
                type="number"
                required
                value={reportConfig.speedLimit}
                onChange={(e) => setReportConfig({ ...reportConfig, speedLimit: e.target.value })}
                style={{ ...styles.input, color: '#EF4444', fontWeight: 'bold' }}
              />
            </div>
          )}

          <div className="filter-item" style={{ flex: 1, minWidth: '150px' }}>
            <label style={styles.label}>Rango de Fecha:</label>
            <select
              value={quickRange}
              onChange={(e) => handleRangeChange(e.target.value)}
              style={styles.input}
            >
              <option value="today">Hoy</option>
              <option value="yesterday">Ayer</option>
              <option value="thisMonth">Este Mes</option>
              <option value="lastMonth">Mes Pasado</option>
              <option value="custom">📅 Personalizado</option>
            </select>
          </div>

          {quickRange === 'custom' && (
            <>
              <div className="filter-item" style={{ flex: 1 }}>
                <input
                  type="datetime-local"
                  required
                  value={reportConfig.from}
                  onChange={(e) => setReportConfig({ ...reportConfig, from: e.target.value })}
                  style={{ ...styles.input, colorScheme: 'dark' }}
                />
              </div>
              <div className="filter-item" style={{ flex: 1 }}>
                <input
                  type="datetime-local"
                  required
                  value={reportConfig.to}
                  onChange={(e) => setReportConfig({ ...reportConfig, to: e.target.value })}
                  style={{ ...styles.input, colorScheme: 'dark' }}
                />
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={isFetching}
            className="filter-item btn-submit"
            style={styles.btn}
          >
            {isFetching ? 'Analizando...' : '🚨 Extraer Alertas'}
          </button>
        </form>
      </div>

      <div
        className="alerts-content-wrapper"
        style={{ display: 'flex', gap: '20px', marginTop: '20px', flex: 1, overflow: 'hidden' }}
      >
        <div
          className="alerts-map-box"
          style={{ ...styles.mapContainer, flex: 2, position: 'relative' }}
        >
          <MapContainer center={mapCenter} zoom={13} style={{ height: '100%', width: '100%', zIndex: 0 }}>
            <ChangeView center={mapCenter} />
            <TileLayer
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              attribution="&copy; OpenStreetMap contributors"
            />
            {routeCoords.length > 0 && (
              <Polyline positions={routeCoords} color="#3B82F6" weight={5} opacity={0.7} />
            )}
            {alertData.map((alertItem, index) => {
              if (!alertItem.lat || !alertItem.lon) return null;
              return (
                <Marker
                  key={alertItem.id || index}
                  position={[alertItem.lat, alertItem.lon]}
                  icon={createAlertMarker(alertItem.type, alertItem.color)}
                  eventHandlers={{ click: () => setMapCenter([alertItem.lat, alertItem.lon]) }}
                >
                  <Popup>
                    <b style={{ color: alertItem.color, fontSize: '14px' }}>{alertItem.type}</b>
                    <br />
                    <span style={{ color: '#111827' }}>
                      <b>Fecha:</b>{' '}
                      {alertItem.time ? new Date(alertItem.time).toLocaleString() : 'Desconocida'}
                    </span>
                    <br />
                    <span style={{ color: '#6B7280' }}>
                      <b>Detalle:</b> {alertItem.desc}
                    </span>
                  </Popup>
                </Marker>
              );
            })}
          </MapContainer>
        </div>

        <div
          className="alerts-table-box"
          style={{
            ...styles.tableContainer,
            flex: 1,
            marginTop: 0,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden'
          }}
        >
          <h3 style={styles.tableTitle}>Registro de Eventos ({alertData.length})</h3>
          <div style={{ overflowY: 'auto', flex: 1, paddingRight: '5px' }}>
            {alertData.length === 0 ? (
              <p
                style={{
                  color: '#6B7280',
                  fontSize: '13px',
                  textAlign: 'center',
                  marginTop: '40px'
                }}
              >
                No hay alertas para mostrar.
              </p>
            ) : (
              <table style={styles.table}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 1 }}>
                  <tr style={styles.tableHead}>
                    <th style={styles.th}>Fecha y Hora</th>
                    <th style={styles.th}>Alerta / Detalle</th>
                  </tr>
                </thead>
                <tbody>
                  {alertData.map((alertItem, index) => (
                    <tr
                      key={alertItem.id || index}
                      style={{
                        cursor: alertItem.lat ? 'pointer' : 'default',
                        transition: 'background 0.2s',
                        borderLeft: `4px solid ${alertItem.color}`
                      }}
                      onClick={() => alertItem.lat && setMapCenter([alertItem.lat, alertItem.lon])}
                    >
                      <td style={styles.td}>
                        {alertItem.time ? new Date(alertItem.time).toLocaleString() : 'Desconocida'}
                        {!alertItem.lat && (
                          <span style={{ display: 'block', fontSize: '9px', color: '#EF4444' }}>
                            Sin posición GPS
                          </span>
                        )}
                      </td>
                      <td style={styles.td}>
                        <strong style={{ color: alertItem.color }}>{alertItem.type}</strong>
                        <br />
                        <span style={{ fontSize: '11px', color: '#9CA3AF' }}>{alertItem.desc}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

const styles = {
  adminCard: {
    backgroundColor: '#111827',
    padding: '20px',
    borderRadius: '12px',
    border: '1px solid #1F2937'
  },
  label: {
    color: '#9CA3AF',
    fontSize: '13px',
    fontWeight: 'bold',
    display: 'block',
    marginBottom: '5px'
  },
  input: {
    backgroundColor: '#0B1120',
    border: '1px solid #1F2937',
    borderRadius: '6px',
    padding: '10px',
    color: 'white',
    width: '100%',
    outline: 'none',
    boxSizing: 'border-box'
  },
  btn: {
    backgroundColor: '#3B82F6',
    color: 'white',
    border: 'none',
    padding: '10px 20px',
    borderRadius: '6px',
    cursor: 'pointer',
    fontWeight: 'bold'
  },
  mapContainer: {
    borderRadius: '12px',
    overflow: 'hidden',
    border: '1px solid #1F2937',
    display: 'flex',
    flexDirection: 'column'
  },
  tableContainer: {
    backgroundColor: '#111827',
    padding: '15px',
    borderRadius: '12px',
    border: '1px solid #1F2937'
  },
  tableTitle: {
    margin: '0 0 10px 0',
    color: 'white',
    fontSize: '14px',
    borderBottom: '1px solid #1F2937',
    paddingBottom: '10px',
    flexShrink: 0
  },
  table: { width: '100%', borderCollapse: 'collapse', textAlign: 'left', color: '#9CA3AF' },
  tableHead: { color: 'white', fontSize: '12px' },
  th: { padding: '10px', borderBottom: '1px solid #1F2937' },
  td: { padding: '10px', fontSize: '12px', borderBottom: '1px solid #1F2937' }
};