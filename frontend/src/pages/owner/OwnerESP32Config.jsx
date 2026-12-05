import React, { useState, useEffect } from 'react';
import {
  Cpu,
  Wifi,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Copy,
  Check,
  Radio,
  Activity,
  Zap,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Cloud,
  Server,
  Usb
} from 'lucide-react';
import {
  getStoredESP32Url,
  saveStoredESP32Url,
  getESP32ConnectionMode,
  saveESP32ConnectionMode,
  fetchESP32Health,
  fetchESP32Data,
  fetchCloudESP32Data,
  getBackendIoTConfig,
  connectSerialESP32,
  disconnectSerialESP32,
  subscribeSerialESP32,
  getSerialESP32Data,
  getSerialESP32Health,
  isWebSerialSupported,
  DEFAULT_ESP32_URL
} from '../../services/esp32Service';
import { wsService } from '../../services/websocket';

export default function OwnerESP32Config() {
  const [connectionMode, setConnectionMode] = useState(getESP32ConnectionMode());
  const [gatewayUrl, setGatewayUrl] = useState(getStoredESP32Url());
  const [activeUrl, setActiveUrl] = useState(getStoredESP32Url());
  const [connecting, setConnecting] = useState(false);

  // Connection Test States
  const [healthStatus, setHealthStatus] = useState(null);
  const [dataPayload, setDataPayload] = useState(null);
  const [lastFetchTime, setLastFetchTime] = useState(null);
  const [serialConnected, setSerialConnected] = useState(() => getSerialESP32Data().serialConnected);
  const serialSupported = isWebSerialSupported();

  // UI state
  const [copied, setCopied] = useState(false);
  const [copiedField, setCopiedField] = useState(null);
  const [rawExpanded, setRawExpanded] = useState(true);
  const backendConfig = getBackendIoTConfig();

  const handleCopyText = (text, field) => {
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const runConnectionCheck = async (mode = connectionMode, urlToTest = activeUrl) => {
    setConnecting(true);
    try {
      if (mode === 'serial') {
        const sData = getSerialESP32Data();
        const sHealth = getSerialESP32Health();
        setSerialConnected(Boolean(sData.serialConnected));
        setDataPayload(sData);
        setHealthStatus(sHealth);
      } else if (mode === 'cloud') {
        const cData = await fetchCloudESP32Data();
        setDataPayload(cData);
        setHealthStatus({
          connected: cData.online,
          statusText: cData.online ? 'ONLINE (Cloud API)' : 'Awaiting Heartbeat (>15s)',
          raw: cData.raw
        });
      } else {
        const [hRes, dRes] = await Promise.all([
          fetchESP32Health(urlToTest),
          fetchESP32Data(urlToTest)
        ]);
        setHealthStatus(hRes);
        setDataPayload(dRes);
      }
      setLastFetchTime(new Date());
    } catch (err) {
      console.warn('ESP32 check error:', err);
    } finally {
      setConnecting(false);
    }
  };

  useEffect(() => {
    runConnectionCheck(connectionMode, activeUrl);

    const unsubscribe = wsService.subscribe((msg) => {
      if (msg?.type === 'IOT_SENSOR_UPDATE' && msg?.data && connectionMode === 'cloud') {
        const d = msg.data;
        const veh = Boolean(d.is_occupied ?? d.vehicle_detected);
        const slotSt = veh ? 'OCCUPIED' : 'AVAILABLE';
        setDataPayload((prev) => ({
          ...prev,
          mode: 'cloud',
          connected: true,
          online: true,
          gatewayUrl: 'Cloud API (WebSocket)',
          slot: d.slot_number || d.slot || 'A1',
          status: veh ? 'OCCUPIED' : 'EMPTY',
          slotStatus: slotSt,
          rssi: d.rssi !== null && d.rssi !== undefined ? `${d.rssi} dBm` : (prev?.rssi || '--'),
          snr: d.snr !== null && d.snr !== undefined ? `${d.snr} dB` : (prev?.snr || '--'),
          packetCount: d.packet_count ?? prev?.packetCount ?? '--',
          lastUpdateMs: '0s ago (WS)',
          raw: d,
          timestamp: Date.now()
        }));
        setHealthStatus({
          connected: true,
          statusText: 'ONLINE (WebSocket Live)',
          raw: d
        });
        setLastFetchTime(new Date());
      }
    });

    const unsubscribeSerial = subscribeSerialESP32(({ data, health, serialConnected: isPortOpen }) => {
      setSerialConnected(Boolean(isPortOpen));
      if (connectionMode === 'serial' || isPortOpen) {
        setDataPayload(data);
        setHealthStatus(health);
        setLastFetchTime(new Date());
      }
    });

    const interval = setInterval(() => {
      const currentSerial = getSerialESP32Data();
      if (connectionMode === 'serial' || currentSerial.serialConnected) {
        // USB Serial active: stop HTTP polling of 192.168.4.1 and refresh UART heartbeat age only
        setSerialConnected(Boolean(currentSerial.serialConnected));
        setDataPayload(currentSerial);
        setHealthStatus(getSerialESP32Health());
        return;
      }

      if (connectionMode === 'cloud') {
        fetchCloudESP32Data().then((cData) => {
          setDataPayload(cData);
          setHealthStatus({
            connected: cData.online,
            statusText: cData.online ? 'ONLINE (Cloud API)' : 'Awaiting Heartbeat (>15s)',
            raw: cData.raw
          });
          setLastFetchTime(new Date());
        }).catch(() => {});
      } else {
        fetchESP32Data(activeUrl).then((dRes) => {
          setDataPayload(dRes);
          setLastFetchTime(new Date());
        }).catch(() => {});

        fetchESP32Health(activeUrl).then((hRes) => {
          setHealthStatus(hRes);
        }).catch(() => {});
      }
    }, 2000);

    return () => {
      unsubscribe();
      unsubscribeSerial();
      clearInterval(interval);
    };
  }, [connectionMode, activeUrl]);

  const handleSerialToggle = async () => {
    setConnecting(true);
    try {
      if (serialConnected) {
        await disconnectSerialESP32();
      } else {
        await connectSerialESP32(115200);
      }
      runConnectionCheck('serial', activeUrl);
    } finally {
      setConnecting(false);
    }
  };

  const handleModeChange = (newMode) => {
    const savedMode = saveESP32ConnectionMode(newMode);
    setConnectionMode(savedMode);
    runConnectionCheck(savedMode, activeUrl);
  };

  const handleConnectSubmit = (e) => {
    e.preventDefault();
    const saved = saveStoredESP32Url(gatewayUrl);
    setGatewayUrl(saved);
    setActiveUrl(saved);
    runConnectionCheck(connectionMode, saved);
  };

  const handleCopyRawJson = () => {
    if (!dataPayload?.raw) return;
    const jsonStr = JSON.stringify(dataPayload.raw, null, 2);
    navigator.clipboard.writeText(jsonStr);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const isOnline = Boolean(dataPayload?.online || (dataPayload?.connected && healthStatus?.connected));

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      
      {/* Header & Connection Status */}
      <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-[#FFD21F] flex items-center justify-center text-[#171717] font-extrabold shadow-sm">
            <Cpu className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-extrabold text-[#171717]">ESP32 Hardware Integration</h1>
              <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-[#FFD21F] font-mono text-[10px] font-black uppercase">
                433MHz LoRa Gateway
              </span>
            </div>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Cloud HTTPS & Local Wi-Fi telemetry inspection for Slot A1.
            </p>
          </div>
        </div>

        {/* Status Indicator Pill */}
        <div className="flex items-center gap-2 shrink-0">
          <div className={`px-4 py-2 rounded-2xl font-extrabold text-xs flex items-center gap-2 border shadow-2xs ${
            isOnline
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : 'bg-amber-50 border-amber-300 text-amber-900'
          }`}>
            <span className={`w-2.5 h-2.5 rounded-full ${
              isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
            }`} />
            <span>{isOnline ? '● Online' : '● Awaiting Heartbeat'}</span>
          </div>
        </div>
      </div>

      {/* Provisioning & Endpoint Credentials Card */}
      <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div>
            <h2 className="font-extrabold text-[#171717] text-base flex items-center gap-2">
              <Server className="w-4 h-4 text-emerald-600" />
              ESP32 Firmware Provisioning &amp; Endpoint Details
            </h2>
            <p className="text-xs text-slate-500 font-medium">
              Flash these exact credentials into your ESP32 Arduino sketch for live cloud telemetry.
            </p>
          </div>
          <span className={`px-3 py-1 rounded-full text-[11px] font-extrabold border ${
            isOnline
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-amber-50 border-amber-200 text-amber-800'
          }`}>
            {isOnline ? 'Online' : 'Awaiting Heartbeat'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-extrabold uppercase text-slate-500">Backend Ingest URL (POST)</span>
              <button
                type="button"
                onClick={() => handleCopyText(backendConfig.ingestUrl, 'url')}
                className="text-[10px] font-bold text-blue-600 hover:underline flex items-center gap-1"
              >
                {copiedField === 'url' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedField === 'url' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="font-mono font-bold text-slate-900 break-all">{backendConfig.ingestUrl}</p>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
            <span className="text-[10px] font-extrabold uppercase text-slate-500 block">Device &amp; Slot Mapping</span>
            <p className="font-mono font-bold text-slate-900">
              {backendConfig.defaultDeviceId} → Slot {backendConfig.defaultSlot}
            </p>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-extrabold uppercase text-slate-500">X-IoT-API-Key / Token</span>
              <button
                type="button"
                onClick={() => handleCopyText(backendConfig.apiKey, 'key')}
                className="text-[10px] font-bold text-blue-600 hover:underline flex items-center gap-1"
              >
                {copiedField === 'key' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedField === 'key' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="font-mono font-bold text-slate-900 break-all">{backendConfig.apiKey}</p>
          </div>
        </div>
      </div>

      {/* Connection Mode Selection Tabs */}
      <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h2 className="font-extrabold text-[#171717] text-base flex items-center gap-2">
            <Radio className="w-4 h-4 text-blue-600" />
            Integration Mode Selection
          </h2>
          <span className="text-xs text-slate-400 font-mono font-bold">Active Mode: {connectionMode.toUpperCase()}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {/* Cloud Mode Option */}
          <button
            type="button"
            onClick={() => handleModeChange('cloud')}
            className={`p-5 rounded-2xl border text-left transition-all relative ${
              connectionMode === 'cloud'
                ? 'bg-blue-50/80 border-blue-400 ring-2 ring-blue-300/50 text-blue-950 shadow-sm'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Cloud className={`w-5 h-5 ${connectionMode === 'cloud' ? 'text-blue-600' : 'text-slate-400'}`} />
                <span className="font-extrabold text-sm">Cloud Mode (HTTPS / Render API)</span>
              </div>
              {connectionMode === 'cloud' && (
                <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-black uppercase">
                  ACTIVE
                </span>
              )}
            </div>
            <p className="text-xs font-medium text-slate-600 leading-relaxed">
              ESP32 transmits LoRa packets $\rightarrow$ Wi-Fi $\rightarrow$ HTTPS POST to Render FastAPI server. Works anywhere globally over cellular/Wi-Fi.
            </p>
          </button>

          {/* Local Mode Option */}
          <button
            type="button"
            onClick={() => handleModeChange('local')}
            className={`p-5 rounded-2xl border text-left transition-all relative ${
              connectionMode === 'local'
                ? 'bg-amber-50/80 border-amber-400 ring-2 ring-amber-300/50 text-amber-950 shadow-sm'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Server className={`w-5 h-5 ${connectionMode === 'local' ? 'text-amber-600' : 'text-slate-400'}`} />
                <span className="font-extrabold text-sm">Local Mode (Direct ESP32 IP)</span>
              </div>
              {connectionMode === 'local' && (
                <span className="px-2 py-0.5 rounded-full bg-amber-600 text-white text-[10px] font-black uppercase">
                  ACTIVE
                </span>
              )}
            </div>
            <p className="text-xs font-medium text-slate-600 leading-relaxed">
              Queries <code className="font-mono text-slate-900 font-bold">http://192.168.4.1/data</code> directly over local Wi-Fi AP <code className="font-mono text-slate-900 font-bold">PARK_A_LOT_IOT</code>.
            </p>
          </button>

          {/* USB Serial (UART) Mode Option */}
          <button
            type="button"
            onClick={() => handleModeChange('serial')}
            className={`p-5 rounded-2xl border text-left transition-all relative ${
              connectionMode === 'serial'
                ? 'bg-emerald-50/80 border-emerald-400 ring-2 ring-emerald-300/50 text-emerald-950 shadow-sm'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Usb className={`w-5 h-5 ${connectionMode === 'serial' ? 'text-emerald-600' : 'text-slate-400'}`} />
                <span className="font-extrabold text-sm">USB Serial (UART)</span>
              </div>
              {connectionMode === 'serial' && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black uppercase">
                  ACTIVE
                </span>
              )}
            </div>
            <p className="text-xs font-medium text-slate-600 leading-relaxed">
              Streams newline-delimited JSON directly from ESP32 over USB at <code className="font-mono text-slate-900 font-bold">115200 baud</code> via Web Serial API.
            </p>
          </button>
        </div>

        {/* USB Serial Connection Bar (shown only in Serial Mode) */}
        {connectionMode === 'serial' && (
          <div className="space-y-3 pt-2 border-t border-slate-100">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-xs font-bold text-slate-700 block">
                  Web Serial UART Stream (115200 baud)
                </span>
                <p className="text-[11px] text-slate-500 font-medium">
                  {serialConnected
                    ? 'USB port open — reading newline-delimited JSON packets (HTTP polling paused).'
                    : 'Plug your ESP32 Receiver into USB and select its COM port.'}
                </p>
              </div>

              <button
                type="button"
                onClick={handleSerialToggle}
                disabled={connecting || !serialSupported}
                className={`py-3 px-6 rounded-2xl font-extrabold text-xs flex items-center justify-center gap-2 shadow-xs transition-all disabled:opacity-50 shrink-0 ${
                  serialConnected
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-[#FFD21F] hover:bg-[#E5B800] text-[#171717]'
                }`}
              >
                <Usb className="w-4 h-4" />
                {connecting ? 'Connecting...' : serialConnected ? 'Disconnect USB Serial' : 'Connect USB Serial (115200)'}
              </button>
            </div>

            {!serialSupported && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
                Web Serial API is unavailable in this browser. Open in desktop Chrome or Edge over localhost/HTTPS.
              </div>
            )}

            {healthStatus?.error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-medium">
                {healthStatus.error}
              </div>
            )}
          </div>
        )}

        {/* Local Gateway URL Form (shown only in Local Mode) */}
        {connectionMode === 'local' && (
          <form onSubmit={handleConnectSubmit} className="space-y-4 pt-2 border-t border-slate-100">
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1.5">
                Local ESP32 Gateway IP Address *
              </label>
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Wifi className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="text"
                    required
                    value={gatewayUrl}
                    onChange={(e) => setGatewayUrl(e.target.value)}
                    placeholder="http://192.168.4.1"
                    className="w-full pl-10 pr-4 py-3 rounded-2xl bg-slate-50 border border-slate-200 text-[#171717] font-mono font-extrabold text-sm focus:outline-none focus:border-[#FFD21F]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={connecting}
                  className="py-3 px-6 rounded-2xl bg-[#FFD21F] hover:bg-[#E5B800] text-[#171717] font-extrabold text-xs flex items-center justify-center gap-2 shadow-xs transition-all disabled:opacity-50 shrink-0"
                >
                  <RefreshCw className={`w-4 h-4 ${connecting ? 'animate-spin' : ''}`} />
                  {connecting ? 'Testing...' : 'Connect Local IP'}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Diagnostic Results */}
        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-xs font-medium">
          <div className="font-extrabold text-slate-800 text-[11px] uppercase tracking-wider mb-1">
            Endpoint Diagnostic Results ({connectionMode.toUpperCase()} MODE):
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className={`p-3 rounded-xl border flex items-center justify-between ${
              isOnline ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950' : 'bg-rose-50/70 border-rose-200 text-rose-950'
            }`}>
              <div className="flex items-center gap-2 font-bold">
                {isOnline ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <XCircle className="w-4 h-4 text-rose-600" />}
                <span>
                  {connectionMode === 'serial'
                    ? 'USB Serial Port (115200)'
                    : connectionMode === 'cloud'
                    ? 'FastAPI /iot/status'
                    : 'GET /health'}
                </span>
              </div>
              <span className="font-mono text-[11px] font-bold">
                {isOnline ? '✓ Reachable & Online' : '✗ Offline / Timeout'}
              </span>
            </div>

            <div className={`p-3 rounded-xl border flex items-center justify-between ${
              dataPayload?.connected ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950' : 'bg-rose-50/70 border-rose-200 text-rose-950'
            }`}>
              <div className="flex items-center gap-2 font-bold">
                {dataPayload?.connected ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <XCircle className="w-4 h-4 text-rose-600" />}
                <span>
                  {connectionMode === 'serial'
                    ? 'UART JSON Stream'
                    : connectionMode === 'cloud'
                    ? 'Cloud Ingestion State'
                    : 'GET /data'}
                </span>
              </div>
              <span className="font-mono text-[11px] font-bold">
                {dataPayload?.connected ? '✓ Valid Payload' : '✗ Missing Data'}
              </span>
            </div>
          </div>

          {!isOnline && (
            <div className="mt-2 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs font-medium flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <strong className="font-bold">Heartbeat Timeout (15s):</strong> No heartbeat or state change packet received from <code className="font-bold bg-amber-200/60 px-1 rounded">PARK-ESP32-001</code> in the last 15 seconds. The dashboard will show <span className="font-extrabold text-amber-900">Awaiting Heartbeat</span> until the next telemetry update.
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Live Telemetry Cards for Slot A1 */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {/* A1 Status */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-1">
          <span className="text-[10px] uppercase font-bold text-slate-400 block">Slot A1 Status</span>
          <span className={`text-base font-black px-2.5 py-1 rounded-lg inline-block border ${
            dataPayload?.slotStatus === 'OCCUPIED'
              ? 'bg-rose-100 text-rose-950 border-rose-300'
              : dataPayload?.slotStatus === 'AVAILABLE'
              ? 'bg-emerald-100 text-emerald-950 border-emerald-300'
              : dataPayload?.slotStatus === 'WAITING'
              ? 'bg-amber-100 text-amber-950 border-amber-300'
              : 'bg-amber-50 text-amber-900 border-amber-300 font-extrabold'
          }`}>
            {dataPayload?.slotStatus || 'SENSOR OFFLINE'}
          </span>
        </div>

        {/* RSSI */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-1">
          <span className="text-[10px] uppercase font-bold text-slate-400 block">RSSI Signal</span>
          <span className="text-lg font-black text-slate-900 font-mono block">
            {isOnline ? (dataPayload?.rssi || '--') : '--'}
          </span>
          <span className="text-[10px] text-slate-400 font-medium">LoRa Signal Strength</span>
        </div>

        {/* SNR */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-1">
          <span className="text-[10px] uppercase font-bold text-slate-400 block">SNR Ratio</span>
          <span className="text-lg font-black text-slate-900 font-mono block">
            {isOnline ? (dataPayload?.snr || '--') : '--'}
          </span>
          <span className="text-[10px] text-slate-400 font-medium">Signal-to-Noise</span>
        </div>

        {/* Packet Count */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-1">
          <span className="text-[10px] uppercase font-bold text-slate-400 block">Packets Received</span>
          <span className="text-lg font-black text-blue-700 font-mono block">
            {isOnline ? (dataPayload?.packetCount || '--') : '--'}
          </span>
          <span className="text-[10px] text-slate-400 font-medium">Telemetry Packets</span>
        </div>

        {/* Last Update */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-1 col-span-2 md:col-span-1">
          <span className="text-[10px] uppercase font-bold text-slate-400 block">Last Update</span>
          <span className="text-lg font-black text-slate-900 font-mono block">
            {isOnline ? (dataPayload?.lastUpdateMs || '--') : '--'}
          </span>
          <span className="text-[10px] text-slate-400 font-medium">Telemetry Latency</span>
        </div>
      </div>

      {/* Raw ESP32 Data Inspector */}
      <div className="p-6 rounded-3xl bg-slate-900 text-white shadow-md space-y-4">
        <div
          onClick={() => setRawExpanded(!rawExpanded)}
          className="flex items-center justify-between cursor-pointer select-none"
        >
          <div className="flex items-center gap-2">
            <Zap className="w-5 h-5 text-[#FFD21F]" />
            <h3 className="font-extrabold text-sm text-[#FFD21F]">
              Raw ESP32 Telemetry (
              {connectionMode === 'serial'
                ? 'USB Serial UART 115200'
                : connectionMode === 'cloud'
                ? 'GET /api/v1/iot/status'
                : 'GET /data'}
              )
            </h3>
          </div>

          <div className="flex items-center gap-3">
            {dataPayload?.raw && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleCopyRawJson();
                }}
                className="px-3 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5 transition-colors border border-slate-700"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy JSON'}
              </button>
            )}
            {rawExpanded ? <ChevronUp className="w-5 h-5 text-slate-400" /> : <ChevronDown className="w-5 h-5 text-slate-400" />}
          </div>
        </div>

        {rawExpanded && (
          <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 font-mono text-xs overflow-x-auto custom-scrollbar text-amber-300">
            {dataPayload?.raw ? (
              <pre>{JSON.stringify(dataPayload.raw, null, 2)}</pre>
            ) : (
              <span className="text-slate-500 italic">No JSON payload received. ESP32 device is currently offline or timed out (&gt;90s).</span>
            )}
          </div>
        )}
      </div>

    </div>
  );
}
