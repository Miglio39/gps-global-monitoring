import React, { useState, useEffect, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { API_BASE } from '../config';

// Función auxiliar para centrar el mapa
function ChangeView({ center }) {
  const map = useMap();
  map.setView(center, map.getZoom());
  return null;
}

// === GALERÍA DE SPRITES ===
const VEHICLE_SPRITES = {
  automovil: { label: 'Carro', url: 'https://img.icons8.com/fluency/96/car.png' },
  camioneta: { label: 'Camioneta', url: 'https://img.icons8.com/color/96/pickup.png' }, 
  van: { label: 'Van', url: 'https://img.icons8.com/fluency/96/van.png' },
  camion: { label: 'Camión', url: 'https://img.icons8.com/fluency/96/truck.png' },
  tractocamion: { label: 'Semi-Truck', url: 'https://img.icons8.com/color/96/container-truck.png' }, 
  volqueta: { label: 'Volqueta', url: 'https://img.icons8.com/color/96/dump-truck.png' }, 
  taxi: { label: 'Taxi', url: 'https://img.icons8.com/fluency/96/taxi.png' },
  furgon: { label: 'Reparto', url: 'https://img.icons8.com/color/96/in-transit.png' },
  grua: { label: 'Grúa', url: 'https://img.icons8.com/color/96/tow-truck.png' },
  moto: { label: 'Moto', url: 'https://img.icons8.com/fluency/96/motorcycle.png' },
  scooter: { label: 'Scooter', url: 'https://img.icons8.com/fluency/96/scooter.png' },
  bus: { label: 'Bus', url: 'https://img.icons8.com/fluency/96/bus.png' },
  tractor: { label: 'Tractor', url: 'https://img.icons8.com/fluency/96/tractor.png' },
  ambulancia: { label: 'Ambulancia', url: 'https://img.icons8.com/fluency/96/ambulance.png' },
  patrulla: { label: 'Policía', url: 'https://img.icons8.com/fluency/96/police-car.png' },
  bicicleta: { label: 'Bicicleta', url: 'https://img.icons8.com/fluency/96/bicycle.png' }
};

// Clave de versión del tutorial (cámbiala a v2 cuando lances futuras actualizaciones)
const TUTORIAL_STORAGE_KEY = 'globalgps_tutorial_live_speed_v1';

export default function LiveDashboard({ devices, positions }) {
  const [map, setMap] = useState(null); 
  const [hasInitialCentered, setHasCentered] = useState(false);
  const [selectedDevice, setSelectedDevice] = useState(null);
  const [filter, setFilter] = useState('all');
  
  const [searchTerm, setSearchTerm] = useState('');

  // Lógica Responsive (celular < 768px | celular + tablet <= 1024px)
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const [isMobileOrTablet, setIsMobileOrTablet] = useState(window.innerWidth <= 1024);
  const [isListOpen, setIsListOpen] = useState(window.innerWidth >= 768);

  const [armedDevices, setArmedDevices] = useState({});

  // ESTADO DE EDICIÓN DE ÍCONO
  const [iconEditModal, setIconEditModal] = useState({ isOpen: false, device: null });
  const [localCategories, setLocalCategories] = useState({}); 

  // === ESTADOS PARA CONDUCTORES ===
  const [drivers, setDrivers] = useState([]);
  const [driverViewModal, setDriverViewModal] = useState({ isOpen: false, driver: null });

  // === ESTADOS PARA EL CENTRO DE NOTIFICACIONES ===
  const [notifications, setNotifications] = useState([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [speedLimit, setSpeedLimit] = useState(80); 
  const [notificationFilter, setNotificationFilter] = useState('ALL');

  // === ⚡ MODO VELOCIDAD EN VIVO (SOLO ESCRITORIO) ===
  const [liveSpeedMode, setLiveSpeedMode] = useState(false);
  const markerRefs = useRef({});
  const lastAutoSelectedIdRef = useRef(null);

  // === 🎓 TUTORIAL CORTO DE LA NUEVA ACTUALIZACIÓN (SOLO ESCRITORIO) ===
  const [showTutorial, setShowTutorial] = useState(() => {
    if (window.innerWidth <= 1024) return false;
    return !localStorage.getItem(TUTORIAL_STORAGE_KEY);
  });
  const [tutorialStep, setTutorialStep] = useState(0);
  
  // === 🛣️ ESTADOS PARA KILOMETRAJE RECORRIDO EN EL DÍA ===
  const [dailyDistances, setDailyDistances] = useState({});
  const [loadingDistance, setLoadingDistance] = useState({});

  const prevPositionsRef = useRef({});
  const idleStartTimesRef = useRef({}); 
  const idleAlertSentRef = useRef({});  

  const [isMuted, setIsMuted] = useState(() => localStorage.getItem('alerts_muted') === 'true');
  const isMutedRef = useRef(isMuted);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  const handleToggleMute = (e) => {
    e.stopPropagation();
    const newVal = !isMuted;
    setIsMuted(newVal);
    localStorage.setItem('alerts_muted', newVal.toString());
  };

  // === CONFIGURACIÓN DE MAPAS ===
  const [mapStyle, setMapStyle] = useState('streets'); 
  const [showLayerMenu, setShowLayerMenu] = useState(false); 

  const MAP_TILES = {
    dark: { name: '🌙 Oscuro', url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', attribution: '&copy; CartoDB' },
    googleHybrid: { name: '🌍 Híbrido', url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', attribution: '&copy; Google Maps' },
    googleSat: { name: '🛰️ Satélite', url: 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', attribution: '&copy; Google Maps' },
    streets: { name: '🗺️ Calles', url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '&copy; OpenStreetMap' }
  };

  const token = localStorage.getItem('traccar_token');
  const getDevicePosition = (deviceId) => positions[deviceId];

  // Lógica de Suspensión
  const checkIsSuspended = (device) => {
    if (device.disabled) return true; 
    if (device.expirationTime && new Date(device.expirationTime) < new Date()) return true; 
    return false;
  };

  // === ⚡ CALCULAR VEHÍCULOS EN EXCESO DE VELOCIDAD EN TIEMPO REAL ===
  const isDeviceOverspeed = (device, pos) => {
    if (!pos || checkIsSuspended(device) || device.status !== 'online') return false;
    if (speedLimit <= 0) return false;
    return (pos.speed * 1.852) > speedLimit;
  };

  const speedingDevices = devices
    .filter(device => isDeviceOverspeed(device, getDevicePosition(device.id)))
    .sort((a, b) => {
      const speedA = getDevicePosition(a.id)?.speed || 0;
      const speedB = getDevicePosition(b.id)?.speed || 0;
      return speedB - speedA;
    });

  // === 🎓 CONTROLES DEL TUTORIAL INTERACTIVO ===
  const handleCloseTutorial = () => {
    localStorage.setItem(TUTORIAL_STORAGE_KEY, 'true');
    setShowTutorial(false);
    setTutorialStep(0);
  };

  const handleOpenTutorial = (e) => {
    if (e) e.stopPropagation();
    if (isMobileOrTablet) return;
    setShowLayerMenu(false);
    setShowNotifications(false);
    setTutorialStep(0);
    setShowTutorial(true);
  };

  const handleTryLiveSpeedFromTutorial = () => {
    localStorage.setItem(TUTORIAL_STORAGE_KEY, 'true');
    setShowTutorial(false);
    setTutorialStep(0);
    setShowLayerMenu(false);
    setShowNotifications(false);
    setLiveSpeedMode(true);
    setFilter('overspeed');
    lastAutoSelectedIdRef.current = null;
  };

  const TUTORIAL_STEPS = [
    {
      badge: 'NUEVA ACTUALIZACIÓN',
      title: 'Radar de Velocidad en Vivo',
      description: 'Ubica al instante qué vehículos superan el límite de velocidad sin buscarlos manualmente en el mapa.',
      highlight: 'Presiona el botón ⚡ en la barra izquierda (o la tarjeta "Exceso Vel" abajo). La burbuja roja te muestra cuántas unidades superan el límite ahora mismo.',
      preview: (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '16px', padding: '16px', backgroundColor: 'rgba(0,0,0,0.35)', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.08)' }}>
          <div style={{ position: 'relative', width: '44px', height: '44px', borderRadius: '8px', backgroundColor: '#DC2626', border: '2px solid #FCA5A5', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 0 18px rgba(239, 68, 68, 0.7)' }}>
            <span style={{ fontSize: '20px' }}>⚡</span>
            <span style={{ position: 'absolute', top: '-7px', right: '-7px', width: '20px', height: '20px', borderRadius: '50%', backgroundColor: '#EF4444', color: 'white', fontSize: '11px', fontWeight: '800', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1.5px solid white' }}>2</span>
          </div>
          <div style={{ textAlign: 'left' }}>
            <div style={{ color: '#F9FAFB', fontSize: '12px', fontWeight: '700' }}>Botón Velocidad en Vivo</div>
            <div style={{ color: '#FCA5A5', fontSize: '11px', marginTop: '2px' }}>2 vehículos excediendo el límite</div>
          </div>
        </div>
      )
    },
    {
      badge: 'PASO 2 DE 3',
      title: 'Controla el Límite en Tiempo Real',
      description: 'Al activar el radar, se despliega una barra superior donde puedes cambiar la velocidad máxima al instante.',
      highlight: 'Escribe el límite en km/h (ej. 80 km/h) y haz clic en cualquier placa detectada para saltar entre los vehículos infractores.',
      preview: (
        <div style={{ padding: '12px', backgroundColor: 'rgba(17, 24, 39, 0.95)', borderRadius: '10px', border: '1.5px solid #EF4444', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '11px', color: '#F9FAFB', fontWeight: '800' }}>🚨 2 unidades en exceso</span>
            <span style={{ fontSize: '11px', color: '#FCA5A5', backgroundColor: '#1F2937', border: '1px solid #EF4444', padding: '2px 8px', borderRadius: '6px', fontWeight: 'bold' }}>Límite: {speedLimit} km/h</span>
          </div>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '10px', backgroundColor: '#DC2626', color: 'white', padding: '4px 9px', borderRadius: '999px', fontWeight: '700' }}>🚨 ABC-123 · 96 km/h</span>
            <span style={{ fontSize: '10px', backgroundColor: 'rgba(239,68,68,0.2)', border: '1px solid rgba(239,68,68,0.5)', color: '#FECACA', padding: '4px 9px', borderRadius: '999px', fontWeight: '700' }}>🚨 XYZ-890 · 88 km/h</span>
          </div>
        </div>
      )
    },
    {
      badge: 'PASO 3 DE 3',
      title: 'Selección y Seguimiento Automático',
      description: 'No tienes que mover el mapa: el sistema detecta y sigue automáticamente a la unidad que va más rápido.',
      highlight: 'El marcador se ilumina en rojo, abre su tarjeta con velocidad, conductor y kilometraje del día, y si baja la velocidad salta solo a la siguiente unidad en infracción.',
      preview: (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px', padding: '14px', backgroundColor: 'rgba(0,0,0,0.35)', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.08)' }}>
          <img src={VEHICLE_SPRITES.automovil.url} alt="Vehículo" style={{ width: '34px', height: '34px', filter: 'drop-shadow(0px 4px 8px rgba(239,68,68,0.85))' }} />
          <div style={{ backgroundColor: 'rgba(220, 38, 38, 0.95)', color: 'white', padding: '4px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: '800', border: '1px solid #FCA5A5', boxShadow: '0 0 14px rgba(239, 68, 68, 0.85)' }}>
            🚨 ABC-123 · 96 km/h
          </div>
          <span style={{ fontSize: '10px', color: '#9CA3AF', marginTop: '2px' }}>Cámara y ficha en seguimiento automático</span>
        </div>
      )
    }
  ];

  // === 🛣️ FUNCIÓN PARA OBTENER EL KILOMETRAJE DEL DÍA ===
  const fetchDailyDistance = async (deviceId) => {
    if (!token || !deviceId) return;
    setLoadingDistance(prev => ({ ...prev, [deviceId]: true }));

    try {
      const now = new Date();
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      const fromISO = encodeURIComponent(startOfDay.toISOString());
      const toISO = encodeURIComponent(now.toISOString());

      const response = await fetch(
        `${API_BASE}/api/reports/summary?deviceId=${deviceId}&from=${fromISO}&to=${toISO}`,
        {
          headers: {
            'Authorization': `Basic ${token}`,
            'Accept': 'application/json'
          }
        }
      );

      if (response.ok) {
        const data = await response.json();
        const totalMeters = Array.isArray(data)
          ? data.reduce((acc, item) => acc + (item.distance || 0), 0)
          : 0;
        const distanceKm = (totalMeters / 1000).toFixed(2);
        setDailyDistances(prev => ({ ...prev, [deviceId]: distanceKm }));
      }
    } catch (error) {
      console.error("Error obteniendo kilometraje del día:", error);
    } finally {
      setLoadingDistance(prev => ({ ...prev, [deviceId]: false }));
    }
  };

  // Cargar Conductores
  useEffect(() => {
    const fetchDrivers = async () => {
      if (!token) return;
      try {
        const response = await fetch(`${API_BASE}/api/drivers`, {
          headers: { 'Authorization': `Basic ${token}`, 'Accept': 'application/json' }
        });
        if (response.ok) setDrivers(await response.json());
      } catch (error) { console.error("Error cargando conductores:", error); }
    };
    fetchDrivers();
    const interval = setInterval(fetchDrivers, 10000); 
    return () => clearInterval(interval);
  }, [token]);

  const driverMap = {};
  drivers.forEach(d => { driverMap[d.id] = d; });

  useEffect(() => {
    let prevWidth = window.innerWidth;
    const handleResize = () => {
      const currentWidth = window.innerWidth;
      const mobile = currentWidth < 768;
      const mobileOrTablet = currentWidth <= 1024;
      setIsMobile(mobile);
      setIsMobileOrTablet(mobileOrTablet);

      if (mobile && prevWidth >= 768) {
        setIsListOpen(false);
      }

      if (mobileOrTablet) {
        setLiveSpeedMode(false);
        setShowTutorial(false);
        setFilter(prev => (prev === 'overspeed' ? 'all' : prev));
      }

      prevWidth = currentWidth;
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const validPositions = Object.values(positions).filter(p => p && p.latitude && p.longitude);
    if (!hasInitialCentered && validPositions.length > 0 && map) {
      const sumLat = validPositions.reduce((sum, p) => sum + p.latitude, 0);
      const sumLng = validPositions.reduce((sum, p) => sum + p.longitude, 0);
      map.setView([sumLat / validPositions.length, sumLng / validPositions.length], 12);
      setHasCentered(true);
    }
  }, [positions, hasInitialCentered, map]);

  // === ⚡ MOTOR DE AUTO-SELECCIÓN Y SEGUIMIENTO EN VELOCIDAD EN VIVO ===
  useEffect(() => {
    if (!liveSpeedMode || isMobileOrTablet) {
      lastAutoSelectedIdRef.current = null;
      return;
    }

    if (speedingDevices.length === 0) {
      lastAutoSelectedIdRef.current = null;
      return;
    }

    const currentStillSpeeding = speedingDevices.find(d => d.id === selectedDevice?.id);
    const targetDevice = currentStillSpeeding || speedingDevices[0];
    const targetPos = getDevicePosition(targetDevice.id);

    if (targetDevice && targetPos) {
      const isNewSelection = lastAutoSelectedIdRef.current !== targetDevice.id;

      if (isNewSelection) {
        lastAutoSelectedIdRef.current = targetDevice.id;
        setSelectedDevice(targetDevice);
        fetchDailyDistance(targetDevice.id);

        if (map) {
          map.flyTo([targetPos.latitude, targetPos.longitude], 16, { animate: true, duration: 1.2 });
        }

        setTimeout(() => {
          const marker = markerRefs.current[targetDevice.id];
          if (marker && typeof marker.openPopup === 'function') {
            marker.openPopup();
          }
        }, 450);
      } else if (map) {
        map.panTo([targetPos.latitude, targetPos.longitude], { animate: true });
      }
    }
  }, [liveSpeedMode, isMobileOrTablet, positions, devices, speedLimit, map, selectedDevice]);

  // === 🚀 MOTOR DE NOTIFICACIONES ===
  useEffect(() => {
    const newNotifs = [];
    const now = new Date();

    devices.forEach(device => {
      const pos = positions[device.id];
      const prevPos = prevPositionsRef.current[device.id];

      if (pos && prevPos && !checkIsSuspended(device)) {
        const speedKmh = pos.speed * 1.852;
        const prevSpeedKmh = prevPos.speed * 1.852;

        const isMoving = pos.speed > 0;
        const prevMoving = prevPos.speed > 0;

        const rawIgnition = pos.attributes?.ignition;
        const prevRawIgnition = prevPos.attributes?.ignition;

        const finalIgnition = isMoving ? true : (rawIgnition !== undefined ? rawIgnition : false);
        const prevFinalIgnition = prevMoving ? true : (prevRawIgnition !== undefined ? prevRawIgnition : false);

        if (!prevFinalIgnition && finalIgnition) {
          newNotifs.push({ id: Date.now() + Math.random(), deviceId: device.id, deviceName: device.name, type: 'IGNITION_ON', time: now, read: false });
        }
        else if (prevFinalIgnition && !finalIgnition) {
          newNotifs.push({ id: Date.now() + Math.random(), deviceId: device.id, deviceName: device.name, type: 'IGNITION_OFF', time: now, read: false });
        }

        if (speedLimit > 0 && speedKmh > speedLimit && prevSpeedKmh <= speedLimit) {
          newNotifs.push({ id: Date.now() + Math.random(), deviceId: device.id, deviceName: device.name, type: 'OVERSPEED', speed: speedKmh, time: now, read: false });
        }

        const isIdling = !isMoving && finalIgnition; 
        if (isIdling) {
          if (!idleStartTimesRef.current[device.id]) {
            idleStartTimesRef.current[device.id] = now.getTime();
            idleAlertSentRef.current[device.id] = false;
          } else {
            const idleDurationMs = now.getTime() - idleStartTimesRef.current[device.id];
            if (idleDurationMs >= 900000 && !idleAlertSentRef.current[device.id]) {
              newNotifs.push({ id: Date.now() + Math.random(), deviceId: device.id, deviceName: device.name, type: 'IDLE_15MIN', time: now, read: false });
              idleAlertSentRef.current[device.id] = true; 
            }
          }
        } else {
          delete idleStartTimesRef.current[device.id];
          delete idleAlertSentRef.current[device.id];
        }
      }

      if (pos) prevPositionsRef.current[device.id] = pos;
    });

    if (newNotifs.length > 0) {
      setNotifications(prev => [...newNotifs, ...prev].slice(0, 50));
      
      if (!isMutedRef.current) {
        try {
          const audio = new Audio('https://actions.google.com/sounds/v1/alarms/alarm_clock.ogg');
          audio.volume = 0.4;
          audio.play().catch(() => {});
        } catch (err) {}
      }
    }
  }, [positions, devices, speedLimit]);

  const totalCount = devices.length;
  const onlineCount = devices.filter(d => d.status === 'online' && !checkIsSuspended(d)).length;
  const unknownCount = devices.filter(d => !d.lastUpdate && !checkIsSuspended(d)).length; 
  const offlineCount = devices.filter(d => d.status !== 'online' && d.lastUpdate && !checkIsSuspended(d)).length; 
  const movingCount = Object.values(positions).filter(p => p && p.speed > 0).length;
  const stoppedCount = Object.values(positions).filter(p => p && p.speed === 0).length;
  const overspeedCount = speedingDevices.length;

  const toggleLiveSpeedMode = (e) => {
    if (e) e.stopPropagation();
    if (isMobileOrTablet) return;
    const nextState = !liveSpeedMode;
    setLiveSpeedMode(nextState);
    setShowLayerMenu(false);
    setShowNotifications(false);

    if (nextState) {
      setFilter('overspeed');
      lastAutoSelectedIdRef.current = null;
    } else {
      setFilter('all');
      lastAutoSelectedIdRef.current = null;
    }
  };

  const handleFilterChange = (newFilter) => {
    setFilter(newFilter);
    if (newFilter === 'overspeed' && !isMobileOrTablet) {
      setLiveSpeedMode(true);
      lastAutoSelectedIdRef.current = null;
    } else {
      setLiveSpeedMode(false);
      lastAutoSelectedIdRef.current = null;
    }
  };

  const handleEngineControl = async (deviceId, deviceName, stopEngine) => {
    const actionText = stopEngine ? 'APAGAR EL MOTOR' : 'HABILITAR EL ENCENDIDO';
    const commandData = stopEngine ? 'RELAY,1#' : 'RELAY,0#';

    if (!window.confirm(`⚠️ CONFIRMACIÓN DE SEGURIDAD\n\n¿Estás seguro de que deseas ${actionText} de "${deviceName}"?`)) return;

    try {
      const response = await fetch(`${API_BASE}/api/commands/send`, {
        method: 'POST',
        headers: { 'Authorization': `Basic ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 0, deviceId: deviceId, type: 'custom', attributes: { data: commandData } })
      });

      if (response.ok) alert(`✅ Comando enviado a "${deviceName}".`);
      else alert(`❌ Error en Servidor Traccar (${response.status}): ${await response.text()}`);
    } catch (error) {
      alert("❌ Error de red: No se pudo conectar con el servidor.");
    }
  };

  const handleSaveIcon = async (newCategory) => {
    const device = iconEditModal.device;
    if (!device) return;

    setLocalCategories(prev => ({ ...prev, [device.id]: newCategory }));
    setIconEditModal({ isOpen: false, device: null });

    try {
      const updatedDevice = { ...device, category: newCategory };
      await fetch(`${API_BASE}/api/devices/${device.id}`, {
        method: 'PUT',
        headers: { 'Authorization': `Basic ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedDevice)
      });
    } catch (error) { console.error(error); }
  };

  const getBatteryInfo = (device, pos) => {
    const bLevel = pos?.attributes?.batteryLevel ?? device?.attributes?.batteryLevel;
    const bVolts = pos?.attributes?.battery ?? device?.attributes?.battery;

    if (bLevel !== undefined && bLevel !== null) {
      const level = Math.round(Number(bLevel));
      return { text: `${level}%`, color: level <= 20 ? '#EF4444' : '#10B981' };
    } else if (bVolts !== undefined && bVolts !== null) {
      const volts = Number(bVolts).toFixed(1);
      return { text: `${volts}v`, color: volts < 3.6 ? '#EF4444' : '#10B981' };
    }
    return { text: null, color: '#10B981' };
  };

  const createCustomMarker = (device, speed, status, isSuspended) => {
    const speedKmh = speed * 1.852;
    const isMoving = speed > 0;
    const isUnknown = !device.lastUpdate;
    const isOverspeed = !isSuspended && status === 'online' && speedLimit > 0 && speedKmh > speedLimit;
    
    let statusColor = '#8B5CF6'; 
    if (isSuspended) statusColor = '#374151'; 
    else if (isUnknown) statusColor = '#9CA3AF'; 
    else if (status !== 'online') statusColor = '#EF4444'; 
    else if (isOverspeed) statusColor = '#EF4444';
    else if (isMoving) statusColor = '#10B981'; 

    const categoryKey = localCategories[device.id] || device.category || 'automovil';
    const spriteUrl = VEHICLE_SPRITES[categoryKey] ? VEHICLE_SPRITES[categoryKey].url : VEHICLE_SPRITES.automovil.url;

    const labelBg = isOverspeed ? 'rgba(220, 38, 38, 0.95)' : 'rgba(15, 23, 42, 0.9)';
    const labelBorder = isOverspeed ? '1px solid #FCA5A5' : '1px solid rgba(255,255,255,0.1)';
    const labelShadow = isOverspeed ? '0 0 14px rgba(239, 68, 68, 0.95)' : '0 4px 6px rgba(0,0,0,0.4)';
    
    const html = `
      <div style="display: flex; flex-direction: column; align-items: center; transform: translateY(-50%); opacity: ${isSuspended ? '0.6' : '1'};">
        <img src="${spriteUrl}" onerror="this.onerror=null;this.src='https://img.icons8.com/fluency/96/car.png';" style="width: ${isOverspeed ? '30px' : '25px'}; height: ${isOverspeed ? '30px' : '25px'}; object-fit: contain; filter: drop-shadow(0px 6px 4px ${isOverspeed ? 'rgba(239,68,68,0.8)' : 'rgba(0,0,0,0.5)'}) ${isSuspended ? 'grayscale(100%)' : ''};" alt="sprite" />
        <div style="background: ${labelBg}; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-family: 'Inter', Arial, sans-serif; font-weight: 700; color: #FFFFFF; white-space: nowrap; border: ${labelBorder}; border-bottom: 3px solid ${statusColor}; box-shadow: ${labelShadow}; margin-top: -4px;">
          ${isSuspended ? '🚫 ' : (isOverspeed ? '🚨 ' : '')}${device.name}${isOverspeed ? ` · ${speedKmh.toFixed(0)} km/h` : ''}
        </div>
      </div>
    `;
    
    return L.divIcon({ className: 'traccar-videogame-pin', html: html, iconAnchor: [10, 10], popupAnchor: [0, -25] });
  };

  const createClusterCustomIcon = function (cluster) {
    const count = cluster.getChildCount();
    return L.divIcon({
      html: `<div style="background-color: ${liveSpeedMode ? '#EF4444' : '#2563EB'}; color: white; border-radius: 50%; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; font-family: 'Inter', Arial, sans-serif; font-weight: 700; font-size: 14px; border: 2px solid rgba(255, 255, 255, 0.95); box-shadow: 0 2px 6px rgba(0,0,0,0.3);">${count}</div>`,
      className: 'custom-marker-cluster-refined', iconSize: [36, 36], iconAnchor: [18, 18] 
    });
  };

  const filteredDevices = devices.filter(device => {
    const pos = getDevicePosition(device.id);
    const isMoving = pos && pos.speed > 0;
    const isStopped = pos && pos.speed === 0;
    const isUnknown = !device.lastUpdate;
    const isOnline = device.status === 'online';
    const isOffline = device.status !== 'online' && !isUnknown; 
    const isSuspended = checkIsSuspended(device);
    const isOverspeed = isDeviceOverspeed(device, pos);

    let matchesStatus = true;
    if (filter === 'moving') matchesStatus = isMoving && isOnline && !isSuspended;
    if (filter === 'stopped') matchesStatus = isStopped && isOnline && !isSuspended;
    if (filter === 'online') matchesStatus = isOnline && !isSuspended;
    if (filter === 'offline') matchesStatus = isOffline && !isSuspended;
    if (filter === 'unknown') matchesStatus = isUnknown && !isSuspended;
    if (filter === 'overspeed') matchesStatus = isOverspeed;

    return matchesStatus && device.name.toLowerCase().includes(searchTerm.toLowerCase()); 
  });

  const handleDeviceClick = (device, pos) => {
    setSelectedDevice(device);
    lastAutoSelectedIdRef.current = device.id;
    if (!checkIsSuspended(device)) {
      fetchDailyDistance(device.id);
    }
    if (pos && map) {
      map.flyTo([pos.latitude, pos.longitude], 16, { animate: true, duration: 1.5 });
      setTimeout(() => {
        const marker = markerRefs.current[device.id];
        if (marker && typeof marker.openPopup === 'function') {
          marker.openPopup();
        }
      }, 450);
    }
    if (isMobile) setIsListOpen(false);
  };

  const openStreetView = (lat, lng) => {
    if (!lat || !lng) return;
    window.open(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}`, '_blank');
  };

  const unreadCount = notifications.filter(n => !n.read).length;

  const visibleNotifications = notifications.filter(n => 
    notificationFilter === 'ALL' || n.type === notificationFilter
  );

  const filterLabels = {
    all: 'Todos',
    moving: 'En Ruta',
    stopped: 'Detenidos',
    online: 'Online',
    offline: 'Apagados',
    unknown: 'Nunca',
    overspeed: `🚨 Exceso (> ${speedLimit} km/h)`
  };

  const currentStepData = TUTORIAL_STEPS[tutorialStep];
  const isLastTutorialStep = tutorialStep === TUTORIAL_STEPS.length - 1;

  return (
    <main style={{ position: 'relative', flex: 1, overflow: 'hidden' }} onClick={() => { setShowNotifications(false); setShowLayerMenu(false); }}>
      
      <style>{`
        @keyframes tutorialPopIn {
          from { opacity: 0; transform: translateY(10px) scale(0.97); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>

      <div style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, zIndex: 0 }}>
        
        {/* === BLOQUE DE CONTROLES IZQUIERDOS === */}
        <div style={{ position: 'absolute', top: '80px', left: '10px', zIndex: 9999, pointerEvents: 'auto', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          
          {/* 1. SELECTOR DE CAPAS DE MAPA */}
          <div style={{ position: 'relative' }}>
            <div 
              onClick={(e) => { e.stopPropagation(); setShowLayerMenu(!showLayerMenu); setShowNotifications(false); }}
              title="Cambiar vista del mapa"
              style={{ backgroundColor: '#111827', border: '2px solid rgba(0,0,0,0.2)', borderRadius: '4px', width: '34px', height: '34px', display: 'flex', justifyContent: 'center', alignItems: 'center', cursor: 'pointer', boxShadow: '0 1px 5px rgba(0,0,0,0.65)', color: mapStyle !== 'dark' ? '#60A5FA' : '#9CA3AF', transition: 'all 0.2s ease' }}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                <path d="M11.99 2.5l-9.5 5.5 9.5 5.5 9.5-5.5-9.5-5.5zm0 13.5l-9.5-5.5-2 1.16 11.5 6.66 11.5-6.66-2-1.16-9.5 5.5zm0 5.25l-9.5-5.5-2 1.16 11.5 6.66 11.5-6.66-2-1.16-9.5 5.5z"/>
              </svg>
            </div>
            {showLayerMenu && (
              <div style={{ position: 'absolute', top: '0', left: '42px', backgroundColor: '#111827', border: '1px solid #374151', borderRadius: '6px', padding: '4px', boxShadow: '0 4px 12px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column', gap: '2px', width: '140px' }}>
                {Object.keys(MAP_TILES).map((key) => (
                  <button key={key} onClick={(e) => { e.stopPropagation(); setMapStyle(key); setShowLayerMenu(false); }} style={{ backgroundColor: mapStyle === key ? '#2563EB' : 'transparent', color: mapStyle === key ? 'white' : '#9CA3AF', border: 'none', borderRadius: '4px', padding: '8px 10px', fontSize: '12px', fontWeight: 'bold', textAlign: 'left', cursor: 'pointer', transition: 'all 0.2s ease-in-out' }}>
                    {MAP_TILES[key].name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 2. 🔔 CAMPANA DE NOTIFICACIONES */}
          <div style={{ position: 'relative' }}>
            <button 
              onClick={(e) => {
                e.stopPropagation();
                setShowNotifications(!showNotifications);
                setShowLayerMenu(false);
                if (!showNotifications && unreadCount > 0) {
                  setNotifications(prev => prev.map(n => ({...n, read: true})));
                }
              }}
              title="Alertas en Vivo"
              style={{
                backgroundColor: 'rgba(15, 23, 42, 0.95)', border: '2px solid rgba(0,0,0,0.2)',
                borderRadius: '4px', width: '34px', height: '34px', cursor: 'pointer', display: 'flex', 
                justifyContent: 'center', alignItems: 'center', boxShadow: '0 1px 5px rgba(0,0,0,0.65)',
                position: 'relative', transition: 'all 0.2s'
              }}
            >
              <span style={{ fontSize: '16px' }}>{isMuted ? '🔕' : '🔔'}</span>
              {unreadCount > 0 && (
                <span style={{
                  position: 'absolute', top: '-6px', right: '-6px', backgroundColor: '#EF4444',
                  color: 'white', fontSize: '10px', fontWeight: 'bold', width: '18px', height: '18px',
                  borderRadius: '50%', display: 'flex', justifyContent: 'center', alignItems: 'center',
                  boxShadow: '0 2px 4px rgba(0,0,0,0.4)', animation: 'pulse 1.5s infinite'
                }}>
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {showNotifications && (
              <div onClick={e => e.stopPropagation()} style={{
                position: 'absolute', top: '0', left: '42px', width: isMobile ? 'calc(100vw - 70px)' : '320px', 
                maxHeight: '450px', backgroundColor: '#111827', border: '1px solid #374151', borderRadius: '12px',
                boxShadow: '0 10px 25px rgba(0,0,0,0.8)', overflowY: 'auto', display: 'flex', flexDirection: 'column'
              }}>
                <div style={{ padding: '12px 15px', borderBottom: '1px solid #1F2937', display: 'flex', flexDirection: 'column', gap: '10px', position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 10 }}>
                  
                  {/* HEADER NOTIFICACIONES + BOTON MUTE */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <h4 style={{ margin: 0, color: 'white', fontSize: '14px' }}>Centro de Alertas</h4>
                      <button 
                        onClick={handleToggleMute} 
                        style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', padding: 0 }}
                        title={isMuted ? "Sonido Desactivado - Clic para Activar" : "Sonido Activado - Clic para Silenciar"}
                      >
                        {isMuted ? '🔕' : '🔊'}
                      </button>
                    </div>
                    {notifications.length > 0 && (
                      <button onClick={() => setNotifications([])} style={{ background: 'none', border: 'none', color: '#EF4444', fontSize: '11px', cursor: 'pointer', fontWeight: 'bold' }}>
                        Limpiar todo
                      </button>
                    )}
                  </div>
                  
                  {/* FILTRO Y CONTROL DE VELOCIDAD */}
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.3)', padding: '8px 10px', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.05)' }}>
                    <select 
                      value={notificationFilter} 
                      onChange={(e) => setNotificationFilter(e.target.value)}
                      style={{ flex: 1, backgroundColor: '#1F2937', border: '1px solid #4B5563', color: 'white', borderRadius: '4px', padding: '4px', fontSize: '11px', outline: 'none', cursor: 'pointer' }}
                    >
                      <option value="ALL">👁️ Todas las Alertas</option>
                      <option value="OVERSPEED">🚨 Exceso Vel</option>
                      <option value="IDLE_15MIN">⏱️ Ralentí</option>
                      <option value="IGNITION_ON">🟢 Motor ON</option>
                      <option value="IGNITION_OFF">🔴 Motor OFF</option>
                    </select>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <span style={{ fontSize: '10px', color: '#9CA3AF', fontWeight: 'bold' }}>Límite:</span>
                      <input 
                        type="number" 
                        value={speedLimit} 
                        onChange={(e) => setSpeedLimit(Number(e.target.value) || 0)}
                        style={{ width: '45px', backgroundColor: '#1F2937', border: '1px solid #4B5563', color: '#EF4444', borderRadius: '4px', padding: '4px', textAlign: 'center', fontWeight: 'bold', fontSize: '11px', outline: 'none' }}
                      />
                    </div>
                  </div>
                </div>

                <div style={{ padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {visibleNotifications.length === 0 ? (
                    <p style={{ margin: 0, color: '#6B7280', fontSize: '12px', textAlign: 'center', padding: '30px 0' }}>
                      {notifications.length > 0 ? 'No hay alertas de este tipo.' : 'No hay alertas recientes.'}
                    </p>
                  ) : (
                    visibleNotifications.map(n => (
                      <div key={n.id} style={{ display: 'flex', gap: '12px', padding: '10px', backgroundColor: 'rgba(255,255,255,0.03)', borderRadius: '8px', 
                        borderLeft: n.type === 'OVERSPEED' ? '3px solid #EF4444' : (n.type === 'IGNITION_ON' ? '3px solid #10B981' : (n.type === 'IDLE_15MIN' ? '3px solid #F59E0B' : '3px solid #6B7280')) 
                      }}>
                        <div style={{ fontSize: '18px', display: 'flex', alignItems: 'center' }}>
                          {n.type === 'OVERSPEED' ? '🚨' : (n.type === 'IGNITION_ON' ? '🟢' : (n.type === 'IDLE_15MIN' ? '⏱️' : '🔴'))}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
                          <span style={{ color: 'white', fontSize: '12px', fontWeight: 'bold' }}>{n.deviceName}</span>
                          <span style={{ color: '#9CA3AF', fontSize: '11px', marginTop: '2px' }}>
                            {n.type === 'OVERSPEED' && `⚠️ Exceso de velocidad: ${n.speed.toFixed(1)} km/h`}
                            {n.type === 'IGNITION_ON' && '🔑 Motor Encendido'}
                            {n.type === 'IGNITION_OFF' && '🔑 Motor Apagado'}
                            {n.type === 'IDLE_15MIN' && '⏱️ Ralentí prolongado (15 min)'}
                          </span>
                          <span style={{ color: '#6B7280', fontSize: '10px', marginTop: '6px', alignSelf: 'flex-end' }}>
                            {n.time.toLocaleTimeString()}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 3 y 4. ⚡ VELOCIDAD EN VIVO Y ? GUÍA RÁPIDA (SOLO ESCRITORIO — OCULTOS EN CELULARES Y TABLETS) */}
          {!isMobileOrTablet && (
            <>
              <div style={{ position: 'relative' }}>
                <button
                  onClick={toggleLiveSpeedMode}
                  title={liveSpeedMode ? 'Desactivar Radar de Velocidad en Vivo' : `Activar Velocidad en Vivo (> ${speedLimit} km/h)`}
                  style={{
                    backgroundColor: liveSpeedMode ? '#DC2626' : 'rgba(15, 23, 42, 0.95)',
                    border: liveSpeedMode ? '2px solid #FCA5A5' : '2px solid rgba(0,0,0,0.2)',
                    borderRadius: '4px',
                    width: '34px',
                    height: '34px',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    boxShadow: liveSpeedMode ? '0 0 12px rgba(239, 68, 68, 0.85)' : '0 1px 5px rgba(0,0,0,0.65)',
                    position: 'relative',
                    transition: 'all 0.2s'
                  }}
                >
                  <span style={{ fontSize: '16px' }}>⚡</span>
                  {overspeedCount > 0 && (
                    <span style={{
                      position: 'absolute', top: '-6px', right: '-6px', backgroundColor: '#EF4444',
                      color: 'white', fontSize: '10px', fontWeight: 'bold', width: '18px', height: '18px',
                      borderRadius: '50%', display: 'flex', justifyContent: 'center', alignItems: 'center',
                      border: '1px solid white', boxShadow: '0 2px 4px rgba(0,0,0,0.4)', animation: 'pulse 1.2s infinite'
                    }}>
                      {overspeedCount > 9 ? '9+' : overspeedCount}
                    </span>
                  )}
                </button>
              </div>

              <div style={{ position: 'relative' }}>
                <button
                  onClick={handleOpenTutorial}
                  title="Ver guía rápida: Radar de Velocidad en Vivo"
                  style={{
                    backgroundColor: 'rgba(15, 23, 42, 0.95)',
                    border: '2px solid rgba(59, 130, 246, 0.45)',
                    borderRadius: '4px',
                    width: '34px',
                    height: '34px',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    boxShadow: '0 1px 5px rgba(0,0,0,0.65)',
                    color: '#60A5FA',
                    fontWeight: '900',
                    fontSize: '15px',
                    transition: 'all 0.2s'
                  }}
                >
                  ?
                </button>
              </div>
            </>
          )}
        </div>

        {/* === ⚡ BARRA FLOTANTE HUD: RADAR DE VELOCIDAD EN VIVO (SOLO ESCRITORIO) === */}
        {!isMobileOrTablet && liveSpeedMode && (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              top: '15px',
              left: '60px',
              maxWidth: isListOpen ? 'calc(100vw - 470px)' : '560px',
              zIndex: 9998,
              backgroundColor: 'rgba(17, 24, 39, 0.94)',
              backdropFilter: 'blur(12px)',
              border: overspeedCount > 0 ? '1.5px solid #EF4444' : '1px solid #374151',
              borderRadius: '12px',
              padding: '10px 14px',
              boxShadow: overspeedCount > 0 ? '0 8px 25px rgba(239, 68, 68, 0.35)' : '0 8px 20px rgba(0,0,0,0.6)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px'
            }}
          >
            {/* FILA SUPERIOR: ESTADO + LÍMITE EDITABLE + CERRAR */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{
                  width: '10px', height: '10px', borderRadius: '50%',
                  backgroundColor: overspeedCount > 0 ? '#EF4444' : '#10B981',
                  boxShadow: overspeedCount > 0 ? '0 0 8px #EF4444' : '0 0 8px #10B981',
                  animation: 'pulse 1.2s infinite',
                  flexShrink: 0
                }}></span>
                <span style={{ color: '#F9FAFB', fontSize: '12px', fontWeight: '800' }}>
                  {overspeedCount > 0
                    ? `🚨 ${overspeedCount} ${overspeedCount === 1 ? 'unidad' : 'unidades'} en exceso`
                    : '📡 Radar Velocidad en Vivo'}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '11px', color: '#9CA3AF', fontWeight: '600' }}>Límite:</span>
                <input
                  type="number"
                  min="1"
                  value={speedLimit}
                  onChange={(e) => setSpeedLimit(Number(e.target.value) || 0)}
                  style={{
                    width: '54px', backgroundColor: '#1F2937', border: '1px solid #EF4444',
                    color: '#FCA5A5', borderRadius: '6px', padding: '3px 6px', textAlign: 'center',
                    fontWeight: 'bold', fontSize: '12px', outline: 'none'
                  }}
                />
                <span style={{ fontSize: '11px', color: '#9CA3AF', fontWeight: '600' }}>km/h</span>

                <button
                  onClick={toggleLiveSpeedMode}
                  style={{
                    marginLeft: '4px', backgroundColor: 'rgba(239, 68, 68, 0.18)', color: '#FCA5A5',
                    border: '1px solid rgba(239, 68, 68, 0.45)', borderRadius: '6px',
                    padding: '4px 8px', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer'
                  }}
                >
                  ✕ Salir
                </button>
              </div>
            </div>

            {/* FILA INFERIOR: LISTA RÁPIDA DE VEHÍCULOS EN EXCESO O MENSAJE DE ESCANEO */}
            {overspeedCount === 0 ? (
              <div style={{ fontSize: '11px', color: '#9CA3AF', fontStyle: 'italic' }}>
                Escaneando flota en tiempo real... Al superar {speedLimit} km/h se seleccionará automáticamente.
              </div>
            ) : (
              <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
                {speedingDevices.map(dev => {
                  const pos = getDevicePosition(dev.id);
                  const kmh = pos ? (pos.speed * 1.852).toFixed(0) : 0;
                  const isFocused = selectedDevice?.id === dev.id;

                  return (
                    <button
                      key={dev.id}
                      onClick={() => handleDeviceClick(dev, pos)}
                      style={{
                        display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0,
                        padding: '5px 10px', borderRadius: '999px', cursor: 'pointer',
                        backgroundColor: isFocused ? '#DC2626' : 'rgba(239, 68, 68, 0.15)',
                        border: isFocused ? '1px solid #FECACA' : '1px solid rgba(239, 68, 68, 0.4)',
                        color: 'white', fontSize: '11px', fontWeight: '700', transition: 'all 0.2s'
                      }}
                    >
                      <span>🚨 {dev.name}</span>
                      <span style={{ backgroundColor: 'rgba(0,0,0,0.35)', padding: '1px 6px', borderRadius: '999px', color: '#FDE047' }}>
                        {kmh} km/h
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <MapContainer center={[4.142, -73.626]} zoom={13} style={{ height: '100%', width: '100%' }} ref={setMap}>
          <TileLayer url={MAP_TILES[mapStyle].url} attribution={MAP_TILES[mapStyle].attribution} />          
          
          <MarkerClusterGroup chunkedLoading maxClusterRadius={80} iconCreateFunction={createClusterCustomIcon}>
            {filteredDevices.map(device => {
              const pos = getDevicePosition(device.id);
              if (!pos) return null; 
              
              const isSuspended = checkIsSuspended(device);
              const isOverspeed = isDeviceOverspeed(device, pos);

              const batteryInfo = getBatteryInfo(device, pos);
              const isMoving = pos.speed > 0;
              const rawIgnition = pos.attributes?.ignition;
              const hasIgnition = (rawIgnition !== undefined && rawIgnition !== null) || isMoving;
              const finalIgnition = isMoving ? true : rawIgnition;

              const isUnknown = !device.lastUpdate;

              const estadoStr = isSuspended 
                ? '🚫 Suspendido por Falta de Pago' 
                : (isUnknown ? '⚪ Nunca conectado' : (device.status === 'online' ? '🟢 Conectado' : '🔴 Apagado'));
              
              const ultimaConexion = device.lastUpdate ? new Date(device.lastUpdate).toLocaleString('es-CO') : 'Desconocida';

              const assignedDriver = device.attributes?.driverId ? driverMap[device.attributes.driverId] : null;

              return (
                <Marker 
                  key={device.id}
                  ref={(el) => {
                    if (el) markerRefs.current[device.id] = el;
                  }}
                  position={[pos.latitude, pos.longitude]} 
                  icon={createCustomMarker(device, pos.speed, device.status, isSuspended)}
                  eventHandlers={{ click: () => handleDeviceClick(device, pos) }}
                >
                  <Popup>
                    <b style={{color: isSuspended || isOverspeed ? '#EF4444' : 'black', fontSize:'13px', textDecoration: isSuspended ? 'line-through' : 'none'}}>
                      {isOverspeed ? '🚨 ' : ''}{device.name}
                    </b><br/>

                    {assignedDriver && !isSuspended && (
                      <span style={{color:'#3B82F6', fontSize:'11px', fontWeight: 'bold'}}>👨‍✈️ Conductor: {assignedDriver.name}</span>
                    )}
                    {assignedDriver && !isSuspended && <br/>}

                    <span style={{color: isOverspeed ? '#DC2626' : '#666', fontSize:'12px', fontWeight: isOverspeed ? 'bold' : 'normal'}}>
                      Velocidad: {(pos.speed * 1.852).toFixed(1)} km/h {isOverspeed ? `(Límite ${speedLimit})` : ''}
                    </span><br/>
                    <span style={{color: isSuspended ? '#EF4444' : '#666', fontSize:'11px', fontWeight: isSuspended ? 'bold' : 'normal'}}>Estado: {estadoStr}</span><br/>
                    <span style={{color:'#666', fontSize:'11px'}}>Últ. conexión: {ultimaConexion}</span><br/>
                    {hasIgnition && !isSuspended && (<span style={{color: finalIgnition ? '#10B981' : '#6B7280', fontSize:'11px'}}>🔑 Motor: {finalIgnition ? 'Encendido' : 'Apagado'}</span>)}<br/>
                    
                    {/* 🛣️ KILOMETRAJE RECORRIDO EN EL DÍA */}
                    {!isSuspended && (
                      <>
                        <span style={{color:'#2563EB', fontSize:'11px', fontWeight: 'bold'}}>
                          🛣️ Recorrido hoy: {loadingDistance[device.id] ? 'Calculando...' : `${dailyDistances[device.id] ?? '0.00'} km`}
                        </span><br/>
                      </>
                    )}

                    {batteryInfo.text && !isSuspended && (<span style={{color: batteryInfo.color, fontSize:'11px', fontWeight: 'bold'}}>Batería: {batteryInfo.text}</span>)}
                    
                    <div style={{ marginTop: '10px' }}>
                      <button 
                        onClick={(e) => { e.stopPropagation(); openStreetView(pos.latitude, pos.longitude); }}
                        style={{ backgroundColor: '#3B82F6', color: 'white', border: 'none', borderRadius: '6px', padding: '6px 0', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer', width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', boxShadow: '0 2px 4px rgba(0,0,0,0.2)' }}
                      >
                        👁️ Ver Street View
                      </button>
                    </div>
                  </Popup>
                </Marker>
              )
            })}
          </MarkerClusterGroup>
        </MapContainer>
      </div>

      {/* 🛠️ KPIs */}
      {!isMobile && (
        <div style={{ position: 'absolute', bottom: 30, left: 15, zIndex: 1000, display: 'flex', flexWrap: 'wrap', gap: '8px', pointerEvents: 'none', maxWidth: 'calc(100vw - 30px)' }}>
          <div onClick={() => handleFilterChange('all')} style={{...styles.kpiCard, pointerEvents: 'auto', border: filter === 'all' ? '1.5px solid #3B82F6' : '1px solid rgba(255,255,255,0.1)'}}>
            <span style={styles.kpiLabel}>Total</span><span style={styles.kpiValue}>{totalCount}</span>
          </div>
          <div onClick={() => handleFilterChange('moving')} style={{...styles.kpiCard, pointerEvents: 'auto', border: filter === 'moving' ? '1.5px solid #10B981' : '1px solid rgba(255,255,255,0.1)'}}>
            <span style={styles.kpiLabel}>En Ruta</span><span style={{...styles.kpiValue, color: '#10B981'}}>{movingCount}</span>
          </div>
          <div onClick={() => handleFilterChange('stopped')} style={{...styles.kpiCard, pointerEvents: 'auto', border: filter === 'stopped' ? '1.5px solid #8B5CF6' : '1px solid rgba(255,255,255,0.1)'}}>
            <span style={styles.kpiLabel}>Detenidos</span><span style={{...styles.kpiValue, color: '#8B5CF6'}}>{stoppedCount}</span>
          </div>
          <div onClick={() => handleFilterChange('online')} style={{...styles.kpiCard, pointerEvents: 'auto', border: filter === 'online' ? '1.5px solid #10B981' : '1px solid rgba(255,255,255,0.1)'}}>
            <span style={styles.kpiLabel}>Online</span><span style={{...styles.kpiValue, color: '#10B981'}}>{onlineCount}</span>
          </div>
          <div onClick={() => handleFilterChange('offline')} style={{...styles.kpiCard, pointerEvents: 'auto', border: filter === 'offline' ? '1.5px solid #EF4444' : '1px solid rgba(255,255,255,0.1)'}}>
            <span style={styles.kpiLabel}>Apagados</span><span style={{...styles.kpiValue, color: '#EF4444'}}>{offlineCount}</span>
          </div>
          <div onClick={() => handleFilterChange('unknown')} style={{...styles.kpiCard, pointerEvents: 'auto', border: filter === 'unknown' ? '1.5px solid #9CA3AF' : '1px solid rgba(255,255,255,0.1)'}}>
            <span style={styles.kpiLabel}>Nunca</span><span style={{...styles.kpiValue, color: '#9CA3AF'}}>{unknownCount}</span>
          </div>
          {!isMobileOrTablet && (
            <div onClick={toggleLiveSpeedMode} style={{...styles.kpiCard, pointerEvents: 'auto', backgroundColor: liveSpeedMode ? 'rgba(220, 38, 38, 0.9)' : 'rgba(17, 24, 39, 0.85)', border: liveSpeedMode || overspeedCount > 0 ? '1.5px solid #EF4444' : '1px solid rgba(255,255,255,0.1)'}}>
              <span style={{...styles.kpiLabel, color: liveSpeedMode ? '#FEE2E2' : '#FCA5A5'}}>⚡ Exceso Vel</span>
              <span style={{...styles.kpiValue, color: liveSpeedMode ? '#FFFFFF' : '#EF4444'}}>{overspeedCount}</span>
            </div>
          )}
        </div>
      )}

      {/* PANEL FLOTANTE DE UNIDADES */}
      <div style={{ position: 'absolute', top: 15, right: 15, bottom: isListOpen ? 15 : 'auto', width: isListOpen ? (isMobile ? 'calc(100% - 30px)' : '380px') : '44px', height: isListOpen ? 'auto' : '44px', maxHeight: isListOpen ? 'calc(100% - 30px)' : '44px', backgroundColor: 'rgba(15, 23, 42, 0.85)', backdropFilter: 'blur(16px)', borderRadius: '14px', border: '1px solid rgba(255,255,255,0.08)', zIndex: 1000, display: 'flex', flexDirection: 'column', transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)', boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)', overflow: 'hidden' }}>
        
        <div style={{ padding: isListOpen ? '14px 16px' : '0', height: isListOpen ? 'auto' : '100%', borderBottom: isListOpen ? '1px solid rgba(255,255,255,0.08)' : 'none', display: 'flex', justifyContent: isListOpen ? 'space-between' : 'center', alignItems: 'center' }}>
          {isListOpen && (
            <div>
              <h3 style={{ margin: 0, color: '#F3F4F6', fontSize: '14px', fontWeight: '700' }}>Flota Activa ({filteredDevices.length})</h3>
              <p style={{ margin: '2px 0 0 0', color: filter === 'overspeed' ? '#FCA5A5' : '#9CA3AF', fontSize: '10px', textTransform: 'uppercase', fontWeight: '600' }}>
                Filtro: {filterLabels[filter] || filter}
              </p>
            </div>
          )}
          <button onClick={() => setIsListOpen(!isListOpen)} style={{ background: isListOpen ? 'rgba(255,255,255,0.05)' : 'transparent', border: 'none', color: '#9CA3AF', cursor: 'pointer', fontSize: isListOpen ? '14px' : '18px', width: isListOpen ? '28px' : '100%', height: isListOpen ? '28px' : '100%', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s' }}>
            {isListOpen ? '✕' : '🚚'}
          </button>
        </div>

        {isListOpen && (
          <div style={{ padding: '10px 16px 0 16px' }}>
            <input 
              type="text" 
              placeholder="🔍 Buscar vehículo..." 
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              style={{ width: '100%', padding: '8px 12px', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.1)', backgroundColor: 'rgba(0,0,0,0.3)', color: '#F3F4F6', outline: 'none', fontSize: '13px', boxSizing: 'border-box' }}
            />
          </div>
        )}

        {isListOpen && (
          <div style={{ overflowY: 'auto', flex: 1, padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {filteredDevices.length === 0 && filter === 'overspeed' && (
              <div style={{ textAlign: 'center', padding: '30px 12px', color: '#9CA3AF', fontSize: '12px' }}>
                ✅ Ningún vehículo supera los <b>{speedLimit} km/h</b> en este momento.
              </div>
            )}

            {filteredDevices.map(device => {
              const pos = getDevicePosition(device.id);
              const isMoving = pos && pos.speed > 0;
              const isSelected = selectedDevice?.id === device.id;
              const isArmed = armedDevices[device.id] || false;
              const isOverspeed = isDeviceOverspeed(device, pos);
              
              const isUnknown = !device.lastUpdate;
              const isSuspended = checkIsSuspended(device);

              let statusDotColor = '#8B5CF6'; 
              if (isSuspended) statusDotColor = '#374151'; 
              else if (isUnknown) statusDotColor = '#9CA3AF'; 
              else if (device.status !== 'online') statusDotColor = '#EF4444'; 
              else if (isOverspeed) statusDotColor = '#EF4444';
              else if (isMoving) statusDotColor = '#10B981'; 

              let listStatusText = '0 km/h';
              if (isSuspended) listStatusText = '🚫 Servicio Suspendido';
              else if (isUnknown) listStatusText = 'Nunca conectado';
              else if (device.status !== 'online') listStatusText = 'Apagado';
              else if (pos) listStatusText = `${isOverspeed ? '🚨 ' : ''}${(pos.speed * 1.852).toFixed(0)} km/h`;

              const batteryInfo = getBatteryInfo(device, pos);
              const rawIgnition = pos?.attributes?.ignition;
              const hasIgnition = (rawIgnition !== undefined && rawIgnition !== null) || isMoving;
              const finalIgnition = isMoving ? true : rawIgnition;

              const assignedDriver = device.attributes?.driverId ? driverMap[device.attributes.driverId] : null;

              return (
                <div 
                  key={device.id} 
                  onClick={() => handleDeviceClick(device, pos)}
                  style={{
                    padding: '12px', borderRadius: '10px', cursor: 'pointer',
                    backgroundColor: isOverspeed
                      ? (isSelected ? 'rgba(220, 38, 38, 0.28)' : 'rgba(239, 68, 68, 0.14)')
                      : (isSelected ? 'rgba(37, 99, 235, 0.18)' : 'rgba(255,255,255,0.02)'),
                    border: isOverspeed
                      ? '1px solid rgba(239, 68, 68, 0.7)'
                      : (isSelected ? '1px solid rgba(59, 130, 246, 0.4)' : (isArmed ? '1px solid rgba(234, 179, 8, 0.3)' : '1px solid rgba(255,255,255,0.04)')),
                    transition: 'all 0.2s ease', display: 'flex', flexDirection: 'column', gap: '10px', opacity: isSuspended ? 0.6 : 1
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: statusDotColor, boxShadow: `0 0 8px ${statusDotColor}`, flexShrink: 0 }}></div>
                    
                    <div style={{ overflow: 'hidden', flex: 1 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong style={{ color: isOverspeed ? '#FCA5A5' : (isSelected ? '#60A5FA' : (isArmed ? '#FDE047' : '#F9FAFB')), fontSize: '12.5px', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden', fontWeight: '600', textDecoration: isSuspended ? 'line-through' : 'none' }}>
                          {isSuspended ? '🚫 ' : ''}{device.name}
                        </strong>
                        
                        <div style={{ display: 'flex', gap: '4px', alignItems: 'center', flexShrink: 0 }}>
                          {hasIgnition && !isSuspended && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '3px', padding: '2px 5px', borderRadius: '4px', backgroundColor: finalIgnition ? 'rgba(16, 185, 129, 0.15)' : 'rgba(107, 114, 128, 0.2)', border: `1px solid ${finalIgnition ? 'rgba(16, 185, 129, 0.3)' : 'rgba(107, 114, 128, 0.3)'}` }}>
                              <span style={{ fontSize: '10px' }}>🔑</span>
                              <span style={{ fontSize: '9px', color: finalIgnition ? '#10B981' : '#9CA3AF', fontWeight: '800' }}>
                                {finalIgnition ? 'ON' : 'OFF'}
                              </span>
                            </div>
                          )}

                          {batteryInfo.text && !isSuspended && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '3px', padding: '2px 5px', borderRadius: '4px', backgroundColor: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)' }}>
                              <span style={{ fontSize: '10px' }}>🔋</span>
                              <span style={{ fontSize: '9px', color: batteryInfo.color, fontWeight: '800' }}>
                                {batteryInfo.text}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                      
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
                        <span style={{ fontSize: '11px', color: isSuspended || isOverspeed ? '#EF4444' : '#9CA3AF', fontWeight: isOverspeed ? '800' : '500' }}>
                          {listStatusText}
                        </span>
                        
                        <div style={{ display: 'flex', gap: '4px' }} onClick={(e) => e.stopPropagation()}>
                          
                          {isSuspended ? (
                             <span style={{ fontSize: '10px', color: '#EF4444', fontWeight: 'bold', padding: '2px 0' }}>COMUNICARSE CON ADMINISTRACIÓN</span>
                          ) : (
                            <>
                              <button onClick={(e) => { e.stopPropagation(); setIconEditModal({ isOpen: true, device: device }); }} style={{ backgroundColor: 'transparent', border: '1px solid rgba(59, 130, 246, 0.5)', color: '#60A5FA', padding: '2px 6px', borderRadius: '5px', fontSize: '9px', fontWeight: '700', cursor: 'pointer' }}>✏️ Ícono</button>
                              <button onClick={(e) => { e.stopPropagation(); setArmedDevices(prev => ({...prev, [device.id]: !isArmed})); }} style={{ backgroundColor: isArmed ? 'rgba(234, 179, 8, 0.15)' : 'transparent', border: isArmed ? '1px solid #EAB308' : '1px solid rgba(156, 163, 175, 0.3)', color: isArmed ? '#EAB308' : '#9CA3AF', padding: '2px 6px', borderRadius: '5px', fontSize: '9px', fontWeight: '700', cursor: 'pointer' }}>{isArmed ? '🔔 Vigilando' : '🔕 Vigilar'}</button>
                              <button onClick={() => handleEngineControl(device.id, device.name, true)} style={{ backgroundColor: 'transparent', border: '1px solid rgba(239, 68, 68, 0.5)', color: '#EF4444', padding: '2px 6px', borderRadius: '5px', fontSize: '9px', fontWeight: '700', cursor: 'pointer' }}>Apagar</button>
                              <button onClick={() => handleEngineControl(device.id, device.name, false)} style={{ backgroundColor: 'transparent', border: '1px solid rgba(16, 185, 129, 0.5)', color: '#10B981', padding: '2px 6px', borderRadius: '5px', fontSize: '9px', fontWeight: '700', cursor: 'pointer' }}>Activar</button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 🟢 ETIQUETA DEL CONDUCTOR ASIGNADO (CLICKEABLE) */}
                  {assignedDriver && !isSuspended && (
                    <div 
                      onClick={(e) => { 
                        e.stopPropagation(); 
                        setDriverViewModal({ isOpen: true, driver: assignedDriver }); 
                      }}
                      style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px', backgroundColor: 'rgba(0,0,0,0.2)', padding: '6px 10px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)', cursor: 'pointer', transition: 'all 0.2s ease' }}
                      onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'rgba(59, 130, 246, 0.1)'}
                      onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'rgba(0,0,0,0.2)'}
                      title="Ver información del conductor"
                    >
                      <div style={{ width: '24px', height: '24px', borderRadius: '50%', backgroundColor: '#374151', display: 'flex', justifyContent: 'center', alignItems: 'center', overflow: 'hidden', border: '1px solid #3B82F6', flexShrink: 0 }}>
                        {assignedDriver.attributes?.photo ? (
                          <img src={assignedDriver.attributes.photo} alt="Conductor" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          <span style={{ fontSize: '12px' }}>👤</span>
                        )}
                      </div>
                      <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                        <span style={{ fontSize: '9px', color: '#9CA3AF', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Conductor</span>
                        <span style={{ fontSize: '12px', color: '#F3F4F6', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 'bold' }}>
                          {assignedDriver.name}
                        </span>
                      </div>
                      <div style={{ fontSize: '14px', color: '#60A5FA' }}>ℹ️</div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* 🎓 MODAL DE TUTORIAL CORTO: NUEVA ACTUALIZACIÓN VELOCIDAD EN VIVO (SOLO ESCRITORIO) */}
      {!isMobileOrTablet && showTutorial && (
        <div
          onClick={handleCloseTutorial}
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(2, 6, 23, 0.72)', backdropFilter: 'blur(5px)',
            zIndex: 100000, display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: '16px'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: '#111827', borderRadius: '16px', width: '100%', maxWidth: '410px',
              border: '1px solid rgba(239, 68, 68, 0.45)',
              boxShadow: '0 25px 50px -12px rgba(0,0,0,0.8), 0 0 25px rgba(239, 68, 68, 0.18)',
              overflow: 'hidden', animation: 'tutorialPopIn 0.25s ease-out'
            }}
          >
            {/* CABECERA */}
            <div style={{ padding: '16px 20px 12px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #1F2937' }}>
              <span style={{ backgroundColor: 'rgba(239, 68, 68, 0.16)', color: '#FCA5A5', border: '1px solid rgba(239, 68, 68, 0.4)', fontSize: '10px', fontWeight: '800', padding: '3px 9px', borderRadius: '999px', letterSpacing: '0.6px' }}>
                ✨ {currentStepData.badge}
              </span>
              <button
                onClick={handleCloseTutorial}
                title="Cerrar tutorial"
                style={{ background: 'rgba(255,255,255,0.06)', border: 'none', color: '#9CA3AF', width: '28px', height: '28px', borderRadius: '50%', cursor: 'pointer', fontSize: '13px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                ✕
              </button>
            </div>

            {/* CONTENIDO DEL PASO */}
            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <h3 style={{ margin: '0 0 6px 0', color: '#FFFFFF', fontSize: '18px', fontWeight: '800' }}>
                  {currentStepData.title}
                </h3>
                <p style={{ margin: 0, color: '#D1D5DB', fontSize: '13px', lineHeight: '1.5' }}>
                  {currentStepData.description}
                </p>
              </div>

              {/* VISTA PREVIA VISUAL */}
              {currentStepData.preview}

              {/* TIP DESTACADO */}
              <div style={{ backgroundColor: 'rgba(37, 99, 235, 0.1)', borderLeft: '3px solid #3B82F6', padding: '10px 12px', borderRadius: '6px', color: '#BFDBFE', fontSize: '12px', lineHeight: '1.45' }}>
                💡 {currentStepData.highlight}
              </div>

              {/* INDICADORES DE PROGRESO (PUNTOS) */}
              <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', marginTop: '2px' }}>
                {TUTORIAL_STEPS.map((_, idx) => (
                  <button
                    key={idx}
                    onClick={() => setTutorialStep(idx)}
                    aria-label={`Ir al paso ${idx + 1}`}
                    style={{
                      width: tutorialStep === idx ? '24px' : '8px',
                      height: '8px',
                      borderRadius: '999px',
                      border: 'none',
                      padding: 0,
                      cursor: 'pointer',
                      backgroundColor: tutorialStep === idx ? '#EF4444' : '#374151',
                      transition: 'all 0.2s ease'
                    }}
                  />
                ))}
              </div>
            </div>

            {/* PIE CON BOTONES DE NAVEGACIÓN */}
            <div style={{ padding: '14px 20px', backgroundColor: 'rgba(0,0,0,0.25)', borderTop: '1px solid #1F2937', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
              {tutorialStep === 0 ? (
                <button
                  onClick={handleCloseTutorial}
                  style={{ background: 'none', border: 'none', color: '#9CA3AF', fontSize: '12px', fontWeight: '600', cursor: 'pointer', padding: '6px 4px' }}
                >
                  Omitir
                </button>
              ) : (
                <button
                  onClick={() => setTutorialStep(prev => prev - 1)}
                  style={{ backgroundColor: '#1F2937', border: '1px solid #374151', color: '#E5E7EB', fontSize: '12px', fontWeight: '700', cursor: 'pointer', padding: '8px 14px', borderRadius: '8px' }}
                >
                  ← Anterior
                </button>
              )}

              {!isLastTutorialStep ? (
                <button
                  onClick={() => setTutorialStep(prev => prev + 1)}
                  style={{ backgroundColor: '#2563EB', border: 'none', color: 'white', fontSize: '12px', fontWeight: '700', cursor: 'pointer', padding: '8px 16px', borderRadius: '8px', boxShadow: '0 4px 10px rgba(37, 99, 235, 0.35)' }}
                >
                  Siguiente →
                </button>
              ) : (
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    onClick={handleCloseTutorial}
                    style={{ backgroundColor: '#1F2937', border: '1px solid #374151', color: '#D1D5DB', fontSize: '12px', fontWeight: '700', cursor: 'pointer', padding: '8px 12px', borderRadius: '8px' }}
                  >
                    Entendido
                  </button>
                  <button
                    onClick={handleTryLiveSpeedFromTutorial}
                    style={{ backgroundColor: '#DC2626', border: 'none', color: 'white', fontSize: '12px', fontWeight: '800', cursor: 'pointer', padding: '8px 14px', borderRadius: '8px', boxShadow: '0 4px 12px rgba(220, 38, 38, 0.45)' }}
                  >
                    ⚡ Probar ahora
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL PARA ELEGIR EL SPRITE */}
      {iconEditModal.isOpen && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)', zIndex: 99999, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => setIconEditModal({ isOpen: false, device: null })}>
          <div style={{ backgroundColor: '#111827', padding: '20px', borderRadius: '12px', border: '1px solid #374151', width: '90%', maxWidth: '420px', boxShadow: '0 10px 25px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column', gap: '15px' }} onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: 0, color: 'white', fontSize: '16px', textAlign: 'center' }}>Seleccionar Vehículo<br/><span style={{fontSize: '12px', color: '#9CA3AF', fontWeight: 'normal'}}>{iconEditModal.device?.name}</span></h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px', maxHeight: '60vh', overflowY: 'auto', padding: '5px' }}>
              {Object.keys(VEHICLE_SPRITES).map(key => {
                const sprite = VEHICLE_SPRITES[key];
                return (
                  <button key={key} onClick={() => handleSaveIcon(key)} style={{ backgroundColor: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px', padding: '12px 5px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', cursor: 'pointer', color: 'white' }}>
                    <img src={sprite.url} onError={(e) => { e.target.onerror = null; e.target.src = 'https://img.icons8.com/fluency/96/car.png'; }} style={{ width: '32px', height: '32px', objectFit: 'contain' }} alt={sprite.label} />
                    <span style={{ fontSize: '10px', fontWeight: 'bold', textAlign: 'center' }}>{sprite.label}</span>
                  </button>
                )
              })}
            </div>
            <button onClick={() => setIconEditModal({ isOpen: false, device: null })} style={{ marginTop: '5px', padding: '10px', borderRadius: '8px', backgroundColor: '#374151', color: 'white', border: 'none', cursor: 'pointer', fontWeight: 'bold' }}>Cancelar</button>
          </div>
        </div>
      )}

      {/* 🟢 MODAL DE INFORMACIÓN DEL CONDUCTOR (CREDENCIAL) */}
      {driverViewModal.isOpen && driverViewModal.driver && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.7)', zIndex: 99999, display: 'flex', justifyContent: 'center', alignItems: 'center', backdropFilter: 'blur(5px)' }} onClick={() => setDriverViewModal({ isOpen: false, driver: null })}>
          <div style={{ backgroundColor: '#111827', borderRadius: '16px', width: '90%', maxWidth: '350px', border: '1px solid #374151', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.7)', overflow: 'hidden', position: 'relative' }} onClick={e => e.stopPropagation()}>
            <div style={{ backgroundColor: '#2563EB', height: '80px', width: '100%', position: 'absolute', top: 0, zIndex: 0 }}></div>
            
            <button onClick={() => setDriverViewModal({ isOpen: false, driver: null })} style={{ position: 'absolute', top: '10px', right: '10px', background: 'rgba(0,0,0,0.5)', border: 'none', color: 'white', width: '28px', height: '28px', borderRadius: '50%', cursor: 'pointer', zIndex: 10, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>✕</button>

            <div style={{ padding: '25px 20px 20px 20px', position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <div style={{ width: '110px', height: '110px', borderRadius: '50%', border: '4px solid #111827', backgroundColor: '#374151', overflow: 'hidden', display: 'flex', justifyContent: 'center', alignItems: 'center', boxShadow: '0 4px 10px rgba(0,0,0,0.3)', marginBottom: '15px', marginTop: '10px' }}>
                {driverViewModal.driver.attributes?.photo ? (
                  <img src={driverViewModal.driver.attributes.photo} alt={driverViewModal.driver.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : (
                  <span style={{ fontSize: '45px' }}>👤</span>
                )}
              </div>

              <h2 style={{ margin: '0 0 5px 0', color: 'white', fontSize: '20px', textAlign: 'center' }}>{driverViewModal.driver.name}</h2>
              <p style={{ margin: 0, color: '#9CA3AF', fontSize: '13px', backgroundColor: 'rgba(255,255,255,0.05)', padding: '4px 12px', borderRadius: '12px' }}>
                ID: {driverViewModal.driver.uniqueId}
              </p>

              <div style={{ width: '100%', marginTop: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {driverViewModal.driver.attributes?.phone && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', backgroundColor: 'rgba(0,0,0,0.2)', padding: '10px', borderRadius: '8px', border: '1px solid #1F2937' }}>
                    <span style={{ fontSize: '18px' }}>📞</span>
                    <div>
                      <div style={{ fontSize: '10px', color: '#9CA3AF', textTransform: 'uppercase' }}>Teléfono</div>
                      <div style={{ color: '#60A5FA', fontWeight: 'bold', fontSize: '14px' }}>{driverViewModal.driver.attributes.phone}</div>
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', gap: '10px' }}>
                  {driverViewModal.driver.attributes?.bloodType && (
                    <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: '8px', backgroundColor: 'rgba(0,0,0,0.2)', padding: '10px', borderRadius: '8px', border: '1px solid #1F2937' }}>
                      <span style={{ fontSize: '18px' }}>🩸</span>
                      <div>
                        <div style={{ fontSize: '10px', color: '#9CA3AF', textTransform: 'uppercase' }}>Sangre</div>
                        <div style={{ color: '#F3F4F6', fontWeight: 'bold', fontSize: '13px' }}>{driverViewModal.driver.attributes.bloodType}</div>
                      </div>
                    </div>
                  )}
                  {driverViewModal.driver.attributes?.eps && (
                    <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: '8px', backgroundColor: 'rgba(0,0,0,0.2)', padding: '10px', borderRadius: '8px', border: '1px solid #1F2937' }}>
                      <span style={{ fontSize: '18px' }}>🏥</span>
                      <div style={{ overflow: 'hidden' }}>
                        <div style={{ fontSize: '10px', color: '#9CA3AF', textTransform: 'uppercase' }}>EPS</div>
                        <div style={{ color: '#F3F4F6', fontWeight: 'bold', fontSize: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{driverViewModal.driver.attributes.eps}</div>
                      </div>
                    </div>
                  )}
                </div>

                {(() => {
                  let licArray = [];
                  try {
                    licArray = typeof driverViewModal.driver.attributes?.licenses === 'string' ? JSON.parse(driverViewModal.driver.attributes.licenses) : (driverViewModal.driver.attributes?.licenses || []);
                  } catch(e) {}
                  if (licArray.length > 0) {
                    return (
                      <div style={{ backgroundColor: 'rgba(37, 99, 235, 0.05)', padding: '10px', borderRadius: '8px', border: '1px solid rgba(37, 99, 235, 0.2)' }}>
                        <div style={{ fontSize: '10px', color: '#60A5FA', textTransform: 'uppercase', marginBottom: '8px', fontWeight: 'bold' }}>Licencias Autorizadas</div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                          {licArray.map((lic, idx) => (
                            <span key={idx} style={{ backgroundColor: 'rgba(37, 99, 235, 0.15)', color: '#93C5FD', fontSize: '11px', padding: '4px 8px', borderRadius: '4px', border: '1px solid rgba(37, 99, 235, 0.3)' }}>
                              🪪 {lic.category} (Vence: {lic.expiration || 'N/A'})
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  }
                  return null;
                })()}

                {driverViewModal.driver.attributes?.restrictions && (
                  <div style={{ backgroundColor: 'rgba(248, 113, 113, 0.05)', padding: '10px', borderRadius: '8px', border: '1px solid rgba(248, 113, 113, 0.2)' }}>
                    <div style={{ fontSize: '10px', color: '#F87171', textTransform: 'uppercase', marginBottom: '4px', fontWeight: 'bold' }}>⚠️ Restricciones Médicas</div>
                    <div style={{ color: '#FECACA', fontSize: '12px', fontStyle: 'italic' }}>
                      {driverViewModal.driver.attributes.restrictions}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

    </main>
  );
}

const styles = {
  kpiCard: { 
    display: 'flex', flexDirection: 'column', justifyContent: 'center',
    backgroundColor: 'rgba(17, 24, 39, 0.85)', backdropFilter: 'blur(8px)', 
    padding: '4px 8px', borderRadius: '6px', cursor: 'pointer', 
    transition: 'all 0.2s', boxShadow: '0 2px 8px rgba(0,0,0,0.3)', minWidth: '60px' 
  },
  kpiLabel: { margin: 0, fontSize: '9px', color: '#9CA3AF', textTransform: 'uppercase', fontWeight: 'bold' }, 
  kpiValue: { margin: '0', fontSize: '14px', color: 'white', fontWeight: '900' } 
};