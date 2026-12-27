import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL } from "../socket";
import type {
  VoiceAssistantStatus,
  VoiceCommandResponse,
  VoiceConfigResponse,
} from "../types";
import type { VoiceEngine as VoiceEngineType } from "../voice/VoiceEngine";

const THRESHOLD_STORAGE_KEY = "muzik_voice_threshold_v2";
const DEVICE_STORAGE_KEY = "muzik_voice_device_id";

export interface AudioInputDeviceOption {
  deviceId: string;
  label: string;
}

function readStoredThreshold(): number {
  try {
    const raw = localStorage.getItem(THRESHOLD_STORAGE_KEY);
    if (!raw) return 0.65;
    const parsed = Number.parseFloat(raw);
    if (Number.isFinite(parsed) && parsed >= 0.3 && parsed <= 0.9) {
      return parsed;
    }
  } catch {
    // ignore storage access issues
  }
  return 0.65;
}

function readStoredDeviceId(): string {
  try {
    return localStorage.getItem(DEVICE_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function useVoiceAssistant(pin: string | null, nickname: string) {
  const [status, setStatus] = useState<VoiceAssistantStatus>("off");
  const [vadActive, setVadActive] = useState(false);
  const [config, setConfig] = useState<VoiceConfigResponse | null>(null);
  const [lastResult, setLastResult] = useState<VoiceCommandResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [threshold, setThresholdState] = useState<number>(readStoredThreshold);
  const [selectedDeviceId, setSelectedDeviceIdState] =
    useState<string>(readStoredDeviceId);
  const [devices, setDevices] = useState<AudioInputDeviceOption[]>([]);

  const engineRef = useRef<VoiceEngineType | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const levelBarRefs = useRef<Set<HTMLElement>>(new Set());
  const mountedRef = useRef(true);
  const toggleIntentRef = useRef(0);
  const activeIntentRef = useRef(false);
  const pinRef = useRef(pin);
  const nicknameRef = useRef(nickname);
  const thresholdRef = useRef(threshold);
  const deviceIdRef = useRef(selectedDeviceId);

  useEffect(() => {
    pinRef.current = pin;
    nicknameRef.current = nickname;
    if (pin && engineRef.current) {
      engineRef.current.updateIdentity(pin, nickname);
    }
  }, [pin, nickname]);

  useEffect(() => {
    thresholdRef.current = threshold;
  }, [threshold]);

  useEffect(() => {
    deviceIdRef.current = selectedDeviceId;
  }, [selectedDeviceId]);

  const showResultFlash = useCallback((res: VoiceCommandResponse) => {
    setLastResult(res);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      setLastResult(null);
      flashTimerRef.current = null;
    }, 3500);
  }, []);

  // Direct DOM transform update -> 0 React re-renders while speaking
  const applyMicLevel = useCallback((rms: number) => {
    const normalized = rms <= 0.0005 ? 0 : Math.min(1, Math.sqrt(rms / 0.14));
    const scale = `scaleX(${normalized.toFixed(3)})`;
    for (const el of levelBarRefs.current) {
      el.style.transform = scale;
    }
  }, []);

  const registerLevelBar = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    levelBarRefs.current.add(el);
    return () => {
      levelBarRefs.current.delete(el);
    };
  }, []);

  const stop = useCallback(async () => {
    toggleIntentRef.current++;
    activeIntentRef.current = false;
    const engine = engineRef.current;
    engineRef.current = null;
    setVadActive(false);
    applyMicLevel(0);
    if (engine) {
      await engine.stop();
    }
    setStatus("off");
  }, [applyMicLevel]);

  // Full teardown on unmount or logout (pin cleared)
  useEffect(() => {
    mountedRef.current = true;
    if (!pin) {
      toggleIntentRef.current++;
      activeIntentRef.current = false;
      if (engineRef.current) {
        const engine = engineRef.current;
        engineRef.current = null;
        void engine.stop();
      }
    }
    return () => {
      mountedRef.current = false;
      toggleIntentRef.current++;
      activeIntentRef.current = false;
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      const engine = engineRef.current;
      engineRef.current = null;
      if (engine) {
        void engine.stop();
      }
    };
  }, [pin]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list
        .filter((d) => d.kind === "audioinput")
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Mikrofon ${idx + 1}`,
        }));
      setDevices(inputs);
    } catch {
      // ignore permission errors until mic enabled
    }
  }, []);

  const fetchConfigLight = useCallback(async () => {
    const activePin = pinRef.current;
    if (!activePin) return;
    try {
      const res = await fetch(`${API_URL}/api/voice/config`, {
        headers: {
          "x-access-pin": activePin,
          "x-user-nickname": encodeURIComponent(nicknameRef.current || "Misafir"),
        },
      });
      if (res.ok) {
        const cfg = (await res.json()) as VoiceConfigResponse;
        setConfig(cfg);
      }
    } catch {
      // keep existing config on transient network error
    }
  }, []);

  const ensureEngine = useCallback(
    async (intentId: number): Promise<VoiceEngineType | null> => {
      const activePin = pinRef.current;
      if (!activePin || !mountedRef.current || intentId !== toggleIntentRef.current) {
        return null;
      }
      if (engineRef.current) return engineRef.current;

      // Lazy dynamic import: 0 KB of VoiceEngine / onnxruntime-web loaded while OFF
      const { VoiceEngine } = await import("../voice/VoiceEngine");
      // Abort if user toggled OFF, logged out, or unmounted while dynamic import was in flight
      if (!mountedRef.current || intentId !== toggleIntentRef.current || !pinRef.current) {
        return null;
      }

      const engine = new VoiceEngine({
        apiUrl: API_URL,
        pin: pinRef.current,
        nickname: nicknameRef.current,
        deviceId: deviceIdRef.current || undefined,
        threshold: thresholdRef.current,
        callbacks: {
          onStatusChange: (nextStatus) => {
            if (!mountedRef.current) return;
            setStatus(nextStatus);
            if (nextStatus === "off" || nextStatus === "error") {
              activeIntentRef.current = false;
              setVadActive(false);
            }
          },
          onResult: (res) => {
            if (!mountedRef.current) return;
            setError(null);
            showResultFlash(res);
          },
          onError: (msg) => {
            if (!mountedRef.current) return;
            setError(msg);
          },
          onConfigLoaded: (cfg) => {
            if (!mountedRef.current) return;
            setConfig(cfg);
          },
          onVadChange: (active) => {
            if (!mountedRef.current) return;
            setVadActive(active);
          },
          onLevelChange: (rms) => {
            if (!mountedRef.current) return;
            applyMicLevel(rms);
          },
        },
      });
      engineRef.current = engine;
      return engine;
    },
    [showResultFlash, applyMicLevel]
  );

  const toggle = useCallback(async () => {
    setError(null);
    if (activeIntentRef.current || (status !== "off" && status !== "error")) {
      await stop();
      return;
    }

    const myIntent = ++toggleIntentRef.current;
    activeIntentRef.current = true;
    setStatus("loading");

    const engine = await ensureEngine(myIntent);
    if (!engine || !mountedRef.current || myIntent !== toggleIntentRef.current) {
      return;
    }
    await engine.start();
    if (mountedRef.current && myIntent === toggleIntentRef.current) {
      void refreshDevices();
    }
  }, [status, stop, ensureEngine, refreshDevices]);

  const setThreshold = useCallback((next: number) => {
    const clamped = Math.max(0.3, Math.min(0.9, Number(next.toFixed(2))));
    setThresholdState(clamped);
    try {
      localStorage.setItem(THRESHOLD_STORAGE_KEY, String(clamped));
    } catch {
      // ignore
    }
    engineRef.current?.setThreshold(clamped);
  }, []);

  const setSelectedDeviceId = useCallback(
    async (deviceId: string) => {
      setSelectedDeviceIdState(deviceId);
      try {
        localStorage.setItem(DEVICE_STORAGE_KEY, deviceId);
      } catch {
        // ignore
      }
      if (engineRef.current) {
        engineRef.current.setDeviceId(deviceId || undefined);
        if (engineRef.current.isRunning()) {
          await engineRef.current.start();
        }
      }
    },
    []
  );

  const triggerManualTest = useCallback(async () => {
    setError(null);
    const myIntent = activeIntentRef.current
      ? toggleIntentRef.current
      : ++toggleIntentRef.current;
    const engine = await ensureEngine(myIntent);
    if (!engine || !mountedRef.current || myIntent !== toggleIntentRef.current) {
      return;
    }
    await engine.triggerManualCommand();
    // If engine wasn't armed before one-shot test, drop engine reference so OFF uses zero memory
    if (!engine.isRunning() && engineRef.current === engine) {
      engineRef.current = null;
    }
  }, [ensureEngine]);

  const clearError = useCallback(() => setError(null), []);

  return {
    status,
    vadActive,
    config,
    lastResult,
    error,
    threshold,
    selectedDeviceId,
    devices,
    toggle,
    stop,
    setThreshold,
    setSelectedDeviceId,
    refreshDevices,
    fetchConfigLight,
    triggerManualTest,
    clearError,
    registerLevelBar,
  };
}
