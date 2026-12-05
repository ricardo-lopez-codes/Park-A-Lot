// ESP32 Hardware Integration Service
// Supports Cloud HTTPS Mode (Render FastAPI), Direct Local IP Mode, and USB Serial (UART) Mode

import api from './api';

const STORAGE_KEY = 'smartpark_esp32_url';
const MODE_KEY = 'smartpark_esp32_mode';
export const DEFAULT_ESP32_URL = 'http://192.168.4.1';
const SERIAL_HEARTBEAT_TIMEOUT_MS = 15000;

/**
 * Gets the current connection mode ('cloud', 'local', or 'serial'). Defaults to 'cloud'.
 */
export function getESP32ConnectionMode() {
  try {
    const mode = localStorage.getItem(MODE_KEY);
    return ['cloud', 'local', 'serial'].includes(mode) ? mode : 'cloud';
  } catch (err) {
    return 'cloud';
  }
}

/**
 * Saves the connection mode to localStorage ('cloud', 'local', or 'serial').
 */
export function saveESP32ConnectionMode(mode) {
  const validMode = ['cloud', 'local', 'serial'].includes(mode) ? mode : 'cloud';
  try {
    localStorage.setItem(MODE_KEY, validMode);
  } catch (err) {
    console.warn('Failed to save ESP32 connection mode to localStorage:', err);
  }
  return validMode;
}

/**
 * Normalizes input URL strings so http:// or https:// is present, trailing slashes removed.
 */
export function normalizeESP32Url(input) {
  if (!input || typeof input !== 'string') {
    return DEFAULT_ESP32_URL;
  }
  let trimmed = input.trim();
  if (!trimmed) {
    return DEFAULT_ESP32_URL;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `http://${trimmed}`;
  }
  return trimmed.replace(/\/+$/, '');
}

/**
 * Retrieves the currently saved ESP32 Gateway URL from localStorage.
 */
export function getStoredESP32Url() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return normalizeESP32Url(saved || DEFAULT_ESP32_URL);
  } catch (err) {
    return DEFAULT_ESP32_URL;
  }
}

/**
 * Saves a new ESP32 Gateway URL to localStorage.
 */
export function saveStoredESP32Url(url) {
  const normalized = normalizeESP32Url(url);
  try {
    localStorage.setItem(STORAGE_KEY, normalized);
  } catch (err) {
    console.warn('Failed to save ESP32 URL to localStorage:', err);
  }
  return normalized;
}

/**
 * Queries FastAPI backend for Cloud IoT Telemetry & 90-second offline calculation
 */
export async function fetchCloudESP32Data(deviceId = 'PARK-ESP32-001') {
  try {
    const res = await api.get(`/iot/status?device_id=${encodeURIComponent(deviceId)}`);
    const data = res.data;

    const isOnline = Boolean(data.online);
    const rawStatus = (data.status || 'UNKNOWN').toUpperCase();

    let slotStatus = 'SENSOR OFFLINE';
    if (!isOnline) {
      slotStatus = 'SENSOR OFFLINE';
    } else if (rawStatus === 'OCCUPIED') {
      slotStatus = 'OCCUPIED';
    } else if (rawStatus === 'EMPTY' || rawStatus === 'AVAILABLE') {
      slotStatus = 'AVAILABLE';
    } else {
      slotStatus = rawStatus;
    }

    const rssi = data.rssi !== null && data.rssi !== undefined ? `${data.rssi} dBm` : '--';
    const snr = data.snr !== null && data.snr !== undefined ? `${data.snr} dB` : '--';
    const packetCount = data.packet_count !== null && data.packet_count !== undefined ? data.packet_count : '--';
    const lastUpdateMs = data.last_seen_seconds_ago !== undefined ? `${data.last_seen_seconds_ago}s ago` : '--';

    return {
      mode: 'cloud',
      connected: isOnline,
      online: isOnline,
      gatewayUrl: 'Cloud API (Render)',
      slot: data.slot || 'A1',
      status: isOnline ? rawStatus : 'OFFLINE',
      slotStatus: isOnline ? slotStatus : 'SENSOR OFFLINE',
      rssi,
      snr,
      packetCount,
      lastUpdateMs,
      raw: data,
      timestamp: Date.now()
    };
  } catch (err) {
    return {
      mode: 'cloud',
      connected: false,
      online: false,
      gatewayUrl: 'Cloud API (Render)',
      slot: 'A1',
      status: 'OFFLINE',
      slotStatus: 'SENSOR OFFLINE',
      rssi: '--',
      snr: '--',
      packetCount: '--',
      lastUpdateMs: '--',
      raw: null,
      error: 'Cloud API Connection Failure'
    };
  }
}

/**
 * Tests connection to GET {baseUrl}/health (Local mode), Cloud API, or USB Serial (UART)
 */
export async function fetchESP32Health(baseUrl = getStoredESP32Url(), timeoutMs = 2500) {
  const mode = getESP32ConnectionMode();
  if (mode === 'serial' || serialState.connected) {
    return getSerialESP32Health();
  }
  if (mode === 'cloud') {
    try {
      const res = await api.get('/iot/status?device_id=PARK-ESP32-001');
      return {
        connected: res.data.online,
        statusText: res.data.online ? 'ONLINE (Cloud API)' : 'SENSOR OFFLINE (>15s)',
        raw: res.data
      };
    } catch (err) {
      return {
        connected: false,
        statusText: 'Cloud API Offline',
        raw: null
      };
    }
  }

  const normalized = normalizeESP32Url(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${normalized}/health`, {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!response.ok) {
      return {
        connected: false,
        statusText: `HTTP ${response.status}`,
        raw: null
      };
    }

    const data = await response.json();
    return {
      connected: true,
      statusText: 'ONLINE',
      raw: data
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      connected: false,
      statusText: err.name === 'AbortError' ? 'Connection Timeout' : 'Network Error / Offline',
      raw: null
    };
  }
}

/**
 * Fetches real-time slot telemetry.
 * Automatically delegates to USB Serial Mode, Cloud Mode, or Local IP Mode.
 */
export async function fetchESP32Data(baseUrl = getStoredESP32Url(), timeoutMs = 2500) {
  const mode = getESP32ConnectionMode();
  if (mode === 'serial' || serialState.connected) {
    return getSerialESP32Data();
  }
  if (mode === 'cloud') {
    return await fetchCloudESP32Data();
  }

  const normalized = normalizeESP32Url(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${normalized}/data`, {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      signal: controller.signal
    });
    clearTimeout(timer);

    if (!response.ok) {
      return {
        mode: 'local',
        connected: false,
        slot: 'A1',
        status: 'OFFLINE',
        slotStatus: 'SENSOR OFFLINE',
        rssi: '--',
        snr: '--',
        packetCount: '--',
        lastUpdateMs: '--',
        raw: null,
        error: `HTTP ${response.status}`
      };
    }

    const raw = await response.json();
    const rawStatus = (raw && raw.status) ? String(raw.status).toUpperCase().trim() : 'UNKNOWN';

    let slotStatus = 'SENSOR OFFLINE';
    if (rawStatus === 'OCCUPIED') {
      slotStatus = 'OCCUPIED';
    } else if (rawStatus === 'EMPTY' || rawStatus === 'AVAILABLE') {
      slotStatus = 'AVAILABLE';
    } else if (rawStatus === 'WAITING') {
      slotStatus = 'WAITING';
    }

    const rssi = (raw && (raw.rssi !== undefined && raw.rssi !== null)) ? `${raw.rssi} dBm` : '--';
    const snr = (raw && (raw.snr !== undefined && raw.snr !== null)) ? `${raw.snr} dB` : '--';

    let packetCount = '--';
    if (raw) {
      if (raw.packet_count !== undefined && raw.packet_count !== null) packetCount = raw.packet_count;
      else if (raw.packets_received !== undefined && raw.packets_received !== null) packetCount = raw.packets_received;
    }

    let lastUpdateMs = '--';
    if (raw && raw.last_update_ms !== undefined && raw.last_update_ms !== null) {
      lastUpdateMs = `${raw.last_update_ms} ms`;
    }

    return {
      mode: 'local',
      connected: true,
      online: true,
      gatewayUrl: normalized,
      slot: 'A1',
      status: rawStatus,
      slotStatus,
      rssi,
      snr,
      packetCount,
      lastUpdateMs,
      raw,
      timestamp: Date.now()
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      mode: 'local',
      connected: false,
      online: false,
      gatewayUrl: normalized,
      slot: 'A1',
      status: 'OFFLINE',
      slotStatus: 'SENSOR OFFLINE',
      rssi: '--',
      snr: '--',
      packetCount: '--',
      lastUpdateMs: '--',
      raw: null,
      error: err.name === 'AbortError' ? 'Request Timeout' : 'ESP32 Receiver Offline'
    };
  }
}

/**
 * Returns exact backend API endpoints and provisioning credentials for ESP32 firmware.
 */
export function getBackendIoTConfig() {
  const rawBase = (api.defaults.baseURL || '/api/v1').replace(/\/+$/, '');
  const absoluteBase = /^https?:\/\//i.test(rawBase)
    ? rawBase
    : `${window.location.origin}${rawBase.startsWith('/') ? '' : '/'}${rawBase}`;

  return {
    ingestUrl: `${absoluteBase}/iot/sensor-data`,
    statusUrl: `${absoluteBase}/iot/status`,
    devicesUrl: `${absoluteBase}/iot/devices`,
    defaultDeviceId: 'PARK-ESP32-001',
    defaultSlot: 'A1',
    apiKey: 'smartpark-esp32-secret-2026'
  };
}

/**
 * Queries all registered ESP32 devices & their 15s heartbeat online/offline state.
 */
export async function fetchAllIoTDevices() {
  try {
    const res = await api.get('/iot/devices');
    return {
      connected: true,
      totalDevices: res.data?.total_devices ?? 0,
      devices: res.data?.devices ?? []
    };
  } catch (err) {
    return {
      connected: false,
      totalDevices: 0,
      devices: []
    };
  }
}

// ==================== USB Serial (UART / Web Serial API) ====================

const serialListeners = new Set();
const serialState = {
  port: null,
  reader: null,
  keepReading: false,
  connected: false,
  lastHeartbeatAt: 0,
  packetCount: 0,
  error: null,
  latestRaw: null,
  latestTelemetry: null
};

export function isWebSerialSupported() {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

function formatSerialSlot(rawSlotId, rawSlotNumber) {
  if (rawSlotNumber && String(rawSlotNumber).trim()) {
    return String(rawSlotNumber).trim().toUpperCase();
  }
  const n = Number(rawSlotId);
  if (Number.isFinite(n) && n > 0) {
    return `A${n}`;
  }
  if (rawSlotId && String(rawSlotId).trim()) {
    return String(rawSlotId).trim().toUpperCase();
  }
  return 'A1';
}

export function parseSerialTelemetryLine(rawLine) {
  if (!rawLine || typeof rawLine !== 'string') return null;
  const line = rawLine.trim();
  if (!line) return null;

  let json = null;
  if (line.startsWith('{') && line.endsWith('}')) {
    try {
      json = JSON.parse(line);
    } catch {
      return null;
    }
  } else {
    // Graceful fallback if raw LoRa receiver debug text arrives over UART
    const slotMatch = line.match(/SLOT\s*:\s*(\d+|A\d+)/i);
    const statusMatch = line.match(/STATUS\s*:\s*(OCCUPIED|FREE|EMPTY|AVAILABLE)/i);
    if (!slotMatch || !statusMatch) return null;
    const rssiMatch = line.match(/RSSI\s*:\s*(-?\d+(?:\.\d+)?)/i);
    const snrMatch = line.match(/SNR\s*:\s*(-?\d+(?:\.\d+)?)/i);
    const rawSlot = slotMatch[1];
    const st = statusMatch[1].toUpperCase();
    json = {
      device_id: /^\d+$/.test(rawSlot) ? `PARK-ESP32-${String(rawSlot).padStart(3, '0')}` : 'PARK-ESP32-001',
      slot_id: /^\d+$/.test(rawSlot) ? Number(rawSlot) : rawSlot,
      status: st,
      rssi: rssiMatch ? Number(rssiMatch[1]) : -65,
      snr: snrMatch ? Number(snrMatch[1]) : 9.5
    };
  }

  if (!json || typeof json !== 'object') return null;

  const rawStatus = String(json.status || (json.is_occupied ? 'OCCUPIED' : 'EMPTY')).toUpperCase().trim();
  const isOccupied =
    json.is_occupied !== undefined
      ? Boolean(json.is_occupied)
      : json.vehicle_detected !== undefined
      ? Boolean(json.vehicle_detected)
      : rawStatus === 'OCCUPIED';

  const slot = formatSerialSlot(json.slot_id ?? json.slot, json.slot_number);
  const deviceId = json.device_id ? String(json.device_id).trim() : 'PARK-ESP32-001';
  const rssiVal = json.rssi !== undefined && json.rssi !== null ? `${json.rssi} dBm` : '--';
  const snrVal = json.snr !== undefined && json.snr !== null ? `${json.snr} dB` : '--';

  return {
    deviceId,
    slotId: json.slot_id ?? 1,
    slot,
    status: isOccupied ? 'OCCUPIED' : 'EMPTY',
    slotStatus: isOccupied ? 'OCCUPIED' : 'AVAILABLE',
    rssi: rssiVal,
    snr: snrVal,
    packetCount: json.packet_count ?? null,
    raw: json
  };
}

function notifySerialListeners() {
  const payload = getSerialESP32Data();
  const health = getSerialESP32Health();
  serialListeners.forEach((cb) => {
    try {
      cb({ data: payload, health, serialConnected: serialState.connected });
    } catch (err) {
      console.warn('[esp32Service] Serial listener error:', err);
    }
  });
}

export function getSerialESP32Health() {
  const now = Date.now();
  const hasRecentHeartbeat =
    serialState.connected &&
    serialState.lastHeartbeatAt > 0 &&
    now - serialState.lastHeartbeatAt < SERIAL_HEARTBEAT_TIMEOUT_MS;

  return {
    connected: hasRecentHeartbeat,
    serialConnected: serialState.connected,
    statusText: !serialState.connected
      ? 'USB Serial Disconnected'
      : hasRecentHeartbeat
      ? 'ONLINE (USB Serial UART)'
      : 'Awaiting Heartbeat (USB Serial)',
    error: serialState.error,
    raw: serialState.latestRaw
  };
}

export function getSerialESP32Data() {
  const now = Date.now();
  const hasPacket = serialState.lastHeartbeatAt > 0 && serialState.latestTelemetry;
  const isOnline =
    serialState.connected &&
    hasPacket &&
    now - serialState.lastHeartbeatAt < SERIAL_HEARTBEAT_TIMEOUT_MS;

  const secondsAgo = serialState.lastHeartbeatAt > 0
    ? Math.max(0, Math.floor((now - serialState.lastHeartbeatAt) / 1000))
    : null;

  const t = serialState.latestTelemetry;

  return {
    mode: 'serial',
    serialConnected: serialState.connected,
    connected: isOnline,
    online: isOnline,
    gatewayUrl: 'USB Serial (115200 baud)',
    deviceId: t?.deviceId || 'PARK-ESP32-001',
    slot: t?.slot || 'A1',
    status: isOnline ? t.status : 'OFFLINE',
    slotStatus: isOnline ? t.slotStatus : 'SENSOR OFFLINE',
    rssi: isOnline ? t.rssi : '--',
    snr: isOnline ? t.snr : '--',
    packetCount: isOnline ? (t.packetCount ?? serialState.packetCount) : '--',
    lastUpdateMs: secondsAgo !== null && serialState.connected ? `${secondsAgo}s ago` : '--',
    raw: serialState.latestRaw,
    error: serialState.error,
    timestamp: now
  };
}

async function readSerialStreamLoop(port) {
  const decoder = new TextDecoderStream();
  const readableClosed = port.readable.pipeTo(decoder.writable).catch(() => {});
  const reader = decoder.readable.getReader();
  serialState.reader = reader;
  let buffer = '';

  try {
    while (serialState.keepReading) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;

      buffer += value;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';

      for (const line of lines) {
        const parsed = parseSerialTelemetryLine(line);
        if (parsed) {
          serialState.packetCount += 1;
          serialState.lastHeartbeatAt = Date.now();
          serialState.latestTelemetry = parsed;
          serialState.latestRaw = parsed.raw;
          serialState.error = null;
          notifySerialListeners();
        }
      }
    }
  } catch (err) {
    if (serialState.keepReading) {
      serialState.error = 'USB Serial stream disconnected.';
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
    await readableClosed;
    await disconnectSerialESP32();
  }
}

export async function connectSerialESP32(baudRate = 115200) {
  serialState.error = null;
  if (!isWebSerialSupported()) {
    serialState.error = 'Web Serial API is not supported in this browser (use Chrome or Edge).';
    notifySerialListeners();
    return { ok: false, error: serialState.error };
  }

  if (serialState.connected && serialState.port) {
    return { ok: true };
  }

  try {
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate });
    serialState.port = port;
    serialState.connected = true;
    serialState.keepReading = true;
    serialState.error = null;
    notifySerialListeners();
    readSerialStreamLoop(port);
    return { ok: true };
  } catch (err) {
    if (err?.name !== 'NotFoundError') {
      serialState.error = err?.message || 'Unable to open USB Serial port.';
    }
    serialState.connected = false;
    notifySerialListeners();
    return { ok: false, error: serialState.error };
  }
}

export async function disconnectSerialESP32() {
  serialState.keepReading = false;
  serialState.connected = false;

  if (serialState.reader) {
    try {
      await serialState.reader.cancel();
    } catch {
      // ignore
    }
    serialState.reader = null;
  }

  if (serialState.port) {
    try {
      await serialState.port.close();
    } catch {
      // ignore
    }
    serialState.port = null;
  }

  notifySerialListeners();
}

export function subscribeSerialESP32(callback) {
  serialListeners.add(callback);
  return () => serialListeners.delete(callback);
}
