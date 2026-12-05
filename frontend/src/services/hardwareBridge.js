// Decoupled Hardware Integration Layer
// Supports Web Serial API (USB 115200 baud from ESP32 Module 2 Receiver)
// AND WebSocket / HTTP REST telemetry via FastAPI backend, with safe fallback.

import { wsService } from './websocket';
import {
  fetchCloudESP32Data,
  fetchAllIoTDevices,
  connectSerialESP32,
  disconnectSerialESP32,
  subscribeSerialESP32,
  isWebSerialSupported as isEsp32SerialSupported
} from './esp32Service';

const NODE_TIMEOUT_MS = 10000; // Matches Module 2 Receiver CONNECTION_TIMEOUT = 10000ms

const DEFAULT_SLOT_MAP = {
  1: { slotId: 1, slotNumber: 'A1', deviceId: 'PARK-ESP32-001' },
  2: { slotId: 2, slotNumber: 'A2', deviceId: 'PARK-ESP32-002' }
};

function resolveSlotMapping(rawSlotId, rawSlotNumber, rawDeviceId) {
  const numId = Number(rawSlotId);
  if (numId === 1 || rawSlotNumber === 'A1' || rawSlotNumber === '1' || rawDeviceId === 'PARK-ESP32-001') {
    return DEFAULT_SLOT_MAP[1];
  }
  if (numId === 2 || rawSlotNumber === 'A2' || rawSlotNumber === '2' || rawDeviceId === 'PARK-ESP32-002') {
    return DEFAULT_SLOT_MAP[2];
  }
  const cleanNum = Number.isFinite(numId) && numId > 0 ? numId : 1;
  const cleanSlot = rawSlotNumber ? String(rawSlotNumber).trim() : `A${cleanNum}`;
  const cleanDev = rawDeviceId ? String(rawDeviceId).trim() : `PARK-ESP32-${String(cleanNum).padStart(3, '0')}`;
  return { slotId: cleanNum, slotNumber: cleanSlot, deviceId: cleanDev };
}

/**
 * Parses either a JSON line from esp32_receiver.ino OR a raw serial text line
 * such as "Received: SLOT:1,STATUS:OCCUPIED | RSSI: -62" / "SLOT:2,STATUS:FREE".
 */
export function parseHardwareLine(rawLine) {
  if (!rawLine || typeof rawLine !== 'string') return null;
  const line = rawLine.trim();
  if (!line) return null;

  // 1. Try JSON payload first
  if (line.startsWith('{') && line.endsWith('}')) {
    try {
      const json = JSON.parse(line);
      return normalizeHardwarePayload(json, 'serial');
    } catch {
      return null;
    }
  }

  // 2. Fallback parser for raw Module 2 Receiver serial output:
  //    "Received: SLOT:1,STATUS:OCCUPIED | RSSI: -62" or "SLOT:1,STATUS:FREE,DIFF:120"
  const slotMatch = line.match(/SLOT\s*:\s*(\d+|A\d+)/i);
  const statusMatch = line.match(/STATUS\s*:\s*(OCCUPIED|FREE|EMPTY|AVAILABLE)/i);
  if (!slotMatch || !statusMatch) return null;

  const rssiMatch = line.match(/RSSI\s*:\s*(-?\d+(?:\.\d+)?)/i);
  const diffMatch = line.match(/DIFF\s*:\s*(-?\d+(?:\.\d+)?)/i);

  const rawSlot = slotMatch[1];
  const rawStatus = statusMatch[1].toUpperCase();
  const isOccupied = rawStatus === 'OCCUPIED';

  return normalizeHardwarePayload(
    {
      slot_id: /^\d+$/.test(rawSlot) ? Number(rawSlot) : undefined,
      slot_number: /^A/i.test(rawSlot) ? rawSlot.toUpperCase() : undefined,
      status: rawStatus,
      is_occupied: isOccupied,
      rssi: rssiMatch ? Number(rssiMatch[1]) : -65,
      magnetic_diff: diffMatch ? Number(diffMatch[1]) : (isOccupied ? 420 : 18),
      online: true
    },
    'serial'
  );
}

/**
 * Normalizes any incoming hardware payload (Web Serial, WebSocket, or REST)
 * into the exact schemas used by OwnerLiveParking, OwnerIoT, OwnerESP32Config,
 * OwnerOverview, and SlotSelection.
 */
export function normalizeHardwarePayload(payload, source = 'serial') {
  if (!payload || typeof payload !== 'object') return null;

  const mapping = resolveSlotMapping(
    payload.slot_id ?? payload.slot,
    payload.slot_number ?? (typeof payload.slot === 'string' ? payload.slot : undefined),
    payload.device_id
  );

  const rawStatus = String(payload.status || payload.slot_status || '').toUpperCase().trim();
  const isOccupied =
    payload.is_occupied !== undefined
      ? Boolean(payload.is_occupied)
      : payload.vehicle_detected !== undefined
      ? Boolean(payload.vehicle_detected)
      : payload.occupied !== undefined
      ? Boolean(payload.occupied)
      : rawStatus === 'OCCUPIED';

  const online = payload.online !== undefined ? Boolean(payload.online) : true;
  const rssiNum = payload.rssi !== undefined && payload.rssi !== null ? Number(payload.rssi) : -65;
  const snrNum = payload.snr !== undefined && payload.snr !== null ? Number(payload.snr) : 9.5;
  const magVal =
    payload.magnetic_value !== undefined && payload.magnetic_value !== null
      ? Number(payload.magnetic_value)
      : payload.magnetic_diff !== undefined && payload.magnetic_diff !== null
      ? Number(payload.magnetic_diff)
      : isOccupied
      ? 410
      : 15.2;

  const now = Date.now();

  return {
    source,
    device_id: mapping.deviceId,
    slot_id: mapping.slotId,
    slot_number: mapping.slotNumber,
    is_occupied: isOccupied,
    vehicle_detected: isOccupied,
    online,
    slotStatus: online ? (isOccupied ? 'OCCUPIED' : 'AVAILABLE') : 'SENSOR OFFLINE',
    slotGridStatus: online ? (isOccupied ? 'occupied' : 'available') : 'sensor offline',
    rawStatus: online ? (isOccupied ? 'OCCUPIED' : 'EMPTY') : 'OFFLINE',
    magnetic_value: magVal,
    rssi: rssiNum,
    rssiFormatted: Number.isFinite(rssiNum) ? `${rssiNum} dBm` : '--',
    snr: snrNum,
    snrFormatted: Number.isFinite(snrNum) ? `${snrNum} dB` : '--',
    packet_count: payload.packet_count ?? null,
    timestamp_ms: payload.timestamp_ms ?? null,
    nodes: payload.nodes || null,
    receivedAt: now,
    raw: payload
  };
}

class HardwareBridgeService {
  constructor() {
    this.listeners = new Set();
    this.port = null;
    this.reader = null;
    this.keepReading = false;
    this.serialConnected = false;
    this.wsConnected = false;
    this.packetCount = 0;
    this.lastError = null;
    this.nodeMap = new Map(); // key: slot_number ("A1", "A2") -> normalized node record
    this.wsUnsubscribe = null;
    this.serialUnsubscribe = null;
    this.watchdogTimer = null;
  }

  isWebSerialSupported() {
    return isEsp32SerialSupported();
  }

  getStateSnapshot() {
    const now = Date.now();
    const nodes = {};
    let anySerialOnline = false;

    for (const [slotNum, rec] of this.nodeMap.entries()) {
      const elapsed = now - rec.receivedAt;
      const isOnline = rec.source === 'serial'
        ? this.serialConnected && elapsed < NODE_TIMEOUT_MS && rec.online
        : rec.online && elapsed < 15000;

      if (rec.source === 'serial' && isOnline) {
        anySerialOnline = true;
      }

      nodes[slotNum] = {
        ...rec,
        online: isOnline,
        secondsAgo: Math.max(0, Math.floor(elapsed / 1000)),
        slotStatus: isOnline ? (rec.is_occupied ? 'OCCUPIED' : 'AVAILABLE') : 'SENSOR OFFLINE',
        slotGridStatus: isOnline ? (rec.is_occupied ? 'occupied' : 'available') : 'sensor offline',
        rawStatus: isOnline ? (rec.is_occupied ? 'OCCUPIED' : 'EMPTY') : 'OFFLINE'
      };
    }

    return {
      serialSupported: this.isWebSerialSupported(),
      serialConnected: this.serialConnected,
      wsConnected: this.wsConnected,
      hardwareActive: this.serialConnected || anySerialOnline || this.nodeMap.size > 0,
      packetCount: this.packetCount,
      lastError: this.lastError,
      nodes
    };
  }

  emit() {
    const snapshot = this.getStateSnapshot();
    this.listeners.forEach((cb) => {
      try {
        cb(snapshot);
      } catch (err) {
        console.warn('[HardwareBridge] Listener error:', err);
      }
    });
  }

  startWatchdog() {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      if (this.nodeMap.size > 0 || this.serialConnected) {
        this.emit();
      }
    }, 2000);
  }

  stopWatchdogIfIdle() {
    if (this.listeners.size === 0 && this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  ensureBackendWebSocket() {
    if (!this.serialUnsubscribe) {
      this.serialUnsubscribe = subscribeSerialESP32(({ data, health, serialConnected }) => {
        this.serialConnected = Boolean(serialConnected);
        this.lastError = health?.error || null;
        if (data?.raw) {
          const normalized = normalizeHardwarePayload(data.raw, 'serial');
          if (normalized) {
            this.ingestNormalized(normalized);
            return;
          }
        }
        this.emit();
      });
    }
    if (this.wsUnsubscribe) return;
    this.wsUnsubscribe = wsService.subscribe((msg) => {
      if (msg?.type === 'IOT_SENSOR_UPDATE' && msg?.data) {
        this.wsConnected = true;
        const normalized = normalizeHardwarePayload(msg.data, 'websocket');
        if (normalized) {
          this.packetCount += 1;
          this.nodeMap.set(normalized.slot_number, {
            ...normalized,
            packet_count: normalized.packet_count ?? this.packetCount
          });
          this.emit();
        }
      }
    });
  }

  ingestNormalized(normalized) {
    if (!normalized) return;
    this.packetCount += 1;
    this.nodeMap.set(normalized.slot_number, {
      ...normalized,
      packet_count: normalized.packet_count ?? this.packetCount
    });

    // If Module 2 receiver attaches per-node online summary {"1":{...},"2":{...}}
    if (normalized.nodes && typeof normalized.nodes === 'object') {
      for (const [idKey, nodeInfo] of Object.entries(normalized.nodes)) {
        if (!nodeInfo || typeof nodeInfo !== 'object') continue;
        const mapping = resolveSlotMapping(idKey);
        const existing = this.nodeMap.get(mapping.slotNumber);
        const st = String(nodeInfo.status || '').toUpperCase();
        const occ = st ? st === 'OCCUPIED' : Boolean(existing?.is_occupied);
        this.nodeMap.set(mapping.slotNumber, {
          ...(existing || normalizeHardwarePayload({ slot_id: mapping.slotId, status: occ ? 'OCCUPIED' : 'FREE' }, normalized.source)),
          online: Boolean(nodeInfo.online),
          is_occupied: occ,
          vehicle_detected: occ,
          receivedAt: nodeInfo.online ? Date.now() : (existing?.receivedAt || 0)
        });
      }
    }

    this.emit();
  }

  async connectSerial(baudRate = 115200) {
    this.ensureBackendWebSocket();
    const res = await connectSerialESP32(baudRate);
    this.serialConnected = Boolean(res.ok);
    this.lastError = res.error || null;
    this.startWatchdog();
    this.emit();
    return res;
  }

  async disconnectSerial() {
    await disconnectSerialESP32();
    this.keepReading = false;
    this.serialConnected = false;
    this.emit();
  }

  /**
   * Non-blocking REST fallback poll for environments where backend is running
   * and Web Serial is not active. Safe if backend is offline.
   */
  async pollBackendFallback(deviceId = 'PARK-ESP32-001') {
    try {
      const [statusRes, devicesRes] = await Promise.allSettled([
        fetchCloudESP32Data(deviceId),
        fetchAllIoTDevices()
      ]);

      if (devicesRes.status === 'fulfilled' && devicesRes.value.connected) {
        for (const dev of devicesRes.value.devices) {
          const norm = normalizeHardwarePayload(dev, 'rest');
          if (norm) {
            this.nodeMap.set(norm.slot_number, norm);
          }
        }
      } else if (statusRes.status === 'fulfilled' && statusRes.value.raw) {
        const norm = normalizeHardwarePayload(statusRes.value.raw, 'rest');
        if (norm) {
          this.nodeMap.set(norm.slot_number, norm);
        }
      }
      this.emit();
    } catch {
      // Safe fallback: ignore if backend is unreachable
    }
  }

  /**
   * Builds OwnerIoT-compatible telemetry from connected serial nodes when backend is absent.
   */
  toOwnerIoTTelemetry(snapshot = this.getStateSnapshot()) {
    const entries = Object.values(snapshot.nodes);
    if (entries.length === 0) return null;

    const sensors = entries.map((n) => ({
      id: `hw-${n.slot_number}`,
      slot_id: n.slot_id,
      slot_number: n.slot_number,
      sensor_id: n.device_id,
      status: n.online ? 'Online' : 'Offline',
      vehicle_detected: Boolean(n.is_occupied),
      magnetic_value: n.magnetic_value,
      signal_status: n.rssiFormatted,
      battery_pct: 98,
      last_sync: n.online ? `${n.secondsAgo}s ago (USB)` : 'Offline (>10s)'
    }));

    const onlineCount = sensors.filter((s) => s.status === 'Online').length;
    const offlineCount = sensors.length - onlineCount;

    return {
      metrics: {
        total: sensors.length,
        connected: onlineCount,
        healthy: onlineCount,
        warnings: 0,
        offline: offlineCount
      },
      sensors
    };
  }

  /**
   * Builds OwnerESP32Config-compatible payload for a target slot (default A1).
   */
  toESP32ConfigPayload(slotNumber = 'A1', snapshot = this.getStateSnapshot()) {
    const node = snapshot.nodes[slotNumber];
    if (!node) return null;

    return {
      mode: node.source === 'serial' ? 'serial' : 'cloud',
      connected: node.online,
      online: node.online,
      gatewayUrl: node.source === 'serial' ? 'USB Serial (115200 baud)' : 'Cloud API / WebSocket',
      slot: node.slot_number,
      status: node.rawStatus,
      slotStatus: node.slotStatus,
      rssi: node.rssiFormatted,
      snr: node.snrFormatted,
      packetCount: node.packet_count ?? snapshot.packetCount,
      lastUpdateMs: node.online ? `${node.secondsAgo}s ago` : '--',
      raw: node.raw
    };
  }

  subscribe(callback) {
    this.listeners.add(callback);
    this.ensureBackendWebSocket();
    this.startWatchdog();
    callback(this.getStateSnapshot());
    return () => {
      this.listeners.delete(callback);
      this.stopWatchdogIfIdle();
    };
  }
}

export const hardwareBridge = new HardwareBridgeService();
