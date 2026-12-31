import React, { useState, useEffect } from 'react';
import { getEffectiveQueryRange, filterHiddenRecords } from '../utils/historyFilter';

// Llaves y Caché de Geocodificación
const LOCATION_IQ_KEY = 'pk.e0a46bceeed78c708e78aacfc0b2942c';
const geoCache = {};

// EL DOMINIO DE TU SERVIDOR
const BASE_URL = 'https://api.globalmonitorgps.com';

// CONSTANTES FÍSICAS Y DE FILTRADO UNIFICADAS
const MAX_REAL_SPEED_KMH = 160;      // Escudo anti-picos GPS
const MIN_MOVING_SPEED_KMH = 3;      // Evita falsos positivos por deriva GPS parqueado
const MAX_SIGNAL_GAP_DIST_MS = 1800000;   // Hasta 30 min para huecos en carretera rural
const MAX_SIGNAL_GAP_ENGINE_MS = 600000;  // Hasta 10 min para continuidad de horas motor

// Utilidad global de fecha local DD/MM/YYYY
const getLocalDateStr = (isoString) => {
  if (!isoString) return '';
  const d = new Date(isoString);
  return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()}`;
};

// Comparador cronológico de fechas DD/MM/YYYY
const compareDateStr = (aStr, bStr) => {
  const [d1, m1, y1] = aStr.split('/');
  const [d2, m2, y2] = bStr.split('/');
  return new Date(y1, m1 - 1, d1) - new Date(y2, m2 - 1, d2);
};

// Distancia geográfica real entre dos coordenadas (en metros)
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

// 🔥 SANITIZADOR UNIVERSAL DE RUTA (Misma fuente limpia para TODOS los reportes)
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

    // Descarta coordenadas nulas/inválidas o velocidades físicamente imposibles
    if (Number.isNaN(lat) || Number.isNaN(lon) || (lat === 0 && lon === 0)) continue;
    if (speedKmh > MAX_REAL_SPEED_KMH) continue;

    // Descarta saltos imposibles (teletransportaciones GPS) respecto al último punto válido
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

// 🔥 MOTOR CINEMÁTICO CENTRALIZADO (Comparte la misma lógica en todos los reportes)
const calculateHarshEvents = (rawRoute) => {
  const cleanRoute = sanitizeRoute(rawRoute);
  const calculatedEvents = [];

  const CONFIG = {
    minSpeedKmh: 15,
    minDeltaVKmh: 15,
    maxTimeSec: 5,
    minTimeSec: 1,
    accelThresholds: { mod: 1.5, harsh: 2.5, extreme: 3.5 },
    brakeThresholds: { mod: 2.0, harsh: 3.0, extreme: 4.5 },
    physicalLimitG: 9.8
  };

  const getSeverity = (accel, isAcceleration) => {
    const t = isAcceleration ? CONFIG.accelThresholds : CONFIG.brakeThresholds;
    if (accel >= t.extreme) return 'Muy Brusco';
    if (accel >= t.harsh) return 'Brusco';
    if (accel >= t.mod) return 'Moderado';
    return 'Normal';
  };

  const smoothedRoute = [];
  for (let i = 0; i < cleanRoute.length; i++) {
    let sumKnots = 0;
    let count = 0;
    for (let j = Math.max(0, i - 1); j <= Math.min(cleanRoute.length - 1, i + 1); j++) {
      sumKnots += Number(cleanRoute[j].speed) || 0;
      count++;
    }
    const speedKmh = (sumKnots / count) * 1.852;
    smoothedRoute.push({
      ...cleanRoute[i],
      speedKmh,
      speedMs: speedKmh / 3.6,
      timeMs: new Date(cleanRoute[i].fixTime).getTime()
    });
  }

  let skipAnalysisUntil = 0;
  for (let i = 0; i < smoothedRoute.length - 1; i++) {
    const p1 = smoothedRoute[i];
    if (p1.timeMs < skipAnalysisUntil || p1.speedKmh < CONFIG.minSpeedKmh) continue;

    let maxAbsAccel = 0;
    let bestEvent = null;

    for (let j = i + 1; j < smoothedRoute.length; j++) {
      const p2 = smoothedRoute[j];
      const deltaT = (p2.timeMs - p1.timeMs) / 1000;
      if (deltaT > CONFIG.maxTimeSec) break;
      if (deltaT < CONFIG.minTimeSec) continue;

      const absDeltaV_Kmh = Math.abs(p2.speedKmh - p1.speedKmh);
      const acceleration = (p2.speedMs - p1.speedMs) / deltaT;
      const absAccel = Math.abs(acceleration);

      if (absAccel > CONFIG.physicalLimitG) continue;

      if (absAccel > maxAbsAccel && absDeltaV_Kmh >= CONFIG.minDeltaVKmh) {
        maxAbsAccel = absAccel;
        const isAccel = acceleration > 0;
        const severity = getSeverity(absAccel, isAccel);

        if (severity !== 'Normal') {
          bestEvent = {
            id: `${isAccel ? 'accel' : 'brake'}_${p2.id}`,
            serverTime: p2.fixTime,
            type: isAccel ? 'harshAcceleration' : 'harshBraking',
            severity,
            speed1: p1.speedKmh,
            speed2: p2.speedKmh,
            deltaT,
            acceleration: absAccel,
            ignition: p2.attributes?.ignition,
            latitude: p2.latitude,
            longitude: p2.longitude
          };
        }
      }
    }
    if (bestEvent) {
      calculatedEvents.push(bestEvent);
      skipAnalysisUntil = new Date(bestEvent.serverTime).getTime();
    }
  }
  return calculatedEvents;
};

// 🔥 ANALIZADOR DE FATIGA Y TIEMPOS DE CONDUCCIÓN
const calculateDrivingHours = (routeData, deviceName) => {
  const cleanRoute = sanitizeRoute(routeData);
  const routeByDay = {};

  cleanRoute.forEach((pos) => {
    const dateStr = getLocalDateStr(pos.fixTime);
    if (!routeByDay[dateStr]) routeByDay[dateStr] = [];
    routeByDay[dateStr].push(pos);
  });

  const results = [];

  Object.keys(routeByDay)
    .sort(compareDateStr)
    .forEach((dateStr) => {
      const dayRoute = routeByDay[dateStr];
      let startTime = null;
      let endTime = null;
      let totalDrivingMs = 0;
      let maxConsecutiveMs = 0;

      let currentSegmentStart = null;
      let lastMovingTime = null;

      dayRoute.forEach((pos) => {
        const speedKmh = (Number(pos.speed) || 0) * 1.852;
        const timeMs = new Date(pos.fixTime).getTime();

        if (speedKmh >= MIN_MOVING_SPEED_KMH) {
          if (!startTime) startTime = pos.fixTime;
          endTime = pos.fixTime;

          if (!currentSegmentStart) {
            currentSegmentStart = timeMs;
            lastMovingTime = timeMs;
          } else {
            const gap = timeMs - lastMovingTime;
            if (gap > 600000) {
              const duration = lastMovingTime - currentSegmentStart;
              totalDrivingMs += duration;
              if (duration > maxConsecutiveMs) maxConsecutiveMs = duration;
              currentSegmentStart = timeMs;
            }
            lastMovingTime = timeMs;
          }
        } else {
          if (currentSegmentStart) {
            const gap = timeMs - lastMovingTime;
            if (gap > 600000) {
              const duration = lastMovingTime - currentSegmentStart;
              totalDrivingMs += duration;
              if (duration > maxConsecutiveMs) maxConsecutiveMs = duration;
              currentSegmentStart = null;
            }
          }
        }
      });

      if (currentSegmentStart && lastMovingTime) {
        const duration = lastMovingTime - currentSegmentStart;
        totalDrivingMs += duration;
        if (duration > maxConsecutiveMs) maxConsecutiveMs = duration;
      }

      if (totalDrivingMs > 0) {
        results.push({
          deviceName,
          dateStr,
          startTime,
          endTime,
          totalDrivingMs,
          maxConsecutiveMs
        });
      }
    });

  return results;
};

// 🔥 MOTOR DIARIO UNIFICADO DESDE TELEMETRÍA CRUDA (/api/reports/route)
// Fuente única para: Resumen Diario, Facturación, Hábitos de Conducción y Maestro 360°
const buildDailyMetricsFromRoute = (rawRoute, deviceId, deviceName, currentSpeedLimit = 80) => {
  const cleanRoute = sanitizeRoute(rawRoute);
  if (cleanRoute.length === 0) return [];

  const limitNum = Number(currentSpeedLimit) || 80;
  const grouped = {};
  let prevPos = null;
  let isOver = false;
  let lastDateStr = null;

  cleanRoute.forEach((pos) => {
    const dateStr = getLocalDateStr(pos.fixTime);
    const speedKmh = (Number(pos.speed) || 0) * 1.852;
    const isMovingOrOn = Boolean(pos.attributes?.ignition) || speedKmh >= MIN_MOVING_SPEED_KMH;
    // Prioriza totalDistance (acumulado continuo de Traccar) sobre el odometer del hardware
    const odoMeters = Number(pos.attributes?.totalDistance) || Number(pos.attributes?.odometer) || 0;

    if (dateStr !== lastDateStr) {
      isOver = false; // Reinicia episodio de exceso de velocidad al cambiar de día
      lastDateStr = dateStr;
    }

    if (!grouped[dateStr]) {
      grouped[dateStr] = {
        deviceId,
        deviceName,
        dateStr,
        displayDate: dateStr,
        firstActive: null,
        lastActive: null,
        firstAny: pos.fixTime,
        lastAny: pos.fixTime,
        startTime: pos.fixTime,
        endTime: pos.fixTime,
        maxSpeedKmh: 0,
        distance: 0,          // en metros
        distanceKm: 0,        // en km
        engineHours: 0,       // en ms
        startOdometer: odoMeters,
        harshAccels: 0,
        harshBrakes: 0,
        overspeeds: 0
      };
    }

    const bucket = grouped[dateStr];
    bucket.lastAny = pos.fixTime;

    if (bucket.startOdometer === 0 && odoMeters > 0) {
      bucket.startOdometer = odoMeters;
    }

    if (isMovingOrOn) {
      if (!bucket.firstActive) bucket.firstActive = pos.fixTime;
      bucket.lastActive = pos.fixTime;
    }

    if (speedKmh > bucket.maxSpeedKmh) {
      bucket.maxSpeedKmh = speedKmh;
    }

    // Conteo por episodios de exceso de velocidad
    if (speedKmh > limitNum) {
      if (!isOver) {
        bucket.overspeeds++;
        isOver = true;
      }
    } else {
      isOver = false;
    }

    // Cálculo de distancia real (Haversine) y horas motor entre puntos consecutivos
    if (prevPos) {
      const dtMs = new Date(pos.fixTime).getTime() - new Date(prevPos.fixTime).getTime();
      const prevSpeedKmh = (Number(prevPos.speed) || 0) * 1.852;
      const prevOn = Boolean(prevPos.attributes?.ignition) || prevSpeedKmh >= MIN_MOVING_SPEED_KMH;

      if (dtMs > 0) {
        const distM = haversineMeters(
          prevPos.latitude,
          prevPos.longitude,
          pos.latitude,
          pos.longitude
        );

        // Acumula distancia si hubo desplazamiento real (evita deriva GPS estando parqueado)
        if (dtMs <= MAX_SIGNAL_GAP_DIST_MS) {
          const isRealMovement =
            ((speedKmh >= MIN_MOVING_SPEED_KMH || prevSpeedKmh >= MIN_MOVING_SPEED_KMH) && distM >= 2) ||
            distM >= 25;

          if (isRealMovement) {
            bucket.distance += distM;
          }
        }

        // Acumula horas motor si el vehículo estuvo encendido/en movimiento dentro del mismo día
        const sameDay = getLocalDateStr(prevPos.fixTime) === dateStr;
        if (sameDay && isMovingOrOn && prevOn && dtMs <= MAX_SIGNAL_GAP_ENGINE_MS) {
          bucket.engineHours += dtMs;
        }
      }
    }

    prevPos = pos;
  });

  // Integra aceleraciones y frenadas bruscas con el mismo motor cinemático
  const harshEvents = calculateHarshEvents(cleanRoute);
  harshEvents.forEach((ev) => {
    const localDateStr = getLocalDateStr(ev.serverTime);
    if (grouped[localDateStr]) {
      if (ev.type === 'harshAcceleration') grouped[localDateStr].harshAccels++;
      if (ev.type === 'harshBraking') grouped[localDateStr].harshBrakes++;
    }
  });

  // Cierre, filtrado de días sin actividad real y orden cronológico
  return Object.values(grouped)
    .map((day) => ({
      ...day,
      startTime: day.firstActive || day.firstAny,
      endTime: day.lastActive || day.lastAny,
      distanceKm: day.distance / 1000
    }))
    .filter((day) => day.distance >= 50 || day.engineHours >= 60000 || day.overspeeds > 0 || day.harshAccels > 0 || day.harshBrakes > 0)
    .sort((a, b) => compareDateStr(a.dateStr, b.dateStr));
};

// 🔥 CONSOLIDADOR MAESTRO 360° POR VEHÍCULO (BASADO EN /route + /trips + /stops)
const buildMasterVehicleStats = (deviceId, deviceName, rawRoute, rawTrips, rawStops, currentSpeedLimit) => {
  const dailyMetrics = buildDailyMetricsFromRoute(rawRoute, deviceId, deviceName, currentSpeedLimit);

  let distanceKm = 0;
  let engineHoursMs = 0;
  let maxSpeedKmh = 0;
  let overspeeds = 0;
  let harshAccels = 0;
  let harshBrakes = 0;

  dailyMetrics.forEach((d) => {
    distanceKm += d.distanceKm;
    engineHoursMs += d.engineHours;
    if (d.maxSpeedKmh > maxSpeedKmh) maxSpeedKmh = d.maxSpeedKmh;
    overspeeds += d.overspeeds;
    harshAccels += d.harshAccels;
    harshBrakes += d.harshBrakes;
  });

  let drivingHoursMs = 0;
  let maxConsecutiveMs = 0;
  if (Array.isArray(rawRoute) && rawRoute.length > 0) {
    const drivingDays = calculateDrivingHours(rawRoute, deviceName);
    drivingDays.forEach((d) => {
      drivingHoursMs += d.totalDrivingMs;
      if (d.maxConsecutiveMs > maxConsecutiveMs) maxConsecutiveMs = d.maxConsecutiveMs;
    });
  }

  const totalTrips = Array.isArray(rawTrips) ? rawTrips.length : 0;

  let stopsCount = 0;
  let idleHoursMs = 0;
  if (Array.isArray(rawStops)) {
    stopsCount = rawStops.length;
    rawStops.forEach((stop) => {
      if (stop.engineHours && stop.engineHours > 0) {
        idleHoursMs += stop.engineHours;
      }
    });
  }

  if (engineHoursMs < drivingHoursMs + idleHoursMs) {
    engineHoursMs = drivingHoursMs + idleHoursMs;
  }

  const totalInfractions = overspeeds + harshAccels + harshBrakes;

  return {
    deviceName,
    totalTrips,
    distanceKm,
    maxSpeedKmh,
    engineHoursMs,
    drivingHoursMs,
    maxConsecutiveMs,
    stopsCount,
    idleHoursMs,
    overspeeds,
    harshAccels,
    harshBrakes,
    totalInfractions
  };
};

export default function Reports({ devices, token, currentUser }) {
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const [reportConfig, setReportConfig] = useState({ deviceId: '', from: '', to: '' });
  const [quickRange, setQuickRange] = useState('custom');
  const [reportType, setReportType] = useState('daily');
  const [speedLimit, setSpeedLimit] = useState(80);

  const [summaryData, setSummaryData] = useState([]);
  const [routeData, setRouteData] = useState([]);
  const [eventsData, setEventsData] = useState([]);
  const [stopsData, setStopsData] = useState([]);

  const [isFetching, setIsFetching] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');

  const [mapModal, setMapModal] = useState({ isOpen: false, lat: 0, lng: 0 });

  const reverseGeocodeFallback = async (lat, lon) => {
    if (!lat || !lon) return 'Coordenadas inválidas';

    const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
    if (geoCache[cacheKey]) return geoCache[cacheKey];

    try {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const res = await fetch(
        `https://us1.locationiq.com/v1/reverse.php?key=${LOCATION_IQ_KEY}&lat=${lat}&lon=${lon}&format=json&accept-language=es`
      );

      if (res.ok) {
        const data = await res.json();
        const addr = data.address || {};
        const city = addr.city || addr.town || addr.village || addr.county || 'Zona Rural';
        const road = addr.road || addr.neighbourhood || addr.suburb || 'Vía';
        const finalAddress = `${road}, ${city}`;

        geoCache[cacheKey] = finalAddress;
        return finalAddress;
      }
    } catch (error) {
      console.warn('Fallo al obtener dirección:', error);
    }
    return `Lat: ${lat.toFixed(4)}, Lon: ${lon.toFixed(4)}`;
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
    } else if (rangeValue === 'thisWeek') {
      const currentDay = now.getDay() === 0 ? 7 : now.getDay();
      start = new Date(year, month, date - currentDay + 1, 0, 0, 0, 0);
      end = new Date(year, month, date, 23, 59, 59, 999);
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
    setReportConfig({ ...reportConfig, from: format(start), to: format(end) });
  };

  const handleReportTypeChange = (newType) => {
    setReportType(newType);
    // Limpia estados al cambiar de reporte para evitar conflictos de renderizado
    setSummaryData([]);
    setRouteData([]);
    setEventsData([]);
    setStopsData([]);
  };

  const formatDuration = (ms) => {
    if (!ms) return '0 h 0 m';
    const hours = Math.floor(ms / 3600000);
    const minutes = Math.floor((ms % 3600000) / 60000);
    return `${hours} h ${minutes} m`;
  };

  const handleFetchData = async (e) => {
    e.preventDefault();
    setIsFetching(true);
    setProgressMsg('');

    setSummaryData([]);
    setRouteData([]);
    setEventsData([]);
    setStopsData([]);

    const isAdmin = Boolean(currentUser?.administrator);
    const selectedDevice = devices.find((d) => String(d.id) === String(reportConfig.deviceId));
    const isFleetType =
      reportType === 'fleet_speed' ||
      reportType === 'fleet_behavior' ||
      reportType === 'fleet_driving_hours' ||
      reportType === 'fleet_monthly_trips' ||
      reportType === 'fleet_billing' ||
      reportType === 'fleet_master';

    const rawFromDate = new Date(reportConfig.from);
    const rawToDate = new Date(reportConfig.to);
    // Incluye los últimos 59 segundos cuando el cierre es a las 23:59
    if (reportConfig.to && reportConfig.to.endsWith('23:59')) {
      rawToDate.setSeconds(59, 999);
    }

    let fromISO = encodeURIComponent(rawFromDate.toISOString());
    let toISO = encodeURIComponent(rawToDate.toISOString());

    // 🔒 Filtro de historial oculto para reportes individuales
    if (!isFleetType) {
      const effective = getEffectiveQueryRange(rawFromDate, rawToDate, selectedDevice, isAdmin);
      if (effective.skipFetch) {
        setIsFetching(false);
        setProgressMsg('');
        return;
      }
      fromISO = encodeURIComponent(effective.fromDate.toISOString());
      toISO = encodeURIComponent(effective.toDate.toISOString());
    }

    const baseParams = `deviceId=${reportConfig.deviceId}&from=${fromISO}&to=${toISO}`;
    const headers = { Authorization: `Basic ${token}`, Accept: 'application/json' };
    const currentLimit = Number(speedLimit) || 80;

    try {
      // 🔥 RESUMEN DIARIO (100% DESDE /api/reports/route EN HORA LOCAL)
      if (reportType === 'daily') {
        setProgressMsg('Analizando telemetría punto a punto por día...');
        const resRoute = await fetch(`${BASE_URL}/api/reports/route?${baseParams}`, { headers });

        if (resRoute.ok) {
          const rawRoute = filterHiddenRecords(
            await resRoute.json(),
            selectedDevice,
            isAdmin,
            (pos) => pos.fixTime
          );
          const deviceName = selectedDevice?.name || 'Desconocido';
          const dailyData = buildDailyMetricsFromRoute(rawRoute, reportConfig.deviceId, deviceName, currentLimit);
          setSummaryData(dailyData);
        }
      }
      // 🔥 REPORTE: INFORME GENERAL MAESTRO 360° (TODA LA FLOTA + GRÁFICOS)
      else if (reportType === 'fleet_master') {
        const totalVehicles = devices.length;
        const chunkSize = 2;
        const masterStats = [];

        for (let i = 0; i < totalVehicles; i += chunkSize) {
          const chunk = devices.slice(i, i + chunkSize);
          setProgressMsg(
            `Auditoría General 360°: Procesando ${Math.min(i + chunkSize, totalVehicles)} de ${totalVehicles} vehículos...`
          );

          const promises = chunk.map(async (device) => {
            const devRange = getEffectiveQueryRange(rawFromDate, rawToDate, device, isAdmin);
            if (devRange.skipFetch) {
              return buildMasterVehicleStats(device.id, device.name, [], [], [], currentLimit);
            }

            const devFromISO = encodeURIComponent(devRange.fromDate.toISOString());
            const devToISO = encodeURIComponent(devRange.toDate.toISOString());
            const params = `deviceId=${device.id}&from=${devFromISO}&to=${devToISO}`;
            try {
              const [resRoute, resTrips, resStops] = await Promise.all([
                fetch(`${BASE_URL}/api/reports/route?${params}`, { headers }),
                fetch(`${BASE_URL}/api/reports/trips?${params}`, { headers }),
                fetch(`${BASE_URL}/api/reports/stops?${params}`, { headers })
              ]);

              const rawRoute = filterHiddenRecords(
                resRoute.ok ? await resRoute.json() : [],
                device,
                isAdmin,
                (pos) => pos.fixTime
              );
              const rawTrips = filterHiddenRecords(
                resTrips.ok ? await resTrips.json() : [],
                device,
                isAdmin,
                (trip) => trip.startTime,
                (trip) => trip.endTime
              );
              const rawStops = filterHiddenRecords(
                resStops.ok ? await resStops.json() : [],
                device,
                isAdmin,
                (stop) => stop.startTime,
                (stop) => stop.endTime
              );

              return buildMasterVehicleStats(device.id, device.name, rawRoute, rawTrips, rawStops, currentLimit);
            } catch (err) {
              console.warn('Fallo en informe maestro para:', device.name);
              return buildMasterVehicleStats(device.id, device.name, [], [], [], currentLimit);
            }
          });

          const chunkResults = await Promise.all(promises);
          masterStats.push(...chunkResults);
          await new Promise((resolve) => setTimeout(resolve, 400));
        }

        masterStats.sort((a, b) => b.distanceKm - a.distanceKm);
        setSummaryData(masterStats);
      }
      // 🔥 REPORTE: INFORME DE FACTURACIÓN (INDIVIDUAL DESDE /route)
      else if (reportType === 'billing') {
        setProgressMsg('Generando informe de facturación desde telemetría...');
        const resRoute = await fetch(`${BASE_URL}/api/reports/route?${baseParams}`, { headers });

        if (resRoute.ok) {
          const rawRoute = filterHiddenRecords(
            await resRoute.json(),
            selectedDevice,
            isAdmin,
            (pos) => pos.fixTime
          );
          const deviceName = selectedDevice?.name || 'Desconocido';
          const billingData = buildDailyMetricsFromRoute(rawRoute, reportConfig.deviceId, deviceName, currentLimit);
          setSummaryData(billingData);
        }
      }
      // 🔥 REPORTE: INFORME DE FACTURACIÓN (TODA LA FLOTA DESDE /route)
      else if (reportType === 'fleet_billing') {
        const totalVehicles = devices.length;
        const chunkSize = 2;
        const fleetBilling = [];

        for (let i = 0; i < totalVehicles; i += chunkSize) {
          const chunk = devices.slice(i, i + chunkSize);
          setProgressMsg(
            `Facturación: Analizando ${Math.min(i + chunkSize, totalVehicles)} de ${totalVehicles} vehículos...`
          );

          const promises = chunk.map(async (device) => {
            const devRange = getEffectiveQueryRange(rawFromDate, rawToDate, device, isAdmin);
            if (devRange.skipFetch) return [];

            const devFromISO = encodeURIComponent(devRange.fromDate.toISOString());
            const devToISO = encodeURIComponent(devRange.toDate.toISOString());
            const params = `deviceId=${device.id}&from=${devFromISO}&to=${devToISO}`;
            try {
              const resRoute = await fetch(`${BASE_URL}/api/reports/route?${params}`, { headers });
              if (resRoute.ok) {
                const rawRoute = filterHiddenRecords(
                  await resRoute.json(),
                  device,
                  isAdmin,
                  (pos) => pos.fixTime
                );
                return buildDailyMetricsFromRoute(rawRoute, device.id, device.name, currentLimit);
              }
            } catch (err) {
              console.warn('Fallo facturación en:', device.name);
            }
            return [];
          });

          const chunkResults = await Promise.all(promises);
          fleetBilling.push(...chunkResults.flat());
          await new Promise((resolve) => setTimeout(resolve, 400));
        }

        fleetBilling.sort((a, b) => {
          const devCmp = a.deviceName.localeCompare(b.deviceName);
          if (devCmp !== 0) return devCmp;
          return compareDateStr(a.dateStr, b.dateStr);
        });

        setSummaryData(fleetBilling);
      }
      // 🔥 REPORTE INDIVIDUAL: Desplazamientos Laborales (Por Mes)
      else if (reportType === 'monthly_trips') {
        setProgressMsg('Analizando viajes y agrupando por mes...');
        const resTrips = await fetch(`${BASE_URL}/api/reports/trips?${baseParams}`, { headers });

        if (resTrips.ok) {
          const rawTrips = filterHiddenRecords(
            await resTrips.json(),
            selectedDevice,
            isAdmin,
            (trip) => trip.startTime,
            (trip) => trip.endTime
          );
          const grouped = {};

          rawTrips.forEach((trip) => {
            const d = new Date(trip.startTime);
            const year = d.getFullYear();
            const month = String(d.getMonth() + 1).padStart(2, '0');

            const sortKey = `${year}-${month}`;
            const monthName = d.toLocaleString('es-CO', { month: 'long' }).toUpperCase();
            const displayStr = `${monthName} ${year}`;

            if (!grouped[sortKey]) {
              grouped[sortKey] = { sortKey, displayStr, totalTrips: 0, distanceKm: 0, durationMs: 0 };
            }

            grouped[sortKey].totalTrips += 1;
            grouped[sortKey].distanceKm += (trip.distance || 0) / 1000;
            grouped[sortKey].durationMs += trip.duration || 0;
          });

          const finalData = Object.values(grouped).sort((a, b) => a.sortKey.localeCompare(b.sortKey));
          setSummaryData(finalData);
        }
      }
      // 🔥 REPORTE FLOTA: Desplazamientos Laborales (Por Mes)
      else if (reportType === 'fleet_monthly_trips') {
        const totalVehicles = devices.length;
        const chunkSize = 2;
        const fleetStats = [];

        for (let i = 0; i < totalVehicles; i += chunkSize) {
          const chunk = devices.slice(i, i + chunkSize);
          setProgressMsg(
            `Analizando desplazamientos: ${Math.min(i + chunkSize, totalVehicles)} de ${totalVehicles}...`
          );

          const promises = chunk.map(async (device) => {
            const devRange = getEffectiveQueryRange(rawFromDate, rawToDate, device, isAdmin);
            if (devRange.skipFetch) return [];

            const devFromISO = encodeURIComponent(devRange.fromDate.toISOString());
            const devToISO = encodeURIComponent(devRange.toDate.toISOString());
            const params = `deviceId=${device.id}&from=${devFromISO}&to=${devToISO}`;
            try {
              const resTrips = await fetch(`${BASE_URL}/api/reports/trips?${params}`, { headers });
              if (resTrips.ok) {
                const rawTrips = filterHiddenRecords(
                  await resTrips.json(),
                  device,
                  isAdmin,
                  (trip) => trip.startTime,
                  (trip) => trip.endTime
                );
                const grouped = {};

                rawTrips.forEach((trip) => {
                  const d = new Date(trip.startTime);
                  const year = d.getFullYear();
                  const month = String(d.getMonth() + 1).padStart(2, '0');

                  const sortKey = `${device.name}-${year}-${month}`;
                  const monthName = d.toLocaleString('es-CO', { month: 'long' }).toUpperCase();
                  const displayStr = `${monthName} ${year}`;

                  if (!grouped[sortKey]) {
                    grouped[sortKey] = {
                      deviceName: device.name,
                      monthRaw: `${year}-${month}`,
                      displayStr,
                      totalTrips: 0,
                      distanceKm: 0,
                      durationMs: 0
                    };
                  }
                  grouped[sortKey].totalTrips += 1;
                  grouped[sortKey].distanceKm += (trip.distance || 0) / 1000;
                  grouped[sortKey].durationMs += trip.duration || 0;
                });
                return Object.values(grouped);
              }
            } catch (err) {
              console.warn('Fallo auditoría en:', device.name);
            }
            return [];
          });

          const chunkResults = await Promise.all(promises);
          fleetStats.push(...chunkResults.flat());
          await new Promise((resolve) => setTimeout(resolve, 400));
        }

        fleetStats.sort((a, b) => {
          const monthDiff = a.monthRaw.localeCompare(b.monthRaw);
          if (monthDiff !== 0) return monthDiff;
          return a.deviceName.localeCompare(b.deviceName);
        });

        setSummaryData(fleetStats);
      }
      // 🔥 DETALLADO PUNTO A PUNTO Y ECOPETROL (SANITIZADOS)
      else if (reportType === 'route' || reportType === 'ecopetrol') {
        const res = await fetch(`${BASE_URL}/api/reports/route?${baseParams}`, { headers });
        if (res.ok) {
          const rawRoute = filterHiddenRecords(
            await res.json(),
            selectedDevice,
            isAdmin,
            (pos) => pos.fixTime
          );
          setRouteData(sanitizeRoute(rawRoute));
        }
      }
      // 🔥 EXCESOS DE VELOCIDAD INDIVIDUAL (SANITIZADOS)
      else if (reportType === 'speed') {
        const res = await fetch(`${BASE_URL}/api/reports/route?${baseParams}`, { headers });
        if (res.ok) {
          const filteredRaw = filterHiddenRecords(
            await res.json(),
            selectedDevice,
            isAdmin,
            (pos) => pos.fixTime
          );
          const route = sanitizeRoute(filteredRaw);
          const overspeed = route.filter((pos) => (Number(pos.speed) || 0) * 1.852 > currentLimit);
          const events = overspeed.map((pos) => ({
            id: pos.id,
            serverTime: pos.fixTime,
            type: 'overspeed',
            speed: pos.speed,
            ignition: pos.attributes?.ignition,
            latitude: pos.latitude,
            longitude: pos.longitude
          }));

          setEventsData(events);

          const translateEvents = async () => {
            const limit = Math.min(events.length, 100);
            for (let i = 0; i < limit; i++) {
              const ev = events[i];
              const finalAddress = await reverseGeocodeFallback(ev.latitude, ev.longitude);
              setEventsData((prev) => {
                const updated = [...prev];
                const idx = updated.findIndex((item) => item.id === ev.id);
                if (idx !== -1) updated[idx] = { ...updated[idx], address: finalAddress };
                return updated;
              });
            }
          };
          translateEvents();
        }
      }
      // 🔥 EXCESOS DE VELOCIDAD FLOTA (SANITIZADOS)
      else if (reportType === 'fleet_speed') {
        let allEvents = [];
        const totalVehicles = devices.length;
        const chunkSize = 2;

        for (let i = 0; i < totalVehicles; i += chunkSize) {
          const chunk = devices.slice(i, i + chunkSize);
          setProgressMsg(
            `Analizando velocidad: ${Math.min(i + chunkSize, totalVehicles)} de ${totalVehicles} vehículos...`
          );

          const promises = chunk.map((device) => {
            const devRange = getEffectiveQueryRange(rawFromDate, rawToDate, device, isAdmin);
            if (devRange.skipFetch) return Promise.resolve([]);

            const devFromISO = encodeURIComponent(devRange.fromDate.toISOString());
            const devToISO = encodeURIComponent(devRange.toDate.toISOString());
            const params = `deviceId=${device.id}&from=${devFromISO}&to=${devToISO}`;

            return fetch(`${BASE_URL}/api/reports/route?${params}`, { headers })
              .then((res) => (res.ok ? res.json() : []))
              .then((rawRoute) => {
                const filteredRaw = filterHiddenRecords(
                  rawRoute,
                  device,
                  isAdmin,
                  (pos) => pos.fixTime
                );
                const route = sanitizeRoute(filteredRaw);
                const overspeed = route.filter((pos) => (Number(pos.speed) || 0) * 1.852 > currentLimit);
                return overspeed.map((pos) => ({
                  id: pos.id,
                  deviceName: device.name,
                  serverTime: pos.fixTime,
                  type: 'overspeed',
                  speed: pos.speed,
                  ignition: pos.attributes?.ignition,
                  latitude: pos.latitude,
                  longitude: pos.longitude
                }));
              })
              .catch(() => []);
          });

          const chunkResults = await Promise.all(promises);
          allEvents.push(...chunkResults.flat());
          await new Promise((resolve) => setTimeout(resolve, 400));
        }

        allEvents.sort((a, b) => new Date(b.serverTime) - new Date(a.serverTime));
        setEventsData(allEvents);

        const translateEvents = async () => {
          const limit = Math.min(allEvents.length, 100);
          for (let i = 0; i < limit; i++) {
            const ev = allEvents[i];
            const finalAddress = await reverseGeocodeFallback(ev.latitude, ev.longitude);
            setEventsData((prev) => {
              const updated = [...prev];
              const idx = updated.findIndex((item) => item.id === ev.id);
              if (idx !== -1) updated[idx] = { ...updated[idx], address: finalAddress };
              return updated;
            });
          }
        };
        translateEvents();
      }
      // 🔥 HÁBITOS DE CONDUCCIÓN INDIVIDUAL (100% DESDE /route)
      else if (reportType === 'behavior') {
        setProgressMsg('Analizando telemetría y consolidando infracciones...');
        const resRoute = await fetch(`${BASE_URL}/api/reports/route?${baseParams}`, { headers });

        if (resRoute.ok) {
          const rawRoute = filterHiddenRecords(
            await resRoute.json(),
            selectedDevice,
            isAdmin,
            (pos) => pos.fixTime
          );
          const deviceName = selectedDevice?.name || 'Desconocido';
          const dailyBehavior = buildDailyMetricsFromRoute(
            rawRoute,
            reportConfig.deviceId,
            deviceName,
            currentLimit
          );
          setSummaryData(dailyBehavior);
        }
      }
      // 🔥 RANKING DE CONDUCCIÓN FLOTA (100% DESDE /route)
      else if (reportType === 'fleet_behavior') {
        const totalVehicles = devices.length;
        const chunkSize = 2;
        const fleetStats = [];

        for (let i = 0; i < totalVehicles; i += chunkSize) {
          const chunk = devices.slice(i, i + chunkSize);
          setProgressMsg(
            `Auditando hábitos: Vehículos ${Math.min(i + chunkSize, totalVehicles)} de ${totalVehicles}...`
          );

          const promises = chunk.map(async (device) => {
            let distanceKm = 0;
            let overspeeds = 0;
            let harshAccels = 0;
            let harshBrakes = 0;

            const devRange = getEffectiveQueryRange(rawFromDate, rawToDate, device, isAdmin);
            if (devRange.skipFetch) {
              return { name: device.name, distanceKm, overspeeds, harshAccels, harshBrakes };
            }

            const devFromISO = encodeURIComponent(devRange.fromDate.toISOString());
            const devToISO = encodeURIComponent(devRange.toDate.toISOString());
            const params = `deviceId=${device.id}&from=${devFromISO}&to=${devToISO}`;

            try {
              const resRoute = await fetch(`${BASE_URL}/api/reports/route?${params}`, { headers });
              if (resRoute.ok) {
                const rawRoute = filterHiddenRecords(
                  await resRoute.json(),
                  device,
                  isAdmin,
                  (pos) => pos.fixTime
                );
                const dailyMetrics = buildDailyMetricsFromRoute(rawRoute, device.id, device.name, currentLimit);
                dailyMetrics.forEach((d) => {
                  distanceKm += d.distanceKm;
                  overspeeds += d.overspeeds;
                  harshAccels += d.harshAccels;
                  harshBrakes += d.harshBrakes;
                });
              }
            } catch (err) {
              console.warn('Fallo auditoría en:', device.name);
            }

            return { name: device.name, distanceKm, overspeeds, harshAccels, harshBrakes };
          });

          const chunkResults = await Promise.all(promises);
          fleetStats.push(...chunkResults);
          await new Promise((resolve) => setTimeout(resolve, 400));
        }

        fleetStats.sort(
          (a, b) =>
            b.overspeeds + b.harshBrakes + b.harshAccels - (a.overspeeds + a.harshBrakes + a.harshAccels)
        );
        setSummaryData(fleetStats);
      }
      // 🔥 ACELERACIONES Y FRENADAS BRUSCAS
      else if (reportType === 'harsh') {
        const res = await fetch(`${BASE_URL}/api/reports/route?${baseParams}`, { headers });
        if (res.ok) {
          const rawRoute = filterHiddenRecords(
            await res.json(),
            selectedDevice,
            isAdmin,
            (pos) => pos.fixTime
          );
          const calculatedEvents = calculateHarshEvents(rawRoute);
          setEventsData(calculatedEvents);

          const translateEvents = async () => {
            const limit = Math.min(calculatedEvents.length, 100);
            for (let i = 0; i < limit; i++) {
              const ev = calculatedEvents[i];
              const finalAddress = await reverseGeocodeFallback(ev.latitude, ev.longitude);
              setEventsData((prev) => {
                const updated = [...prev];
                const idx = updated.findIndex((item) => item.id === ev.id);
                if (idx !== -1) updated[idx] = { ...updated[idx], address: finalAddress };
                return updated;
              });
            }
          };
          translateEvents();
        }
      }
      // 🔥 PARADAS Y RALENTÍ
      else if (reportType === 'stops' || reportType === 'idle') {
        const res = await fetch(`${BASE_URL}/api/reports/stops?${baseParams}`, { headers });
        if (res.ok) {
          let stops = filterHiddenRecords(
            await res.json(),
            selectedDevice,
            isAdmin,
            (stop) => stop.startTime,
            (stop) => stop.endTime
          );
          if (reportType === 'idle') stops = stops.filter((stop) => stop.engineHours && stop.engineHours > 0);

          setStopsData(stops);

          const translateStops = async () => {
            const limit = Math.min(stops.length, 100);
            for (let i = 0; i < limit; i++) {
              const stop = stops[i];
              if (!stop.address || /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(stop.address)) {
                const finalAddress = await reverseGeocodeFallback(stop.latitude, stop.longitude);
                setStopsData((prev) => {
                  const updated = [...prev];
                  if (updated[i]) {
                    updated[i] = { ...updated[i], address: finalAddress };
                  }
                  return updated;
                });
              }
            }
          };
          translateStops();
        }
      }
      // 🔥 HORAS DE CONDUCCIÓN INDIVIDUAL
      else if (reportType === 'driving_hours') {
        setProgressMsg('Analizando telemetría y calculando tiempos de conducción...');
        const resRoute = await fetch(`${BASE_URL}/api/reports/route?${baseParams}`, { headers });

        if (resRoute.ok) {
          const rawRoute = filterHiddenRecords(
            await resRoute.json(),
            selectedDevice,
            isAdmin,
            (pos) => pos.fixTime
          );
          const deviceName = selectedDevice?.name || 'Vehículo';
          const analyzedData = calculateDrivingHours(rawRoute, deviceName);
          setSummaryData(analyzedData);
        }
      }
      // 🔥 HORAS DE CONDUCCIÓN FLOTA
      else if (reportType === 'fleet_driving_hours') {
        const totalVehicles = devices.length;
        const chunkSize = 2;
        const fleetStats = [];

        for (let i = 0; i < totalVehicles; i += chunkSize) {
          const chunk = devices.slice(i, i + chunkSize);
          setProgressMsg(
            `Calculando horas de conducción: ${Math.min(i + chunkSize, totalVehicles)} de ${totalVehicles}...`
          );

          const promises = chunk.map(async (device) => {
            const devRange = getEffectiveQueryRange(rawFromDate, rawToDate, device, isAdmin);
            if (devRange.skipFetch) return [];

            const devFromISO = encodeURIComponent(devRange.fromDate.toISOString());
            const devToISO = encodeURIComponent(devRange.toDate.toISOString());
            const params = `deviceId=${device.id}&from=${devFromISO}&to=${devToISO}`;
            try {
              const resRoute = await fetch(`${BASE_URL}/api/reports/route?${params}`, { headers });
              if (resRoute.ok) {
                const rawRoute = filterHiddenRecords(
                  await resRoute.json(),
                  device,
                  isAdmin,
                  (pos) => pos.fixTime
                );
                return calculateDrivingHours(rawRoute, device.name);
              }
            } catch (err) {
              console.warn('Fallo auditoría en:', device.name);
            }
            return [];
          });

          const chunkResults = await Promise.all(promises);
          fleetStats.push(...chunkResults.flat());
          await new Promise((resolve) => setTimeout(resolve, 400));
        }

        fleetStats.sort((a, b) => {
          const devCmp = a.deviceName.localeCompare(b.deviceName);
          if (devCmp !== 0) return devCmp;
          return compareDateStr(a.dateStr, b.dateStr);
        });

        setSummaryData(fleetStats);
      }
    } catch (err) {
      console.error(err);
      alert('Hubo un problema de conexión al extraer la información.');
    }
    setIsFetching(false);
    setProgressMsg('');
  };

  const handleDownloadExcel = () => {
    if (isFetching) return alert('Por favor espera a que termine de cargar el informe para exportarlo.');

    const selectedDevice = devices.find((d) => String(d.id) === String(reportConfig.deviceId));

    const isFleetReport =
      reportType === 'fleet_speed' ||
      reportType === 'fleet_behavior' ||
      reportType === 'fleet_driving_hours' ||
      reportType === 'fleet_monthly_trips' ||
      reportType === 'fleet_billing' ||
      reportType === 'fleet_master';

    const placaVehiculo = isFleetReport
      ? 'TODA LA FLOTA'
      : selectedDevice
      ? selectedDevice.name.toUpperCase()
      : 'TODOS LOS VEHÍCULOS';

    let filename = `Reporte_${reportType}_${new Date().getTime()}.xls`;
    let nombreReporteMayus = 'INFORME DETALLADO DE TELEMETRÍA';

    if (reportType === 'daily') nombreReporteMayus = 'RESUMEN DIARIO';
    else if (reportType === 'fleet_master')
      nombreReporteMayus = 'INFORME GENERAL MAESTRO 360° CON GRÁFICOS (TODA LA FLOTA)';
    else if (reportType === 'billing') nombreReporteMayus = 'INFORME DE FACTURACIÓN (INDIVIDUAL)';
    else if (reportType === 'fleet_billing') nombreReporteMayus = 'INFORME DE FACTURACIÓN (TODA LA FLOTA)';
    else if (reportType === 'route') nombreReporteMayus = 'INFORME DETALLADO PUNTO A PUNTO';
    else if (reportType === 'ecopetrol') nombreReporteMayus = 'INFORME COMPLETO DE ECOPETROL';
    else if (reportType === 'speed') nombreReporteMayus = 'INFORME DE EXCESOS DE VELOCIDAD (INDIVIDUAL)';
    else if (reportType === 'fleet_speed')
      nombreReporteMayus = 'INFORME DE EXCESOS DE VELOCIDAD (TODA LA FLOTA)';
    else if (reportType === 'harsh') nombreReporteMayus = 'INFORME DE ACELERACIONES Y FRENADAS BRUSCAS';
    else if (reportType === 'idle') nombreReporteMayus = 'INFORME DE TIEMPOS EN RALENTÍ';
    else if (reportType === 'stops') nombreReporteMayus = 'INFORME DE VEHÍCULOS DETENIDOS (PARADAS)';
    else if (reportType === 'behavior') nombreReporteMayus = 'HÁBITOS DE CONDUCCIÓN (INDIVIDUAL DIARIO)';
    else if (reportType === 'fleet_behavior') nombreReporteMayus = 'RANKING DE CONDUCCIÓN (TODA LA FLOTA)';
    else if (reportType === 'driving_hours')
      nombreReporteMayus = 'HORAS DE CONDUCCIÓN NETAS Y FATIGA (INDIVIDUAL)';
    else if (reportType === 'fleet_driving_hours')
      nombreReporteMayus = 'HORAS DE CONDUCCIÓN NETAS Y FATIGA (FLOTA)';
    else if (reportType === 'monthly_trips')
      nombreReporteMayus = 'TOTAL DESPLAZAMIENTOS LABORALES (INDIVIDUAL)';
    else if (reportType === 'fleet_monthly_trips')
      nombreReporteMayus = 'TOTAL DESPLAZAMIENTOS LABORALES (TODA LA FLOTA)';

    let htmlTemplate = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
      <head><meta charset="utf-8"/><style>
        th { background-color: #1F2937; color: #FFFFFF; font-weight: bold; text-align: left; font-family: Arial; font-size: 10pt; padding: 6px; }
        td { border: 0.5pt solid #D1D5DB; font-family: Arial; font-size: 9.5pt; padding: 4px; }
        .meta-title { font-size: 12pt; font-weight: bold; color: #111827; font-family: Arial; }
        .kpi-header { background-color: #1E3A8A; color: #FFFFFF; font-weight: bold; text-align: center; font-size: 10pt; }
        .kpi-val { background-color: #EFF6FF; color: #1E3A8A; font-weight: bold; text-align: center; font-size: 12pt; }
        .total-row { background-color: #F3F4F6; font-weight: bold; color: #111827; }
      </style></head>
      <body>
      <table>
        <tr><td colspan="15" class="meta-title"><b>TIPO DE INFORME: ${nombreReporteMayus}</b></td></tr>
        <tr><td colspan="15" class="meta-title"><b>VEHÍCULO / PLACA: ${placaVehiculo}</b></td></tr>
        <tr><td colspan="15" style="color: #6B7280;">Periodo: ${reportConfig.from || 'N/A'} a ${reportConfig.to || 'N/A'} | Fecha de exportación: ${new Date().toLocaleString()}</td></tr>
        <tr></tr>
    `;

    if (reportType === 'daily') {
      if (summaryData.length === 0) return alert('No hay datos para exportar.');
      htmlTemplate += `<tr><th><b>DISPOSITIVO</b></th><th><b>FECHA DE INICIO</b></th><th><b>VELOCIDAD MÁXIMA REGISTRADA (KM/H)</b></th><th><b>DISTANCIA (KM)</b></th><th><b>HORAS MOTOR</b></th><th><b>ODÓMETRO INICIAL (KM)</b></th></tr>`;
      summaryData.forEach((day) => {
        const deviceName =
          day.deviceName ||
          devices.find((d) => String(d.id) === String(day.deviceId || reportConfig.deviceId))?.name ||
          'Desconocido';
        const dateStr = day.displayDate || getLocalDateStr(day.startTime);
        const maxSpeed = (day.maxSpeedKmh || 0).toFixed(2).replace('.', ',');
        const distanceVal = day.distance ? (day.distance / 1000).toFixed(2).replace('.', ',') : '0,00';
        const engineStr = formatDuration(day.engineHours);
        const startOdo = day.startOdometer ? (day.startOdometer / 1000).toFixed(2).replace('.', ',') : '0,00';

        htmlTemplate += `<tr><td>${deviceName}</td><td>${dateStr}</td><td>${maxSpeed}</td><td>${distanceVal}</td><td>${engineStr}</td><td>${startOdo}</td></tr>`;
      });
    }
    // 🔥 EXPORTACIÓN EXCEL: INFORME GENERAL MAESTRO 360° CON 3 GRÁFICOS INTEGRADOS
    else if (reportType === 'fleet_master') {
      if (summaryData.length === 0) return alert('No hay datos para exportar.');

      const totalFleetKm = summaryData.reduce((acc, r) => acc + r.distanceKm, 0);
      const totalFleetTrips = summaryData.reduce((acc, r) => acc + r.totalTrips, 0);
      const totalFleetEngineMs = summaryData.reduce((acc, r) => acc + r.engineHoursMs, 0);
      const totalFleetDrivingMs = summaryData.reduce((acc, r) => acc + r.drivingHoursMs, 0);
      const totalFleetIdleMs = summaryData.reduce((acc, r) => acc + r.idleHoursMs, 0);
      const totalFleetStops = summaryData.reduce((acc, r) => acc + r.stopsCount, 0);
      const totalFleetOverspeeds = summaryData.reduce((acc, r) => acc + r.overspeeds, 0);
      const totalFleetAccels = summaryData.reduce((acc, r) => acc + r.harshAccels, 0);
      const totalFleetBrakes = summaryData.reduce((acc, r) => acc + r.harshBrakes, 0);
      const totalFleetInfractions = summaryData.reduce((acc, r) => acc + r.totalInfractions, 0);

      const maxKmVehicle = Math.max(...summaryData.map((r) => r.distanceKm), 1);
      const maxInfVehicle = Math.max(...summaryData.map((r) => r.totalInfractions), 1);

      const top10Km = [...summaryData].sort((a, b) => b.distanceKm - a.distanceKm).slice(0, 10);
      const chartKmConfig = {
        type: 'bar',
        data: {
          labels: top10Km.map((d) => d.deviceName),
          datasets: [
            {
              label: 'Kilómetros Recorridos (km)',
              data: top10Km.map((d) => Number(d.distanceKm.toFixed(1))),
              backgroundColor: '#2563EB'
            }
          ]
        },
        options: {
          title: { display: true, text: 'TOP 10 PRODUCTIVIDAD FLOTA (KILÓMETROS)' }
        }
      };

      const top10Inf = [...summaryData].sort((a, b) => b.totalInfractions - a.totalInfractions).slice(0, 10);
      const chartInfConfig = {
        type: 'bar',
        data: {
          labels: top10Inf.map((d) => d.deviceName),
          datasets: [
            { label: 'Excesos Vel.', data: top10Inf.map((d) => d.overspeeds), backgroundColor: '#EF4444' },
            { label: 'Aceleraciones', data: top10Inf.map((d) => d.harshAccels), backgroundColor: '#F59E0B' },
            { label: 'Frenadas', data: top10Inf.map((d) => d.harshBrakes), backgroundColor: '#F97316' }
          ]
        },
        options: {
          title: { display: true, text: 'TOP 10 AUDITORÍA DE INFRACCIONES VIALES' },
          scales: { xAxes: [{ stacked: true }], yAxes: [{ stacked: true }] }
        }
      };

      const drivingHoursNum = Number((totalFleetDrivingMs / 3600000).toFixed(2));
      const idleHoursNum = Number((totalFleetIdleMs / 3600000).toFixed(2));
      const totalActiveMotorH = drivingHoursNum + idleHoursNum;
      const productivePct =
        totalActiveMotorH > 0 ? Math.round((drivingHoursNum / totalActiveMotorH) * 100) : 100;
      const idlePct = totalActiveMotorH > 0 ? 100 - productivePct : 0;

      const chartEfficiencyConfig = {
        type: 'doughnut',
        data: {
          labels: [
            `Movimiento Productivo: ${drivingHoursNum}h (${productivePct}%)`,
            `Pérdida en Ralentí: ${idleHoursNum}h (${idlePct}%)`
          ],
          datasets: [
            {
              data: totalActiveMotorH > 0 ? [drivingHoursNum, idleHoursNum] : [1, 0],
              backgroundColor: ['#10B981', '#F59E0B']
            }
          ]
        },
        options: {
          title: { display: true, text: 'EFICIENCIA OPERATIVA: MOVIMIENTO VS. RALENTÍ' },
          plugins: {
            doughnutlabel: {
              labels: [
                { text: `${productivePct}%`, font: { size: 20 } },
                { text: 'Productivo', font: { size: 12 } }
              ]
            }
          }
        }
      };

      const chartKmUrl = `https://quickchart.io/chart?w=420&h=250&c=${encodeURIComponent(
        JSON.stringify(chartKmConfig)
      )}`;
      const chartInfUrl = `https://quickchart.io/chart?w=420&h=250&c=${encodeURIComponent(
        JSON.stringify(chartInfConfig)
      )}`;
      const chartEffUrl = `https://quickchart.io/chart?w=420&h=250&c=${encodeURIComponent(
        JSON.stringify(chartEfficiencyConfig)
      )}`;

      htmlTemplate += `
        <tr><td colspan="15" style="background-color: #111827; color: #FFFFFF; font-weight: bold; font-size: 11pt;">📊 1. RESUMEN EJECUTIVO DE LA FLOTA (KPIs GLOBALES)</td></tr>
        <tr>
          <td colspan="3" class="kpi-header">VEHÍCULOS AUDITADOS</td>
          <td colspan="3" class="kpi-header">DISTANCIA TOTAL FLOTA</td>
          <td colspan="3" class="kpi-header">TOTAL VIAJES</td>
          <td colspan="3" class="kpi-header">EFICIENCIA DE MOTOR (MOV. / RALENTÍ)</td>
          <td colspan="3" class="kpi-header">TOTAL INFRACCIONES VIALES</td>
        </tr>
        <tr>
          <td colspan="3" class="kpi-val">${summaryData.length} Unidades</td>
          <td colspan="3" class="kpi-val">${totalFleetKm.toFixed(2).replace('.', ',')} km</td>
          <td colspan="3" class="kpi-val">${totalFleetTrips} Viajes</td>
          <td colspan="3" class="kpi-val" style="color: #059669;">${productivePct}% Productivo (${idlePct}% Ralentí)</td>
          <td colspan="3" class="kpi-val" style="color: #DC2626;">${totalFleetInfractions} Alertas</td>
        </tr>
        <tr></tr>
        <tr><td colspan="15" style="background-color: #111827; color: #FFFFFF; font-weight: bold; font-size: 11pt;">📈 2. GRÁFICOS GERENCIALES: PRODUCTIVIDAD, INFRACCIONES Y EFICIENCIA DE COMBUSTIBLE</td></tr>
        <tr style="height: 265px;">
          <td colspan="5" style="text-align: center; vertical-align: middle;">
            <img src="${chartKmUrl}" width="410" height="245" alt="Gráfico Kilometraje" />
          </td>
          <td colspan="5" style="text-align: center; vertical-align: middle;">
            <img src="${chartInfUrl}" width="410" height="245" alt="Gráfico Infracciones" />
          </td>
          <td colspan="5" style="text-align: center; vertical-align: middle;">
            <img src="${chartEffUrl}" width="410" height="245" alt="Gráfico Dona Eficiencia" />
          </td>
        </tr>
        <tr></tr>
        <tr><td colspan="15" style="background-color: #111827; color: #FFFFFF; font-weight: bold; font-size: 11pt;">📋 3. TABLA MAESTRA CONSOLIDADA POR VEHÍCULO (360°)</td></tr>
        <tr>
          <th><b>VEHÍCULO / PLACA</b></th>
          <th><b>TOTAL VIAJES</b></th>
          <th><b>DISTANCIA (KM)</b></th>
          <th><b>GRÁFICO KM (VISUAL)</b></th>
          <th><b>VEL. MÁXIMA (KM/H)</b></th>
          <th><b>HORAS MOTOR TOTALES</b></th>
          <th><b>CONDUCCIÓN NETA (MOV.)</b></th>
          <th><b>TIEMPO RALENTÍ (DESPERDICIO)</b></th>
          <th><b>TOTAL PARADAS</b></th>
          <th><b>MÁX. CONDUCCIÓN SEGUIDA</b></th>
          <th><b>ESTADO FATIGA</b></th>
          <th><b>EXCESOS VEL. (>${speedLimit})</b></th>
          <th><b>ACELERACIONES BRUSCAS</b></th>
          <th><b>FRENADAS BRUSCAS</b></th>
          <th><b>TOTAL INFRACCIONES</b></th>
        </tr>
      `;

      summaryData.forEach((row) => {
        const kmBarsCount = Math.max(1, Math.round((row.distanceKm / maxKmVehicle) * 12));
        const kmVisualBar =
          '█'.repeat(kmBarsCount) + ` (${Math.round((row.distanceKm / (totalFleetKm || 1)) * 100)}%)`;
        const isFatigued = row.maxConsecutiveMs / 3600000 > 4;
        const fatigaText = isFatigued ? '⚠️ Riesgo Fatiga (>4h)' : '✅ Óptimo';

        htmlTemplate += `
          <tr>
            <td><b>${row.deviceName}</b></td>
            <td>${row.totalTrips}</td>
            <td><b>${row.distanceKm.toFixed(2).replace('.', ',')}</b></td>
            <td style="color: #2563EB; font-family: Consolas, monospace;">${row.distanceKm > 0 ? kmVisualBar : '-'}</td>
            <td>${row.maxSpeedKmh.toFixed(1).replace('.', ',')}</td>
            <td>${formatDuration(row.engineHoursMs)}</td>
            <td>${formatDuration(row.drivingHoursMs)}</td>
            <td style="color: ${row.idleHoursMs > 0 ? '#D97706' : '#10B981'};">${formatDuration(row.idleHoursMs)}</td>
            <td>${row.stopsCount}</td>
            <td>${formatDuration(row.maxConsecutiveMs)}</td>
            <td style="color: ${isFatigued ? '#DC2626' : '#059669'}; font-weight: bold;">${fatigaText}</td>
            <td style="color: ${row.overspeeds > 0 ? '#DC2626' : '#111827'};">${row.overspeeds}</td>
            <td>${row.harshAccels}</td>
            <td>${row.harshBrakes}</td>
            <td style="background-color: ${row.totalInfractions > 0 ? '#FEE2E2' : '#ECFDF5'}; color: ${row.totalInfractions > 0 ? '#DC2626' : '#059669'}; font-weight: bold;">
              ${row.totalInfractions} ${
          row.totalInfractions > 0
            ? '█'.repeat(Math.max(1, Math.round((row.totalInfractions / maxInfVehicle) * 6)))
            : ''
        }
            </td>
          </tr>
        `;
      });

      htmlTemplate += `
        <tr class="total-row">
          <td><b>TOTALES FLOTA (${summaryData.length})</b></td>
          <td><b>${totalFleetTrips}</b></td>
          <td><b>${totalFleetKm.toFixed(2).replace('.', ',')}</b></td>
          <td><b>100% FLOTA</b></td>
          <td><b>-</b></td>
          <td><b>${formatDuration(totalFleetEngineMs)}</b></td>
          <td><b>${formatDuration(totalFleetDrivingMs)}</b></td>
          <td><b>${formatDuration(totalFleetIdleMs)}</b></td>
          <td><b>${totalFleetStops}</b></td>
          <td><b>-</b></td>
          <td><b>-</b></td>
          <td><b>${totalFleetOverspeeds}</b></td>
          <td><b>${totalFleetAccels}</b></td>
          <td><b>${totalFleetBrakes}</b></td>
          <td><b>${totalFleetInfractions}</b></td>
        </tr>
      `;
    } else if (reportType === 'billing' || reportType === 'fleet_billing') {
      if (summaryData.length === 0) return alert('No hay datos para exportar.');
      htmlTemplate += `<tr><th><b>DISPOSITIVO</b></th><th><b>FECHA DE INICIO</b></th><th><b>HORA DE INICIO</b></th><th><b>HORA DE FIN</b></th><th><b>VELOCIDAD MÁXIMA (KM/H)</b></th><th><b>DISTANCIA RECORRIDA (KM)</b></th><th><b>HORAS MOTOR</b></th><th><b>ACELERACIONES BRUSCAS</b></th><th><b>FRENADAS BRUSCAS</b></th><th><b>EXCESOS DE VEL. (>${speedLimit} KM/H)</b></th></tr>`;
      summaryData.forEach((row) => {
        const startStr = row.startTime ? new Date(row.startTime).toLocaleTimeString() : 'N/A';
        const endStr = row.endTime ? new Date(row.endTime).toLocaleTimeString() : 'N/A';
        const maxSpeed = (row.maxSpeedKmh || 0).toFixed(2).replace('.', ',');
        const distKm = row.distance ? (row.distance / 1000).toFixed(2).replace('.', ',') : '0,00';
        const engineStr = formatDuration(row.engineHours);

        htmlTemplate += `<tr><td><b>${row.deviceName}</b></td><td>${row.dateStr}</td><td>${startStr}</td><td>${endStr}</td><td>${maxSpeed}</td><td>${distKm}</td><td>${engineStr}</td><td>${row.harshAccels}</td><td>${row.harshBrakes}</td><td>${row.overspeeds}</td></tr>`;
      });
    } else if (reportType === 'monthly_trips' || reportType === 'fleet_monthly_trips') {
      if (summaryData.length === 0) return alert('No hay datos para exportar.');
      htmlTemplate += `<tr>${
        reportType === 'fleet_monthly_trips' ? '<th><b>VEHÍCULO / PLACA</b></th>' : ''
      }<th><b>MES / AÑO</b></th><th><b>TOTAL DESPLAZAMIENTOS (VIAJES)</b></th><th><b>DISTANCIA TOTAL (KM)</b></th><th><b>TIEMPO DE CONDUCCIÓN ACUMULADO</b></th></tr>`;
      summaryData.forEach((row) => {
        htmlTemplate += `<tr>${
          reportType === 'fleet_monthly_trips' ? `<td><b>${row.deviceName}</b></td>` : ''
        }<td>${row.displayStr}</td><td>${row.totalTrips}</td><td>${row.distanceKm
          .toFixed(2)
          .replace('.', ',')}</td><td>${formatDuration(row.durationMs)}</td></tr>`;
      });
    } else if (reportType === 'behavior') {
      if (summaryData.length === 0) return alert('No hay datos para exportar.');
      htmlTemplate += `<tr><th><b>FECHA</b></th><th><b>DISTANCIA RECORRIDA (KM)</b></th><th><b>EXCESOS DE VELOCIDAD (>${speedLimit} KM/H)</b></th><th><b>ACELERACIONES BRUSCAS</b></th><th><b>FRENADAS BRUSCAS</b></th></tr>`;
      summaryData.forEach((day) => {
        htmlTemplate += `<tr><td>${day.dateStr}</td><td>${day.distanceKm
          .toFixed(2)
          .replace('.', ',')}</td><td>${day.overspeeds}</td><td>${day.harshAccels}</td><td>${
          day.harshBrakes
        }</td></tr>`;
      });
    } else if (reportType === 'fleet_behavior') {
      if (summaryData.length === 0) return alert('No hay datos para exportar.');
      htmlTemplate += `<tr><th><b>VEHÍCULO / PLACA</b></th><th><b>DISTANCIA TOTAL (KM)</b></th><th><b>EXCESOS DE VELOCIDAD (>${speedLimit} KM/H)</b></th><th><b>ACELERACIONES BRUSCAS</b></th><th><b>FRENADAS BRUSCAS</b></th><th><b>TOTAL INFRACCIONES</b></th></tr>`;
      summaryData.forEach((dev) => {
        const total = dev.overspeeds + dev.harshAccels + dev.harshBrakes;
        htmlTemplate += `<tr><td>${dev.name}</td><td>${dev.distanceKm
          .toFixed(2)
          .replace('.', ',')}</td><td>${dev.overspeeds}</td><td>${dev.harshAccels}</td><td>${
          dev.harshBrakes
        }</td><td><b>${total}</b></td></tr>`;
      });
    } else if (reportType === 'route') {
      if (routeData.length === 0) return alert('No hay datos para exportar.');
      htmlTemplate += `<tr><th><b>FECHA Y HORA EXACTA</b></th><th><b>ESTADO MOTOR</b></th><th><b>VELOCIDAD (KM/H)</b></th><th><b>BATERÍA GPS</b></th><th><b>DIRECCIÓN / COORDENADAS</b></th></tr>`;
      routeData.forEach((pos) => {
        const dt = new Date(pos.fixTime).toLocaleString();
        const speedNum = (Number(pos.speed) || 0) * 1.852;
        const isEngineOn = Boolean(pos.attributes?.ignition) || speedNum >= MIN_MOVING_SPEED_KMH;
        const ignition = isEngineOn ? 'Encendido' : 'Apagado';
        const speedText = speedNum.toFixed(1).replace('.', ',');
        const battery = pos.attributes?.batteryLevel ? `${pos.attributes.batteryLevel}%` : 'N/A';
        const address = pos.address
          ? pos.address
          : `${pos.latitude.toFixed(5)}, ${pos.longitude.toFixed(5)}`;
        htmlTemplate += `<tr><td>${dt}</td><td>${ignition}</td><td>${speedText}</td><td>${battery}</td><td>${address}</td></tr>`;
      });
    } else if (reportType === 'ecopetrol') {
      if (routeData.length === 0) return alert('No hay datos para exportar.');
      htmlTemplate += `<tr><th><b>PLACA</b></th><th><b>FECHA</b></th><th><b>HORA</b></th><th><b>ESTADO MOTOR</b></th><th><b>VELOCIDAD (KM/H)</b></th><th><b>ODÓMETRO (KM)</b></th><th><b>LATITUD</b></th><th><b>LONGITUD</b></th><th><b>UBICACIÓN</b></th></tr>`;
      routeData.forEach((pos) => {
        const dt = new Date(pos.fixTime);
        const placa = selectedDevice
          ? selectedDevice.name
          : devices.find((d) => String(d.id) === String(pos.deviceId))?.name || 'Desconocido';
        const speedNum = (Number(pos.speed) || 0) * 1.852;
        const isEngineOn = Boolean(pos.attributes?.ignition) || speedNum >= MIN_MOVING_SPEED_KMH;
        const ignition = isEngineOn ? 'Encendido' : 'Apagado';
        const speedText = speedNum.toFixed(1).replace('.', ',');
        const odometer = (
          (Number(pos.attributes?.totalDistance) || Number(pos.attributes?.odometer) || 0) / 1000
        )
          .toFixed(2)
          .replace('.', ',');
        const address = pos.address || `${pos.latitude.toFixed(5)}, ${pos.longitude.toFixed(5)}`;
        htmlTemplate += `<tr><td>${placa}</td><td>${dt.toLocaleDateString()}</td><td>${dt.toLocaleTimeString()}</td><td>${ignition}</td><td>${speedText}</td><td>${odometer}</td><td>${pos.latitude.toFixed(
          5
        )}</td><td>${pos.longitude.toFixed(5)}</td><td>${address}</td></tr>`;
      });
    } else if (reportType === 'speed' || reportType === 'harsh' || reportType === 'fleet_speed') {
      if (eventsData.length === 0) return alert('No hay datos para exportar.');
      htmlTemplate += `<tr>${
        reportType === 'fleet_speed' ? '<th><b>VEHÍCULO / PLACA</b></th>' : ''
      }<th><b>FECHA Y HORA</b></th><th><b>TIPO DE EVENTO</b></th><th><b>SEVERIDAD</b></th><th><b>DETALLE FÍSICO / TELEMETRÍA</b></th><th><b>UBICACIÓN TRADUCIDA</b></th></tr>`;

      eventsData.forEach((ev) => {
        const dt = new Date(ev.serverTime).toLocaleString();
        let typeText = ev.type.toUpperCase();
        let detail = '';

        if (ev.type === 'overspeed') {
          typeText = 'EXCESO DE VELOCIDAD';
          detail = `Registrado: ${(ev.speed * 1.852).toFixed(1).replace('.', ',')} km/h`;
        } else if (ev.type === 'harshAcceleration') {
          typeText = 'ACELERACIÓN BRUSCA';
          detail = `De ${ev.speed1.toFixed(0)} a ${ev.speed2.toFixed(0)} km/h en ${ev.deltaT.toFixed(1)}s`;
        } else if (ev.type === 'harshBraking') {
          typeText = 'FRENADA BRUSCA';
          detail = `De ${ev.speed1.toFixed(0)} a ${ev.speed2.toFixed(0)} km/h en ${ev.deltaT.toFixed(1)}s`;
        }

        const speedKmh = ev.speed ? ev.speed * 1.852 : ev.speed2 || 0;
        const isEngineOn = Boolean(ev.ignition) || speedKmh >= MIN_MOVING_SPEED_KMH;
        detail += ` | Motor: ${isEngineOn ? 'Encendido' : 'Apagado'}`;

        const address = ev.address
          ? ev.address
          : `${ev.latitude?.toFixed(5)}, ${ev.longitude?.toFixed(5)}`;

        htmlTemplate += `<tr>${
          reportType === 'fleet_speed' ? `<td><b>${ev.deviceName}</b></td>` : ''
        }<td>${dt}</td><td>${typeText}</td><td>${ev.severity || 'ALERTA'}</td><td>${detail}</td><td>${address}</td></tr>`;
      });
    } else if (reportType === 'stops' || reportType === 'idle') {
      if (stopsData.length === 0) return alert('No hay datos para exportar.');
      htmlTemplate += `<tr><th><b>HORA DE INICIO</b></th><th><b>HORA DE FIN</b></th><th><b>DURACIÓN TOTAL (PARQUEADO)</b></th><th><b>HORAS MOTOR (RALENTÍ)</b></th><th><b>UBICACIÓN TRADUCIDA</b></th></tr>`;
      stopsData.forEach((stop) => {
        const start = new Date(stop.startTime).toLocaleString();
        const end = new Date(stop.endTime).toLocaleString();
        const engine = stop.engineHours > 0 ? formatDuration(stop.engineHours) : 'Motor Apagado';
        const address = stop.address
          ? stop.address
          : `${stop.latitude.toFixed(4)}, ${stop.longitude.toFixed(4)}`;
        htmlTemplate += `<tr><td>${start}</td><td>${end}</td><td>${formatDuration(
          stop.duration
        )}</td><td>${engine}</td><td>${address}</td></tr>`;
      });
    } else if (reportType === 'driving_hours' || reportType === 'fleet_driving_hours') {
      if (summaryData.length === 0) return alert('No hay datos para exportar.');
      htmlTemplate += `<tr>${
        reportType === 'fleet_driving_hours' ? '<th><b>VEHÍCULO</b></th>' : ''
      }<th><b>FECHA</b></th><th><b>HORA INICIO (1er Mov)</b></th><th><b>HORA FIN (Último Mov)</b></th><th><b>CONDUCCIÓN SEGUIDA MÁXIMA</b></th><th><b>TOTAL CONDUCCIÓN DÍA</b></th><th><b>ALERTA SEG. VIAL</b></th></tr>`;
      summaryData.forEach((day) => {
        const maxConsecutiveHours = day.maxConsecutiveMs / 3600000;
        const isFatigued = maxConsecutiveHours > 4;
        const fatigaStatus = isFatigued ? '⚠️ Riesgo de Fatiga (>4h)' : '✅ Descanso Óptimo';
        htmlTemplate += `<tr>${
          reportType === 'fleet_driving_hours' ? `<td>${day.deviceName}</td>` : ''
        }<td>${day.dateStr}</td><td>${new Date(day.startTime).toLocaleTimeString()}</td><td>${new Date(
          day.endTime
        ).toLocaleTimeString()}</td><td>${formatDuration(day.maxConsecutiveMs)}</td><td>${formatDuration(
          day.totalDrivingMs
        )}</td><td>${fatigaStatus}</td></tr>`;
      });
    }

    htmlTemplate += `</table></body></html>`;
    const blob = new Blob([htmlTemplate], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (isMobile) {
    return (
      <main
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          padding: '30px',
          backgroundColor: '#0B1120',
          textAlign: 'center'
        }}
      >
        <div
          style={{
            backgroundColor: '#111827',
            padding: '30px',
            borderRadius: '15px',
            border: '1px solid #1F2937',
            maxWidth: '400px'
          }}
        >
          <div style={{ fontSize: '40px', marginBottom: '15px' }}>🖥️</div>
          <h2 style={{ color: '#EF4444', margin: '0 0 15px 0', fontSize: '18px' }}>
            Resolución no compatible
          </h2>
          <p style={{ color: '#9CA3AF', fontSize: '14px', lineHeight: '1.6', margin: 0 }}>
            El Módulo de Informes Analíticos procesa grandes volúmenes de telemetría y no está diseñado para
            pantallas de teléfonos móviles.
          </p>
        </div>
      </main>
    );
  }

  const isFleetReport =
    reportType === 'fleet_speed' ||
    reportType === 'fleet_behavior' ||
    reportType === 'fleet_driving_hours' ||
    reportType === 'fleet_monthly_trips' ||
    reportType === 'fleet_billing' ||
    reportType === 'fleet_master';

  return (
    <main style={{ flex: 1, padding: '20px 30px', overflowY: 'auto' }}>
      <h2 style={{ color: 'white', margin: '0 0 20px 0' }}>Módulo de Informes Analíticos</h2>

      <div style={styles.adminCard}>
        <form
          onSubmit={handleFetchData}
          style={{ display: 'flex', gap: '15px', flexWrap: 'wrap', alignItems: 'flex-end' }}
        >
          <div style={{ flex: 1, minWidth: '150px' }}>
            <label style={styles.label}>Vehículo:</label>
            <select
              required={!isFleetReport}
              disabled={isFleetReport}
              value={isFleetReport ? 'all' : reportConfig.deviceId}
              onChange={(e) => setReportConfig({ ...reportConfig, deviceId: e.target.value })}
              style={styles.input}
            >
              {isFleetReport ? (
                <option value="all">Toda la Flota</option>
              ) : (
                <option value="">-- Seleccionar --</option>
              )}
              {!isFleetReport &&
                devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
            </select>
          </div>

          <div style={{ flex: 1, minWidth: '240px' }}>
            <label style={styles.label}>Tipo de Informe:</label>
            <select
              value={reportType}
              onChange={(e) => handleReportTypeChange(e.target.value)}
              style={styles.input}
            >
              <optgroup label="Gerencial / Consolidado 360°">
                <option value="fleet_master">
                  ⭐ Informe General Maestro + Gráficos (Toda la Flota)
                </option>
                <option value="billing">Informe de Facturación (Individual)</option>
                <option value="fleet_billing">Informe de Facturación (Toda la Flota)</option>
              </optgroup>
              <optgroup label="Uso y Tiempos">
                <option value="daily">Resumen Diario</option>
                <option value="idle">Tiempo en Ralentí</option>
                <option value="stops">Vehículos Detenidos (Paradas)</option>
                <option value="monthly_trips">Total Desplazamientos Laborales (Individual)</option>
              </optgroup>
              <optgroup label="Seguridad y Auditoría">
                <option value="driving_hours">Horas de Conducción Netas (Individual)</option>
                <option value="fleet_driving_hours">Horas de Conducción Netas (Flota)</option>
                <option value="behavior">Hábitos de Conducción (Individual Diario)</option>
                <option value="fleet_behavior">Ranking de Conducción (Toda la Flota)</option>
                <option value="speed">Exceso de Velocidad (Individual Punto a Punto)</option>
                <option value="fleet_speed">Exceso de Velocidad (Toda la Flota Punto a Punto)</option>
                <option value="fleet_monthly_trips">Desplazamientos Laborales (Por Flota Mensual)</option>
                <option value="harsh">Aceleración y Frenada Brusca</option>
              </optgroup>
              <optgroup label="Especiales / Avanzados">
                <option value="route">Detallado Punto a Punto</option>
                <option value="ecopetrol">Informe Completo Ecopetrol</option>
              </optgroup>
            </select>
          </div>

          {(reportType === 'speed' ||
            reportType === 'fleet_speed' ||
            reportType === 'behavior' ||
            reportType === 'fleet_behavior' ||
            reportType === 'billing' ||
            reportType === 'fleet_billing' ||
            reportType === 'fleet_master') && (
            <div style={{ width: '100px' }}>
              <label style={styles.label}>Límite (km/h):</label>
              <input
                type="number"
                required
                value={speedLimit}
                onChange={(e) => setSpeedLimit(e.target.value)}
                style={{ ...styles.input, color: '#EF4444', fontWeight: 'bold' }}
              />
            </div>
          )}

          <div style={{ flex: 1, minWidth: '150px' }}>
            <label style={styles.label}>Rango Rápido:</label>
            <select
              value={quickRange}
              onChange={(e) => handleRangeChange(e.target.value)}
              style={styles.input}
            >
              <option value="today">Hoy</option>
              <option value="yesterday">Ayer</option>
              <option value="thisWeek">Esta Semana</option>
              <option value="thisMonth">Este Mes</option>
              <option value="lastMonth">Mes Pasado</option>
              <option value="custom">Personalizado</option>
            </select>
          </div>

          {quickRange === 'custom' && (
            <>
              <div style={{ flex: 1 }}>
                <label style={styles.label}>Desde:</label>
                <input
                  type="datetime-local"
                  required
                  step="1800"
                  style={{ ...styles.input, colorScheme: 'dark' }}
                  value={reportConfig.from}
                  onChange={(e) => setReportConfig({ ...reportConfig, from: e.target.value })}
                />
              </div>
              <div style={{ flex: 1 }}>
                <label style={styles.label}>Hasta:</label>
                <input
                  type="datetime-local"
                  required
                  step="1800"
                  style={{ ...styles.input, colorScheme: 'dark' }}
                  value={reportConfig.to}
                  onChange={(e) => setReportConfig({ ...reportConfig, to: e.target.value })}
                />
              </div>
            </>
          )}

          <button type="submit" disabled={isFetching} style={styles.btn}>
            {isFetching ? progressMsg || 'Analizando...' : 'Analizar Data'}
          </button>

          <button
            type="button"
            onClick={handleDownloadExcel}
            style={{ ...styles.btn, backgroundColor: '#10B981' }}
          >
            Descargar Excel
          </button>
        </form>
      </div>

      <div style={styles.tableContainer}>
        {/* 🔥 RENDERIZADO DEL INFORME GENERAL MAESTRO 360° + 3 GRÁFICOS EN PANTALLA */}
        {reportType === 'fleet_master' && (
          <>
            <h3 style={styles.tableTitle}>
              ⭐ Informe General Maestro 360° - Toda la Flota ({summaryData.length} vehículos auditados)
            </h3>

            {summaryData.length > 0 &&
              (() => {
                const maxKm = Math.max(...summaryData.map((r) => r.distanceKm), 1);
                const maxInf = Math.max(...summaryData.map((r) => r.totalInfractions), 1);
                const totalKm = summaryData.reduce((a, b) => a + b.distanceKm, 0);
                const totalInf = summaryData.reduce((a, b) => a + b.totalInfractions, 0);
                const totalTrips = summaryData.reduce((a, b) => a + b.totalTrips, 0);
                const totalEngine = summaryData.reduce((a, b) => a + b.engineHoursMs, 0);
                const totalDriving = summaryData.reduce((a, b) => a + b.drivingHoursMs, 0);
                const totalIdle = summaryData.reduce((a, b) => a + b.idleHoursMs, 0);

                const activeSumMs = totalDriving + totalIdle;
                const productivePct =
                  activeSumMs > 0 ? Math.round((totalDriving / activeSumMs) * 100) : 100;
                const idlePct = activeSumMs > 0 ? 100 - productivePct : 0;

                return (
                  <div style={{ marginBottom: '25px' }}>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                        gap: '12px',
                        marginBottom: '20px'
                      }}
                    >
                      <div
                        style={{
                          backgroundColor: '#0B1120',
                          padding: '14px',
                          borderRadius: '8px',
                          border: '1px solid #1F2937'
                        }}
                      >
                        <div style={{ fontSize: '11px', color: '#9CA3AF' }}>DISTANCIA TOTAL FLOTA</div>
                        <div
                          style={{
                            fontSize: '20px',
                            fontWeight: 'bold',
                            color: '#10B981',
                            marginTop: '4px'
                          }}
                        >
                          {totalKm.toFixed(1)} km
                        </div>
                      </div>
                      <div
                        style={{
                          backgroundColor: '#0B1120',
                          padding: '14px',
                          borderRadius: '8px',
                          border: '1px solid #1F2937'
                        }}
                      >
                        <div style={{ fontSize: '11px', color: '#9CA3AF' }}>
                          DESPLAZAMIENTOS TOTALES
                        </div>
                        <div
                          style={{
                            fontSize: '20px',
                            fontWeight: 'bold',
                            color: '#3B82F6',
                            marginTop: '4px'
                          }}
                        >
                          {totalTrips} viajes
                        </div>
                      </div>
                      <div
                        style={{
                          backgroundColor: '#0B1120',
                          padding: '14px',
                          borderRadius: '8px',
                          border: '1px solid #1F2937'
                        }}
                      >
                        <div style={{ fontSize: '11px', color: '#9CA3AF' }}>
                          HORAS MOTOR ACUMULADAS
                        </div>
                        <div
                          style={{
                            fontSize: '20px',
                            fontWeight: 'bold',
                            color: '#F59E0B',
                            marginTop: '4px'
                          }}
                        >
                          {formatDuration(totalEngine)}
                        </div>
                      </div>
                      <div
                        style={{
                          backgroundColor: '#0B1120',
                          padding: '14px',
                          borderRadius: '8px',
                          border: '1px solid #1F2937'
                        }}
                      >
                        <div style={{ fontSize: '11px', color: '#9CA3AF' }}>
                          INFRACCIONES DE LA FLOTA
                        </div>
                        <div
                          style={{
                            fontSize: '20px',
                            fontWeight: 'bold',
                            color: '#EF4444',
                            marginTop: '4px'
                          }}
                        >
                          {totalInf} alertas
                        </div>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
                        gap: '15px'
                      }}
                    >
                      <div
                        style={{
                          backgroundColor: '#0B1120',
                          padding: '15px',
                          borderRadius: '8px',
                          border: '1px solid #1F2937'
                        }}
                      >
                        <h4 style={{ margin: '0 0 12px 0', color: '#60A5FA', fontSize: '13px' }}>
                          📊 Top Productividad (Kilómetros)
                        </h4>
                        {summaryData.slice(0, 6).map((r, i) => (
                          <div key={i} style={{ marginBottom: '8px' }}>
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                fontSize: '11px',
                                color: '#D1D5DB',
                                marginBottom: '3px'
                              }}
                            >
                              <span>
                                <b>{r.deviceName}</b>
                              </span>
                              <span>{r.distanceKm.toFixed(1)} km</span>
                            </div>
                            <div
                              style={{
                                width: '100%',
                                backgroundColor: '#1F2937',
                                height: '8px',
                                borderRadius: '4px',
                                overflow: 'hidden'
                              }}
                            >
                              <div
                                style={{
                                  width: `${(r.distanceKm / maxKm) * 100}%`,
                                  backgroundColor: '#3B82F6',
                                  height: '100%'
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      <div
                        style={{
                          backgroundColor: '#0B1120',
                          padding: '15px',
                          borderRadius: '8px',
                          border: '1px solid #1F2937'
                        }}
                      >
                        <h4 style={{ margin: '0 0 12px 0', color: '#F87171', fontSize: '13px' }}>
                          🚨 Ranking de Infracciones Viales
                        </h4>
                        {[...summaryData]
                          .sort((a, b) => b.totalInfractions - a.totalInfractions)
                          .slice(0, 6)
                          .map((r, i) => (
                            <div key={i} style={{ marginBottom: '8px' }}>
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  fontSize: '11px',
                                  color: '#D1D5DB',
                                  marginBottom: '3px'
                                }}
                              >
                                <span>
                                  <b>{r.deviceName}</b>
                                </span>
                                <span>{r.totalInfractions} infracciones</span>
                              </div>
                              <div
                                style={{
                                  width: '100%',
                                  backgroundColor: '#1F2937',
                                  height: '8px',
                                  borderRadius: '4px',
                                  overflow: 'hidden'
                                }}
                              >
                                <div
                                  style={{
                                    width: `${(r.totalInfractions / maxInf) * 100}%`,
                                    backgroundColor: '#EF4444',
                                    height: '100%'
                                  }}
                                />
                              </div>
                            </div>
                          ))}
                      </div>

                      <div
                        style={{
                          backgroundColor: '#0B1120',
                          padding: '15px',
                          borderRadius: '8px',
                          border: '1px solid #1F2937',
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between'
                        }}
                      >
                        <h4 style={{ margin: '0 0 12px 0', color: '#10B981', fontSize: '13px' }}>
                          🍩 Eficiencia Operativa (Movimiento vs. Ralentí)
                        </h4>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '18px',
                            margin: 'auto 0'
                          }}
                        >
                          <div
                            style={{
                              width: '105px',
                              height: '105px',
                              borderRadius: '50%',
                              background: `conic-gradient(#10B981 0% ${productivePct}%, #F59E0B ${productivePct}% 100%)`,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0
                            }}
                          >
                            <div
                              style={{
                                width: '68px',
                                height: '68px',
                                borderRadius: '50%',
                                backgroundColor: '#0B1120',
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                justifyContent: 'center'
                              }}
                            >
                              <span
                                style={{ color: '#10B981', fontWeight: 'bold', fontSize: '15px' }}
                              >
                                {productivePct}%
                              </span>
                              <span style={{ color: '#9CA3AF', fontSize: '9px' }}>Productivo</span>
                            </div>
                          </div>

                          <div
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '10px',
                              fontSize: '12px'
                            }}
                          >
                            <div>
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  color: '#10B981',
                                  fontWeight: 'bold'
                                }}
                              >
                                <span
                                  style={{
                                    width: '10px',
                                    height: '10px',
                                    borderRadius: '2px',
                                    backgroundColor: '#10B981',
                                    display: 'inline-block'
                                  }}
                                />
                                En Movimiento ({productivePct}%)
                              </div>
                              <div
                                style={{ color: '#D1D5DB', fontSize: '11px', marginLeft: '16px' }}
                              >
                                {formatDuration(totalDriving)}
                              </div>
                            </div>

                            <div>
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  color: '#F59E0B',
                                  fontWeight: 'bold'
                                }}
                              >
                                <span
                                  style={{
                                    width: '10px',
                                    height: '10px',
                                    borderRadius: '2px',
                                    backgroundColor: '#F59E0B',
                                    display: 'inline-block'
                                  }}
                                />
                                En Ralentí ({idlePct}%)
                              </div>
                              <div
                                style={{ color: '#D1D5DB', fontSize: '11px', marginLeft: '16px' }}
                              >
                                {formatDuration(totalIdle)}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

            <div style={{ maxHeight: '500px', overflowY: 'auto', overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 1 }}>
                  <tr style={styles.tableHead}>
                    <th>Vehículo</th>
                    <th>Viajes</th>
                    <th>Distancia</th>
                    <th>Vel. Máx</th>
                    <th>Horas Motor</th>
                    <th>Cond. Neta</th>
                    <th>Ralentí</th>
                    <th>Paradas</th>
                    <th>Máx. Continuo</th>
                    <th>Fatiga</th>
                    <th>Excesos (&gt;{speedLimit})</th>
                    <th>Acel. Bruscas</th>
                    <th>Fren. Bruscas</th>
                    <th>Total Infrac.</th>
                  </tr>
                </thead>
                <tbody>
                  {summaryData.length === 0 ? (
                    <tr>
                      <td colSpan="14" style={styles.emptyText}>
                        Presiona "Analizar Data" para generar la auditoría maestra de toda la flota.
                      </td>
                    </tr>
                  ) : (
                    summaryData.map((row, index) => {
                      const isFatigued = row.maxConsecutiveMs / 3600000 > 4;
                      return (
                        <tr key={index} style={{ borderBottom: '1px solid #1F2937' }}>
                          <td style={{ ...styles.td, fontWeight: 'bold', color: '#3B82F6' }}>
                            {row.deviceName}
                          </td>
                          <td style={{ ...styles.td, fontWeight: 'bold', color: '#F3F4F6' }}>
                            {row.totalTrips}
                          </td>
                          <td style={{ ...styles.td, color: '#10B981', fontWeight: 'bold' }}>
                            {row.distanceKm.toFixed(2)} km
                          </td>
                          <td style={{ ...styles.td, color: '#EF4444', fontWeight: 'bold' }}>
                            {row.maxSpeedKmh.toFixed(1)} km/h
                          </td>
                          <td style={{ ...styles.td, color: '#F59E0B' }}>
                            {formatDuration(row.engineHoursMs)}
                          </td>
                          <td style={{ ...styles.td, color: '#60A5FA' }}>
                            {formatDuration(row.drivingHoursMs)}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              color: row.idleHoursMs > 0 ? '#F59E0B' : '#9CA3AF'
                            }}
                          >
                            {formatDuration(row.idleHoursMs)}
                          </td>
                          <td style={styles.td}>{row.stopsCount}</td>
                          <td style={styles.td}>{formatDuration(row.maxConsecutiveMs)}</td>
                          <td
                            style={{
                              ...styles.td,
                              color: isFatigued ? '#EF4444' : '#10B981',
                              fontWeight: 'bold',
                              fontSize: '11px'
                            }}
                          >
                            {isFatigued ? '⚠️ Fatiga' : '✅ Óptimo'}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              color: row.overspeeds > 0 ? '#EF4444' : '#10B981',
                              fontWeight: 'bold'
                            }}
                          >
                            {row.overspeeds}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              color: row.harshAccels > 0 ? '#F59E0B' : '#10B981',
                              fontWeight: 'bold'
                            }}
                          >
                            {row.harshAccels}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              color: row.harshBrakes > 0 ? '#F59E0B' : '#10B981',
                              fontWeight: 'bold'
                            }}
                          >
                            {row.harshBrakes}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              color: row.totalInfractions > 0 ? '#EF4444' : '#10B981',
                              fontWeight: 'bold'
                            }}
                          >
                            {row.totalInfractions}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* 🔥 RENDERIZADO DEL INFORME DE FACTURACIÓN (INDIVIDUAL Y FLOTA) */}
        {(reportType === 'billing' || reportType === 'fleet_billing') && (
          <>
            <h3 style={styles.tableTitle}>
              {reportType === 'billing'
                ? `Informe de Facturación (${summaryData.length} registros)`
                : `Informe de Facturación Consolidado - Flota (${summaryData.length} registros)`}
            </h3>
            <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
              <table style={styles.table}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 1 }}>
                  <tr style={styles.tableHead}>
                    <th>Dispositivo</th>
                    <th>Fecha de inicio</th>
                    <th>Hora de inicio</th>
                    <th>Hora de fin</th>
                    <th>Velocidad máxima</th>
                    <th>Distancia recorrida</th>
                    <th>Horas motor</th>
                    <th>Aceleraciones Bruscas</th>
                    <th>Frenadas Bruscas</th>
                    <th>Excesos de Vel. (&gt;{speedLimit} km/h)</th>
                  </tr>
                </thead>
                <tbody>
                  {summaryData.length === 0 ? (
                    <tr>
                      <td colSpan="10" style={styles.emptyText}>
                        No hay registros de facturación en este rango.
                      </td>
                    </tr>
                  ) : (
                    summaryData.map((row, index) => (
                      <tr key={index} style={{ borderBottom: '1px solid #1F2937' }}>
                        <td style={{ ...styles.td, fontWeight: 'bold', color: '#3B82F6' }}>
                          {row.deviceName}
                        </td>
                        <td style={{ ...styles.td, fontWeight: 'bold', color: '#F3F4F6' }}>
                          {row.dateStr}
                        </td>
                        <td style={{ ...styles.td, color: '#9CA3AF' }}>
                          {row.startTime ? new Date(row.startTime).toLocaleTimeString() : 'N/A'}
                        </td>
                        <td style={{ ...styles.td, color: '#9CA3AF' }}>
                          {row.endTime ? new Date(row.endTime).toLocaleTimeString() : 'N/A'}
                        </td>
                        <td style={{ ...styles.td, color: '#EF4444', fontWeight: 'bold' }}>
                          {(row.maxSpeedKmh || 0).toFixed(2)} km/h
                        </td>
                        <td style={{ ...styles.td, color: '#10B981', fontWeight: 'bold' }}>
                          {((row.distance || 0) / 1000).toFixed(2)} Km
                        </td>
                        <td style={{ ...styles.td, color: '#F59E0B', fontWeight: 'bold' }}>
                          {formatDuration(row.engineHours)}
                        </td>
                        <td
                          style={{
                            ...styles.td,
                            color: row.harshAccels > 0 ? '#F59E0B' : '#10B981',
                            fontWeight: 'bold'
                          }}
                        >
                          {row.harshAccels}
                        </td>
                        <td
                          style={{
                            ...styles.td,
                            color: row.harshBrakes > 0 ? '#F59E0B' : '#10B981',
                            fontWeight: 'bold'
                          }}
                        >
                          {row.harshBrakes}
                        </td>
                        <td
                          style={{
                            ...styles.td,
                            color: row.overspeeds > 0 ? '#EF4444' : '#10B981',
                            fontWeight: 'bold'
                          }}
                        >
                          {row.overspeeds}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {(reportType === 'monthly_trips' || reportType === 'fleet_monthly_trips') && (
          <>
            <h3 style={styles.tableTitle}>
              {reportType === 'monthly_trips'
                ? 'Total Desplazamientos Laborales Mensuales'
                : 'Total Desplazamientos por Flota (Mensual)'}
            </h3>
            <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
              <table style={styles.table}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 1 }}>
                  <tr style={styles.tableHead}>
                    {reportType === 'fleet_monthly_trips' && <th>Vehículo / Placa</th>}
                    <th>Mes / Año</th>
                    <th>Total Desplazamientos (Viajes)</th>
                    <th>Distancia Acumulada</th>
                    <th>Tiempo de Conducción Acumulado</th>
                  </tr>
                </thead>
                <tbody>
                  {summaryData.length === 0 ? (
                    <tr>
                      <td
                        colSpan={reportType === 'fleet_monthly_trips' ? 5 : 4}
                        style={styles.emptyText}
                      >
                        No hay viajes registrados en este rango.
                      </td>
                    </tr>
                  ) : (
                    summaryData.map((row, index) => (
                      <tr key={index} style={{ borderBottom: '1px solid #1F2937' }}>
                        {reportType === 'fleet_monthly_trips' && (
                          <td style={{ ...styles.td, fontWeight: 'bold', color: '#3B82F6' }}>
                            {row.deviceName}
                          </td>
                        )}
                        <td style={{ ...styles.td, fontWeight: 'bold', color: '#F3F4F6' }}>
                          {row.displayStr}
                        </td>
                        <td
                          style={{
                            ...styles.td,
                            color: '#EF4444',
                            fontWeight: 'bold',
                            fontSize: '15px'
                          }}
                        >
                          {row.totalTrips}
                        </td>
                        <td style={{ ...styles.td, color: '#3B82F6', fontWeight: 'bold' }}>
                          {row.distanceKm.toFixed(2)} km
                        </td>
                        <td style={{ ...styles.td, color: '#10B981', fontWeight: 'bold' }}>
                          {formatDuration(row.durationMs)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {(reportType === 'driving_hours' || reportType === 'fleet_driving_hours') && (
          <>
            <h3 style={styles.tableTitle}>
              {reportType === 'driving_hours'
                ? `Horas de Conducción y Fatiga (${summaryData.length} días)`
                : `Horas de Conducción por Flota (${summaryData.length} registros)`}
            </h3>
            <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
              <table style={styles.table}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 1 }}>
                  <tr style={styles.tableHead}>
                    {reportType === 'fleet_driving_hours' && <th>Vehículo</th>}
                    <th>Fecha</th>
                    <th>Hora Inicio (1er Mov)</th>
                    <th>Hora Fin (Último Mov)</th>
                    <th>Conducción Seguidas (Máxima)</th>
                    <th>Total Horas al Día</th>
                    <th>Seguridad Vial</th>
                  </tr>
                </thead>
                <tbody>
                  {summaryData.length === 0 ? (
                    <tr>
                      <td
                        colSpan={reportType === 'fleet_driving_hours' ? 7 : 6}
                        style={styles.emptyText}
                      >
                        No hay datos de movimiento en este rango.
                      </td>
                    </tr>
                  ) : (
                    summaryData.map((day, index) => {
                      const maxConsecutiveHours = day.maxConsecutiveMs / 3600000;
                      const isFatigued = maxConsecutiveHours > 4;

                      return (
                        <tr key={index} style={{ borderBottom: '1px solid #1F2937' }}>
                          {reportType === 'fleet_driving_hours' && (
                            <td style={{ ...styles.td, fontWeight: 'bold', color: '#3B82F6' }}>
                              {day.deviceName}
                            </td>
                          )}
                          <td style={{ ...styles.td, fontWeight: 'bold', color: '#F3F4F6' }}>
                            {day.dateStr}
                          </td>
                          <td style={{ ...styles.td, color: '#9CA3AF' }}>
                            {new Date(day.startTime).toLocaleTimeString()}
                          </td>
                          <td style={{ ...styles.td, color: '#9CA3AF' }}>
                            {new Date(day.endTime).toLocaleTimeString()}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              color: isFatigued ? '#EF4444' : '#10B981',
                              fontWeight: 'bold'
                            }}
                          >
                            {formatDuration(day.maxConsecutiveMs)}
                          </td>
                          <td style={{ ...styles.td, color: '#3B82F6', fontWeight: 'bold' }}>
                            {formatDuration(day.totalDrivingMs)}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              color: isFatigued ? '#EF4444' : '#9CA3AF',
                              fontSize: '12px'
                            }}
                          >
                            {isFatigued
                              ? '⚠️ Riesgo de Fatiga (>4h continuas)'
                              : '✅ Descanso Óptimo'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {reportType === 'behavior' && (
          <>
            <h3 style={styles.tableTitle}>
              Hábitos de Conducción (Desglose Diario) ({summaryData.length} días)
            </h3>
            <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
              <table style={styles.table}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 1 }}>
                  <tr style={styles.tableHead}>
                    <th>Fecha</th>
                    <th>Distancia Recorrida</th>
                    <th>Excesos de Vel. (&gt;{speedLimit} km/h)</th>
                    <th>Aceleraciones Bruscas</th>
                    <th>Frenadas Bruscas</th>
                  </tr>
                </thead>
                <tbody>
                  {summaryData.length === 0 ? (
                    <tr>
                      <td colSpan="5" style={styles.emptyText}>
                        No hay datos en este rango.
                      </td>
                    </tr>
                  ) : (
                    summaryData.map((day, index) => (
                      <tr key={index} style={{ borderBottom: '1px solid #1F2937' }}>
                        <td style={{ ...styles.td, fontWeight: 'bold', color: '#F3F4F6' }}>
                          {day.dateStr}
                        </td>
                        <td style={{ ...styles.td, color: '#3B82F6', fontWeight: 'bold' }}>
                          {(day.distanceKm || 0).toFixed(2)} km
                        </td>
                        <td
                          style={{
                            ...styles.td,
                            color: day.overspeeds > 0 ? '#EF4444' : '#10B981',
                            fontWeight: 'bold'
                          }}
                        >
                          {day.overspeeds}
                        </td>
                        <td
                          style={{
                            ...styles.td,
                            color: day.harshAccels > 0 ? '#F59E0B' : '#10B981',
                            fontWeight: 'bold'
                          }}
                        >
                          {day.harshAccels}
                        </td>
                        <td
                          style={{
                            ...styles.td,
                            color: day.harshBrakes > 0 ? '#F59E0B' : '#10B981',
                            fontWeight: 'bold'
                          }}
                        >
                          {day.harshBrakes}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {reportType === 'fleet_behavior' && (
          <>
            <h3 style={styles.tableTitle}>
              Ranking de Conducción (Toda la Flota Consolidada)
            </h3>
            <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
              <table style={styles.table}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 1 }}>
                  <tr style={styles.tableHead}>
                    <th>Vehículo / Placa</th>
                    <th>Distancia Total</th>
                    <th>Excesos de Vel. (&gt;{speedLimit} km/h)</th>
                    <th>Aceleraciones Bruscas</th>
                    <th>Frenadas Bruscas</th>
                    <th>Total Infracciones</th>
                  </tr>
                </thead>
                <tbody>
                  {summaryData.length === 0 ? (
                    <tr>
                      <td colSpan="6" style={styles.emptyText}>
                        No hay datos en este rango.
                      </td>
                    </tr>
                  ) : (
                    summaryData.map((dev, index) => {
                      const total = dev.overspeeds + dev.harshAccels + dev.harshBrakes;
                      return (
                        <tr key={index} style={{ borderBottom: '1px solid #1F2937' }}>
                          <td style={{ ...styles.td, fontWeight: 'bold', color: '#3B82F6' }}>
                            {dev.name}
                          </td>
                          <td style={styles.td}>{(dev.distanceKm || 0).toFixed(2)} km</td>
                          <td
                            style={{
                              ...styles.td,
                              color: dev.overspeeds > 0 ? '#EF4444' : '#10B981'
                            }}
                          >
                            {dev.overspeeds}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              color: dev.harshAccels > 0 ? '#F59E0B' : '#10B981'
                            }}
                          >
                            {dev.harshAccels}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              color: dev.harshBrakes > 0 ? '#F59E0B' : '#10B981'
                            }}
                          >
                            {dev.harshBrakes}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              color: total > 0 ? '#EF4444' : '#10B981',
                              fontWeight: 'bold'
                            }}
                          >
                            {total}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {reportType === 'daily' && (
          <>
            <h3 style={styles.tableTitle}>
              Informe Diario Consolidado ({summaryData.length} registros)
            </h3>
            <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
              <table style={styles.table}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 1 }}>
                  <tr style={styles.tableHead}>
                    <th>Dispositivo</th>
                    <th>Fecha de inicio</th>
                    <th>Velocidad máxima</th>
                    <th>Distancia</th>
                    <th>Horas motor</th>
                    <th>Odómetro inicial</th>
                  </tr>
                </thead>
                <tbody>
                  {summaryData.length === 0 ? (
                    <tr>
                      <td colSpan="6" style={styles.emptyText}>
                        No hay datos en este rango.
                      </td>
                    </tr>
                  ) : (
                    summaryData.map((day, index) => {
                      const deviceName =
                        day.deviceName ||
                        devices.find((d) => String(d.id) === String(day.deviceId || reportConfig.deviceId))
                          ?.name ||
                        'Desconocido';
                      const dateStr = day.displayDate || getLocalDateStr(day.startTime);
                      const distanceVal = day.distance ? (day.distance / 1000).toFixed(2) : '0.00';
                      const engineStr = formatDuration(day.engineHours);
                      const startOdo = day.startOdometer
                        ? (day.startOdometer / 1000).toFixed(2)
                        : '0.00';

                      return (
                        <tr key={index} style={{ borderBottom: '1px solid #1F2937' }}>
                          <td style={{ ...styles.td, fontWeight: 'bold', color: '#3B82F6' }}>
                            {deviceName}
                          </td>
                          <td style={{ ...styles.td, color: '#F3F4F6' }}>{dateStr}</td>
                          <td style={{ ...styles.td, color: '#EF4444', fontWeight: 'bold' }}>
                            {(day.maxSpeedKmh || 0).toFixed(2)} km/h
                          </td>
                          <td style={{ ...styles.td, color: '#10B981', fontWeight: 'bold' }}>
                            {distanceVal} Km
                          </td>
                          <td style={{ ...styles.td, color: '#F59E0B' }}>{engineStr}</td>
                          <td style={{ ...styles.td, color: '#D1D5DB' }}>{startOdo} Km</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {reportType === 'route' && (
          <>
            <h3 style={styles.tableTitle}>
              Detallado Punto a Punto ({routeData.length} puntos extraídos)
            </h3>
            <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
              <table style={styles.table}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 1 }}>
                  <tr style={styles.tableHead}>
                    <th>Fecha y Hora Exacta</th>
                    <th>Estado Motor</th>
                    <th>Velocidad</th>
                    <th>Batería Gps</th>
                    <th>Dirección Registrada / Lat, Lon</th>
                  </tr>
                </thead>
                <tbody>
                  {routeData.length === 0 ? (
                    <tr>
                      <td colSpan="5" style={styles.emptyText}>
                        No hay datos en este rango.
                      </td>
                    </tr>
                  ) : (
                    routeData.slice(0, 3000).map((pos) => {
                      const speedNum = (Number(pos.speed) || 0) * 1.852;
                      const isEngineOn =
                        Boolean(pos.attributes?.ignition) || speedNum >= MIN_MOVING_SPEED_KMH;

                      return (
                        <tr key={pos.id} style={{ borderBottom: '1px solid #1F2937' }}>
                          <td style={styles.td}>{new Date(pos.fixTime).toLocaleString()}</td>
                          <td
                            style={{
                              ...styles.td,
                              color: isEngineOn ? '#10B981' : '#6B7280',
                              fontWeight: 'bold'
                            }}
                          >
                            {isEngineOn ? 'Encendido' : 'Apagado'}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              color: speedNum > 80 ? '#EF4444' : '#F3F4F6',
                              fontWeight: speedNum > 80 ? 'bold' : 'normal'
                            }}
                          >
                            {speedNum.toFixed(1)} km/h
                          </td>
                          <td style={styles.td}>
                            {pos.attributes?.batteryLevel
                              ? `${pos.attributes.batteryLevel}%`
                              : 'N/A'}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              fontSize: '11px',
                              maxWidth: '300px',
                              whiteSpace: 'normal'
                            }}
                          >
                            {pos.address ||
                              `${pos.latitude.toFixed(5)}, ${pos.longitude.toFixed(5)}`}
                          </td>
                        </tr>
                      );
                    })
                  )}
                  {routeData.length > 3000 && (
                    <tr>
                      <td colSpan="5" style={{ ...styles.emptyText, color: '#F59E0B' }}>
                        Se muestran los primeros 3000 registros para evitar sobrecarga del navegador.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {reportType === 'ecopetrol' && (
          <>
            <h3 style={styles.tableTitle}>
              Informe Completo de Ecopetrol ({routeData.length} registros extraídos)
            </h3>
            <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
              <table style={styles.table}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 1 }}>
                  <tr style={styles.tableHead}>
                    <th>Placa</th>
                    <th>Fecha</th>
                    <th>Hora</th>
                    <th>Estado Motor</th>
                    <th>Velocidad (km/h)</th>
                    <th>Odómetro (km)</th>
                    <th>Latitud</th>
                    <th>Longitud</th>
                    <th>Ubicación</th>
                  </tr>
                </thead>
                <tbody>
                  {routeData.length === 0 ? (
                    <tr>
                      <td colSpan="9" style={styles.emptyText}>
                        No hay datos en este rango.
                      </td>
                    </tr>
                  ) : (
                    routeData.slice(0, 3000).map((pos) => {
                      const speedNum = (Number(pos.speed) || 0) * 1.852;
                      const speedText = speedNum.toFixed(1);
                      const dt = new Date(pos.fixTime);
                      const selectedDevice = devices.find(
                        (d) => String(d.id) === String(reportConfig.deviceId)
                      );
                      const placa = selectedDevice
                        ? selectedDevice.name
                        : devices.find((d) => String(d.id) === String(pos.deviceId))?.name ||
                          'Desconocido';
                      const odometer = (
                        (Number(pos.attributes?.totalDistance) ||
                          Number(pos.attributes?.odometer) ||
                          0) / 1000
                      ).toFixed(2);
                      const address =
                        pos.address || `${pos.latitude.toFixed(5)}, ${pos.longitude.toFixed(5)}`;
                      const isEngineOn =
                        Boolean(pos.attributes?.ignition) || speedNum >= MIN_MOVING_SPEED_KMH;

                      return (
                        <tr key={pos.id} style={{ borderBottom: '1px solid #1F2937' }}>
                          <td style={{ ...styles.td, color: '#3B82F6', fontWeight: 'bold' }}>
                            {placa}
                          </td>
                          <td style={styles.td}>{dt.toLocaleDateString()}</td>
                          <td style={styles.td}>{dt.toLocaleTimeString()}</td>
                          <td
                            style={{
                              ...styles.td,
                              color: isEngineOn ? '#10B981' : '#6B7280',
                              fontWeight: 'bold'
                            }}
                          >
                            {isEngineOn ? 'Encendido' : 'Apagado'}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              color: speedNum > 80 ? '#EF4444' : '#F3F4F6',
                              fontWeight: speedNum > 80 ? 'bold' : 'normal'
                            }}
                          >
                            {speedText}
                          </td>
                          <td style={{ ...styles.td, color: '#10B981', fontWeight: 'bold' }}>
                            {odometer}
                          </td>
                          <td style={styles.td}>{pos.latitude.toFixed(5)}</td>
                          <td style={styles.td}>{pos.longitude.toFixed(5)}</td>
                          <td
                            style={{
                              ...styles.td,
                              fontSize: '12px',
                              maxWidth: '250px',
                              whiteSpace: 'normal'
                            }}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setMapModal({ isOpen: true, lat: pos.latitude, lng: pos.longitude })
                              }
                              style={{
                                background: 'none',
                                border: 'none',
                                color: '#60A5FA',
                                cursor: 'pointer',
                                textDecoration: 'underline',
                                padding: 0,
                                textAlign: 'left',
                                fontSize: '11px'
                              }}
                            >
                              📍 {address}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                  {routeData.length > 3000 && (
                    <tr>
                      <td colSpan="9" style={{ ...styles.emptyText, color: '#F59E0B' }}>
                        Se muestran los primeros 3000 registros para evitar sobrecarga del navegador.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {(reportType === 'speed' || reportType === 'harsh' || reportType === 'fleet_speed') && (
          <>
            <h3 style={styles.tableTitle}>
              Registro de Infracciones Detalladas ({eventsData.length} eventos)
            </h3>
            <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
              <table style={styles.table}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 1 }}>
                  <tr style={styles.tableHead}>
                    {reportType === 'fleet_speed' && <th>Vehículo / Placa</th>}
                    <th>Fecha y Hora</th>
                    <th>Tipo de Evento</th>
                    <th>Severidad</th>
                    <th>Detalle Físico / Telemetría</th>
                    <th>Ubicación</th>
                  </tr>
                </thead>
                <tbody>
                  {eventsData.length === 0 ? (
                    <tr>
                      <td colSpan={reportType === 'fleet_speed' ? 6 : 5} style={styles.emptyText}>
                        Excelente conducción. No se encontraron infracciones.
                      </td>
                    </tr>
                  ) : (
                    eventsData.map((ev, index) => {
                      let typeText = ev.type;
                      let severityColor = '#F3F4F6';
                      let detail = '';

                      if (ev.severity === 'Moderado') severityColor = '#FBBF24';
                      if (ev.severity === 'Brusco') severityColor = '#F97316';
                      if (ev.severity === 'Muy Brusco') severityColor = '#EF4444';

                      if (ev.type === 'overspeed') {
                        typeText = 'Exceso de Velocidad';
                        severityColor = '#EF4444';
                        detail = `Registrado: ${(ev.speed * 1.852)
                          .toFixed(1)
                          .replace('.', ',')} km/h`;
                      } else if (ev.type === 'harshAcceleration') {
                        typeText = 'Aceleración Brusca';
                        detail = `De ${ev.speed1.toFixed(0)} a ${ev.speed2.toFixed(
                          0
                        )} km/h en ${ev.deltaT.toFixed(1)}s`;
                      } else if (ev.type === 'harshBraking') {
                        typeText = 'Frenada Brusca';
                        detail = `De ${ev.speed1.toFixed(0)} a ${ev.speed2.toFixed(
                          0
                        )} km/h en ${ev.deltaT.toFixed(1)}s`;
                      }

                      const speedKmh = ev.speed ? ev.speed * 1.852 : ev.speed2 || 0;
                      const isEngineOn =
                        Boolean(ev.ignition) || speedKmh >= MIN_MOVING_SPEED_KMH;
                      detail += ` | Motor: ${isEngineOn ? 'Encendido' : 'Apagado'}`;

                      const addressText = ev.address
                        ? ev.address
                        : `Lat: ${ev.latitude?.toFixed(4)}`;

                      return (
                        <tr key={ev.id || index} style={{ borderBottom: '1px solid #1F2937' }}>
                          {reportType === 'fleet_speed' && (
                            <td style={{ ...styles.td, color: '#3B82F6', fontWeight: 'bold' }}>
                              {ev.deviceName}
                            </td>
                          )}
                          <td style={styles.td}>{new Date(ev.serverTime).toLocaleString()}</td>
                          <td style={{ ...styles.td, color: severityColor, fontWeight: 'bold' }}>
                            {typeText}
                          </td>
                          <td style={{ ...styles.td, color: severityColor, fontWeight: 'bold' }}>
                            {ev.severity ? (
                              <span
                                style={{
                                  fontSize: '11px',
                                  backgroundColor: '#1F2937',
                                  color: severityColor,
                                  padding: '2px 6px',
                                  borderRadius: '4px'
                                }}
                              >
                                {ev.severity}
                              </span>
                            ) : (
                              'ALERTA'
                            )}
                          </td>
                          <td style={{ ...styles.td, fontSize: '12px', color: '#D1D5DB' }}>
                            {detail}
                          </td>
                          <td
                            style={{
                              ...styles.td,
                              fontSize: '11px',
                              maxWidth: '200px',
                              whiteSpace: 'normal'
                            }}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setMapModal({ isOpen: true, lat: ev.latitude, lng: ev.longitude })
                              }
                              style={{
                                background: 'none',
                                border: 'none',
                                color: '#60A5FA',
                                cursor: 'pointer',
                                textDecoration: 'underline',
                                padding: 0,
                                textAlign: 'left',
                                fontSize: '11px'
                              }}
                              title="Haz clic para ver el mapa"
                            >
                              📍 {addressText}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {(reportType === 'stops' || reportType === 'idle') && (
          <>
            <h3 style={styles.tableTitle}>
              {reportType === 'idle'
                ? 'Tiempos en Ralentí (Motor encendido sin movimiento)'
                : 'Registro de Paradas'}{' '}
              ({stopsData.length} eventos)
            </h3>
            <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
              <table style={styles.table}>
                <thead style={{ position: 'sticky', top: 0, backgroundColor: '#111827', zIndex: 1 }}>
                  <tr style={styles.tableHead}>
                    <th>Hora de Inicio</th>
                    <th>Hora de Fin</th>
                    <th>Duración Total (Parqueado)</th>
                    <th>Horas Motor (Ralentí)</th>
                    <th>Ubicación Traducida</th>
                  </tr>
                </thead>
                <tbody>
                  {stopsData.length === 0 ? (
                    <tr>
                      <td colSpan="5" style={styles.emptyText}>
                        No se registraron eventos bajo este criterio.
                      </td>
                    </tr>
                  ) : (
                    stopsData.map((stop, index) => (
                      <tr key={index} style={{ borderBottom: '1px solid #1F2937' }}>
                        <td style={styles.td}>{new Date(stop.startTime).toLocaleString()}</td>
                        <td style={styles.td}>{new Date(stop.endTime).toLocaleString()}</td>
                        <td style={{ ...styles.td, color: '#3B82F6', fontWeight: 'bold' }}>
                          {formatDuration(stop.duration)}
                        </td>
                        <td
                          style={{
                            ...styles.td,
                            color: stop.engineHours > 0 ? '#EF4444' : '#10B981',
                            fontWeight: 'bold'
                          }}
                        >
                          {stop.engineHours ? formatDuration(stop.engineHours) : 'Motor Apagado'}
                        </td>
                        <td
                          style={{
                            ...styles.td,
                            fontSize: '11.5px',
                            color: '#E5E7EB',
                            fontWeight: '500'
                          }}
                        >
                          {stop.address
                            ? stop.address.includes('Lat:')
                              ? stop.address
                              : `📍 ${stop.address}`
                            : `Lat: ${stop.latitude.toFixed(4)}`}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {mapModal.isOpen && (
        <div style={styles.modalOverlay}>
          <div style={styles.modalContent}>
            <div style={styles.modalHeader}>
              <h3 style={{ margin: 0, color: 'white' }}>Ubicación Satelital Exacta</h3>
              <button
                onClick={() => setMapModal({ isOpen: false, lat: 0, lng: 0 })}
                style={styles.closeBtn}
              >
                X
              </button>
            </div>
            <iframe
              title="Google Maps"
              width="100%"
              height="350"
              style={{ border: 0, borderRadius: '8px' }}
              loading="lazy"
              allowFullScreen
              src={`https://maps.google.com/maps?q=${mapModal.lat},${mapModal.lng}&t=&z=16&ie=UTF8&iwloc=&output=embed`}
            ></iframe>
          </div>
        </div>
      )}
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
    backgroundColor: '#2563EB',
    color: 'white',
    border: 'none',
    padding: '10px 20px',
    borderRadius: '6px',
    cursor: 'pointer',
    fontWeight: 'bold',
    whiteSpace: 'nowrap'
  },
  tableContainer: {
    backgroundColor: '#111827',
    padding: '20px',
    borderRadius: '12px',
    border: '1px solid #1F2937',
    marginTop: '20px'
  },
  tableTitle: {
    margin: '0 0 15px 0',
    color: 'white',
    fontSize: '15px',
    borderBottom: '1px solid #1F2937',
    paddingBottom: '10px'
  },
  table: { width: '100%', borderCollapse: 'collapse', textAlign: 'left', color: '#9CA3AF' },
  tableHead: { color: 'white', fontSize: '13px' },
  td: { padding: '12px 10px', fontSize: '13px' },
  emptyText: { padding: '30px', textAlign: 'center', color: '#6B7280' },
  modalOverlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.7)',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 9999
  },
  modalContent: {
    backgroundColor: '#1F2937',
    padding: '20px',
    borderRadius: '12px',
    width: '90%',
    maxWidth: '600px',
    border: '1px solid #374151',
    boxShadow: '0 10px 25px rgba(0,0,0,0.5)'
  },
  modalHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '15px'
  },
  closeBtn: {
    backgroundColor: '#EF4444',
    color: 'white',
    border: 'none',
    borderRadius: '4px',
    padding: '5px 12px',
    cursor: 'pointer',
    fontWeight: 'bold'
  }
};