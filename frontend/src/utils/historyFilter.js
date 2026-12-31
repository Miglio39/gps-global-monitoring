// src/utils/historyFilter.js

export const toLocalYMD = (dateInput) => {
  if (!dateInput) return '';
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
    return dateInput;
  }
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const parseHiddenRanges = (device) => {
  const raw = device?.attributes?.hiddenRangesJson;
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const getActiveHiddenRanges = (device, isAdmin = false) => {
  return parseHiddenRanges(device).filter((rule) => {
    if (!rule || !rule.from) return false;
    return !isAdmin || Boolean(rule.hideForAdmin);
  });
};

export const isDateYMDHidden = (ymd, device, isAdmin = false) => {
  if (!ymd) return false;
  const rules = getActiveHiddenRanges(device, isAdmin);
  return rules.some((rule) => {
    const afterStart = ymd >= rule.from;
    const beforeEnd = !rule.to || ymd <= rule.to;
    return afterStart && beforeEnd;
  });
};

export const isTimestampHidden = (timestamp, device, isAdmin = false) => {
  return isDateYMDHidden(toLocalYMD(timestamp), device, isAdmin);
};

export const isIntervalHidden = (startIso, endIso, device, isAdmin = false) => {
  const startDate = new Date(startIso);
  if (Number.isNaN(startDate.getTime())) return false;

  // Restamos 1 ms al final si supera el inicio para evitar que una medianoche exacta (00:00) bloquee el día anterior
  let endDate = endIso ? new Date(endIso) : startDate;
  if (!Number.isNaN(endDate.getTime()) && endDate.getTime() > startDate.getTime()) {
    endDate = new Date(endDate.getTime() - 1);
  }

  const startYmd = toLocalYMD(startDate);
  const endYmd = toLocalYMD(endDate);
  const rules = getActiveHiddenRanges(device, isAdmin);

  return rules.some((rule) => {
    const ruleEnd = rule.to || '9999-12-31';
    return startYmd <= ruleEnd && endYmd >= rule.from;
  });
};

/**
 * Recorta el rango de fechas antes de llamar a Traccar.
 * Si todo el rango consultado está oculto, retorna { skipFetch: true }.
 */
export const getEffectiveQueryRange = (fromDateInput, toDateInput, device, isAdmin = false) => {
  let effFrom = fromDateInput instanceof Date ? new Date(fromDateInput) : new Date(fromDateInput);
  let effTo = toDateInput instanceof Date ? new Date(toDateInput) : new Date(toDateInput);

  if (Number.isNaN(effFrom.getTime()) || Number.isNaN(effTo.getTime())) {
    return { skipFetch: true, fromDate: null, toDate: null };
  }

  const rules = getActiveHiddenRanges(device, isAdmin).sort((a, b) =>
    a.from.localeCompare(b.from)
  );

  if (rules.length === 0) {
    return { skipFetch: false, fromDate: effFrom, toDate: effTo };
  }

  let changed = true;
  while (changed) {
    changed = false;
    const qFromYmd = toLocalYMD(effFrom);
    const qToYmd = toLocalYMD(effTo);

    for (const rule of rules) {
      const ruleEnd = rule.to || '9999-12-31';

      // La regla cubre todo el rango consultado
      if (rule.from <= qFromYmd && ruleEnd >= qToYmd) {
        return { skipFetch: true, fromDate: null, toDate: null };
      }

      // La regla cubre el tramo final (ej: desde el 20 dic hasta hoy)
      if (rule.from > qFromYmd && rule.from <= qToYmd && ruleEnd >= qToYmd) {
        const [y, m, d] = rule.from.split('-').map(Number);
        effTo = new Date(y, m - 1, d - 1, 23, 59, 59, 999);
        changed = true;
        break;
      }

      // La regla cubre el tramo inicial
      if (rule.from <= qFromYmd && ruleEnd >= qFromYmd && ruleEnd < qToYmd) {
        const [y, m, d] = ruleEnd.split('-').map(Number);
        effFrom = new Date(y, m - 1, d + 1, 0, 0, 0, 0);
        changed = true;
        break;
      }
    }

    if (effFrom > effTo) {
      return { skipFetch: true, fromDate: null, toDate: null };
    }
  }

  return { skipFetch: false, fromDate: effFrom, toDate: effTo };
};

export const filterHiddenRecords = (
  records,
  device,
  isAdmin = false,
  getStart,
  getEnd = null
) => {
  if (!Array.isArray(records) || records.length === 0) return [];
  const rules = getActiveHiddenRanges(device, isAdmin);
  if (rules.length === 0) return records;

  return records.filter((item) => {
    const startVal = getStart(item);
    if (getEnd) {
      return !isIntervalHidden(startVal, getEnd(item), device, isAdmin);
    }
    return !isTimestampHidden(startVal, device, isAdmin);
  });
};