import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Video,
  VideoOff,
  Camera,
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  Radio
} from 'lucide-react';

export default function OwnerCameraSurveillance() {
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const [stream, setStream] = useState(null);
  const [devices, setDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [error, setError] = useState(null);
  const [starting, setStarting] = useState(false);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (e) {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setStream(null);
  }, []);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = allDevices.filter((d) => d.kind === 'videoinput');
      setDevices(videoInputs);
      if (videoInputs.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(videoInputs[0].deviceId);
      }
    } catch (err) {
      console.warn('Could not enumerate camera devices:', err);
    }
  }, [selectedDeviceId]);

  const startCamera = useCallback(
    async (deviceIdOverride) => {
      stopCamera();
      setError(null);
      setStarting(true);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setError('Camera API is not supported in this browser or requires HTTPS / localhost.');
        setStarting(false);
        return;
      }

      const targetDeviceId = deviceIdOverride !== undefined ? deviceIdOverride : selectedDeviceId;
      const constraints = {
        video: targetDeviceId ? { deviceId: { exact: targetDeviceId } } : true,
        audio: false
      };

      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
        streamRef.current = mediaStream;
        setStream(mediaStream);

        // Update device labels now that permission has been granted
        const allDevices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = allDevices.filter((d) => d.kind === 'videoinput');
        setDevices(videoInputs);

        const activeTrack = mediaStream.getVideoTracks()[0];
        const activeSettings = activeTrack?.getSettings?.();
        if (activeSettings?.deviceId) {
          setSelectedDeviceId(activeSettings.deviceId);
        }
      } catch (err) {
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          setError('Camera permission denied. Allow webcam access in your browser settings to enable live surveillance.');
        } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
          setError('No camera hardware detected on this machine.');
        } else if (err.name === 'NotReadableError') {
          setError('Camera is busy or used by another application.');
        } else {
          setError(err.message || 'Failed to start camera stream.');
        }
      } finally {
        setStarting(false);
      }
    },
    [selectedDeviceId, stopCamera]
  );

  // Auto-start webcam when page opens & strictly release tracks on unmount
  useEffect(() => {
    refreshDevices();
    startCamera('');
    return () => {
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  const handleDeviceChange = (e) => {
    const newId = e.target.value;
    setSelectedDeviceId(newId);
    if (stream) {
      startCamera(newId);
    }
  };

  const isLive = Boolean(stream);

  return (
    <div className="space-y-6">
      {/* Top Banner (matches OwnerIoT / OwnerLiveParking styling) */}
      <div className="p-6 sm:p-8 rounded-3xl bg-slate-900 text-white shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-6 relative overflow-hidden">
        <div className="space-y-2 relative z-10">
          <div className="flex items-center gap-3">
            <span
              className={`px-3 py-1 rounded-full text-xs font-extrabold flex items-center gap-1.5 border ${
                isLive
                  ? 'bg-rose-500/20 text-rose-400 border-rose-500/30'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isLive ? 'bg-rose-500 animate-pulse' : 'bg-slate-500'
                }`}
              />
              {isLive ? 'LIVE' : 'STANDBY'}
            </span>
            <span className="text-xs text-slate-400 font-mono">Local Facility Feed</span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            Camera Surveillance
          </h2>
          <p className="text-xs text-slate-300">
            Real-time bay &amp; entry monitoring via connected facility webcam
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 relative z-10">
          {devices.length > 1 && (
            <select
              value={selectedDeviceId}
              onChange={handleDeviceChange}
              aria-label="Select camera device"
              className="px-4 py-3 rounded-2xl bg-slate-800 border border-slate-700 text-white text-xs font-bold focus:outline-none focus:border-[#FFD21F]"
            >
              {devices.map((dev, idx) => (
                <option key={dev.deviceId || idx} value={dev.deviceId}>
                  {dev.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => (isLive ? stopCamera() : startCamera(selectedDeviceId))}
            disabled={starting}
            className={`px-5 py-3 rounded-2xl font-extrabold text-xs flex items-center gap-2 shadow-md transition-all active:scale-95 disabled:opacity-50 ${
              isLive
                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                : 'bg-[#FFD21F] hover:bg-[#E5B800] text-[#171717]'
            }`}
          >
            {starting ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : isLive ? (
              <VideoOff className="w-4 h-4" />
            ) : (
              <Video className="w-4 h-4" />
            )}
            {starting ? 'Starting...' : isLive ? 'Stop Camera' : 'Start Camera'}
          </button>
        </div>
      </div>

      {/* Inline Error Alert */}
      {error && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-medium flex items-start gap-3 shadow-xs">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-extrabold text-amber-950">Camera Unavailable</p>
            <p className="mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {/* Main Live Video Card */}
      <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center text-[#171717]">
              <Camera className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-extrabold text-sm text-[#171717]">Primary Bay Camera Stream</h3>
              <p className="text-[11px] text-slate-500 font-medium">
                {devices.find((d) => d.deviceId === selectedDeviceId)?.label ||
                  (isLive ? 'Active Video Input' : 'Camera Disconnected')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-bold">
            <span
              className={`px-3 py-1 rounded-full border flex items-center gap-1.5 ${
                isLive
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-slate-100 border-slate-200 text-slate-600'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              {isLive ? 'Stream Active' : 'Stream Off'}
            </span>
          </div>
        </div>

        <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 aspect-video flex items-center justify-center">
          {isLive ? (
            <>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              <div className="absolute top-4 left-4 px-3 py-1 rounded-full bg-slate-950/80 backdrop-blur-xs border border-slate-700 text-white text-[11px] font-extrabold flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                LIVE
              </div>
            </>
          ) : (
            <div className="text-center px-6 py-12 space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-slate-400">
                <VideoOff className="w-7 h-7" />
              </div>
              <p className="text-sm font-extrabold text-slate-200">
                Surveillance Camera Paused
              </p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Click <span className="text-[#FFD21F] font-bold">Start Camera</span> above to activate the live webcam feed. Switching tabs automatically releases the camera hardware.
              </p>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium pt-1">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Hardware tracks are automatically released when navigating away.
          </span>
          <span className="font-mono">
            {devices.length} video {devices.length === 1 ? 'device' : 'devices'} detected
          </span>
        </div>
      </div>
    </div>
  );
}
