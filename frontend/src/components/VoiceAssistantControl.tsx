import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Mic,
  MicOff,
  Radio,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import { useVoiceAssistant } from "../hooks/useVoiceAssistant";

interface VoiceAssistantControlProps {
  pin: string;
  nickname: string;
}

export function VoiceAssistantControl({
  pin,
  nickname,
}: VoiceAssistantControlProps) {
  const {
    status,
    vadActive,
    config,
    lastResult,
    error,
    threshold,
    selectedDeviceId,
    devices,
    toggle,
    setThreshold,
    setSelectedDeviceId,
    refreshDevices,
    fetchConfigLight,
    triggerManualTest,
    clearError,
    registerLevelBar,
  } = useVoiceAssistant(pin, nickname);

  const [isOpen, setIsOpen] = useState(false);
  const [showColabGuide, setShowColabGuide] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    void fetchConfigLight();
    void refreshDevices();

    const onMouseDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [isOpen, fetchConfigLight, refreshDevices]);

  const activeLabels =
    config?.wakeWordLabels && config.wakeWordLabels.length > 0
      ? config.wakeWordLabels
      : [config?.wakeWordLabel || "Batman"];
  const wakeLabel = activeLabels.join(" / ");
  const shortLabel =
    (activeLabels[0] || "Batman").replace(/^(hey|ey)\s+/i, "") || "Sesli";

  const isArmed =
    status === "listening" || status === "capturing" || status === "processing";

  const pillClasses =
    status === "capturing"
      ? "bg-rose-500/20 border-rose-400/60 text-rose-100 shadow-[0_0_20px_rgba(244,63,94,0.35)]"
      : status === "processing"
        ? "bg-amber-500/15 border-amber-400/40 text-amber-100"
        : status === "listening"
          ? "bg-emerald-500/12 border-emerald-400/35 text-emerald-100"
          : status === "error"
            ? "bg-rose-500/10 border-rose-500/35 text-rose-200"
            : "bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.09] text-neutral-300 hover:text-white";

  return (
    <div ref={containerRef} className="relative flex items-center shrink-0">
      <div
        className={`inline-flex items-center rounded-full border transition-all ${pillClasses}`}
      >
        <button
          type="button"
          data-testid="voice-toggle-btn"
          onClick={() => void toggle()}
          className="inline-flex items-center gap-1.5 pl-2.5 pr-2 py-1.5 text-xs font-semibold cursor-pointer btn-tactile"
          title={
            isArmed
              ? `Sesli kontrol açık (${wakeLabel}) — Kapatmak için tıkla`
              : "Sesli kontrolü aç (kapalıyken sıfır kaynak kullanır)"
          }
        >
          {status === "loading" || status === "processing" ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : isArmed ? (
            <span className="relative flex items-center justify-center">
              <Mic className="w-3.5 h-3.5 shrink-0" />
              <span
                className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ${
                  status === "capturing"
                    ? "bg-rose-400 animate-ping"
                    : vadActive
                      ? "bg-emerald-300 animate-pulse"
                      : "bg-emerald-400"
                }`}
              />
            </span>
          ) : (
            <MicOff className="w-3.5 h-3.5 shrink-0 opacity-75" />
          )}

          <span className="hidden sm:inline max-w-[96px] truncate">
            {status === "loading"
              ? "Yükleniyor..."
              : status === "capturing"
                ? "Dinliyorum..."
                : status === "processing"
                  ? "Açılıyor..."
                  : status === "listening"
                    ? shortLabel
                    : shortLabel}
          </span>
        </button>

        <button
          type="button"
          data-testid="voice-settings-btn"
          onClick={() => setIsOpen((prev) => !prev)}
          className="pr-2 pl-1 py-1.5 text-current opacity-70 hover:opacity-100 cursor-pointer border-l border-white/10"
          title="Sesli Kontrol Ayarları"
        >
          <Settings2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Razor-thin live mic level meter directly under pill (0 React re-renders, hidden when OFF) */}
      {isArmed && (
        <div
          className="pointer-events-none absolute left-2.5 right-2.5 -bottom-1.5 h-[3px] rounded-full bg-white/10 overflow-hidden"
          title="Canlı mikrofon ses seviyesi (çizgi: algılama eşiği)"
        >
          <div
            ref={registerLevelBar}
            className={`h-full w-full origin-left rounded-full transition-transform duration-75 ${
              status === "capturing"
                ? "bg-rose-400 shadow-[0_0_8px_rgba(244,63,94,0.8)]"
                : vadActive
                  ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.75)]"
                  : "bg-emerald-400/45"
            }`}
            style={{ transform: "scaleX(0)" }}
          />
          {/* VAD threshold marker (~0.022 RMS -> ~40% perceptual scale) */}
          <span
            className="absolute top-0 bottom-0 w-[1.5px] bg-white/55"
            style={{ left: "40%" }}
          />
        </div>
      )}

      {/* Silent visual command feedback flash (no TTS) */}
      {(lastResult || error) && !isOpen && (
        <div
          className={`absolute right-0 top-full mt-2 z-50 flex items-center gap-2 px-3 py-2 rounded-xl border text-xs shadow-2xl backdrop-blur-xl max-w-xs animate-modal-pop ${
            error || (lastResult && !lastResult.ok)
              ? "bg-[#181014]/95 border-rose-500/35 text-rose-200"
              : "bg-[#0F1613]/95 border-emerald-500/35 text-emerald-100"
          }`}
        >
          {error || (lastResult && !lastResult.ok) ? (
            <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          )}
          <span className="truncate">{error || lastResult?.message}</span>
          {error && (
            <button
              type="button"
              onClick={clearError}
              className="p-0.5 hover:text-white cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {/* Compact Voice Settings & Setup Popover */}
      {isOpen && (
        <div className="absolute right-0 top-full mt-2 w-80 max-w-[90vw] bg-[#101016]/98 backdrop-blur-2xl border border-white/12 rounded-2xl shadow-[0_24px_70px_rgba(0,0,0,0.85)] p-4 z-50 space-y-3.5 animate-modal-pop">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Radio
                className={`w-4 h-4 ${
                  isArmed ? "text-emerald-400" : "text-neutral-400"
                }`}
              />
              <div>
                <p className="text-xs font-bold text-[#F5F4F0]">
                  Sesli Komut ({wakeLabel})
                </p>
                <p className="text-[11px] text-neutral-400">
                  {status === "listening"
                    ? vadActive
                      ? "Konuşma algılandı — uyanma kelimesi taranıyor"
                      : "Beklemede (sessizlikte %0 ONNX yükü)"
                    : status === "capturing"
                      ? "Komut kaydediliyor..."
                      : status === "processing"
                        ? "Groq Whisper çözümlüyor..."
                        : "Kapalı (sıfır kaynak kullanımı)"}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {error && (
            <div className="p-2.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-[11px] text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
              <span className="flex-1">{error}</span>
            </div>
          )}

          {config?.missingCustomModel && (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-400/25 text-[11px] text-amber-100/90 space-y-1">
              <p className="font-semibold text-amber-200">
                Şu an hazır &quot;{config.wakeWordLabel}&quot; aktif
              </p>
              <p className="text-amber-100/75">
                &quot;{config.configuredWakeWordLabel}&quot; için{" "}
                <code className="font-mono text-amber-200">
                  backend/voice-models/{config.configuredKeywordFile}
                </code>{" "}
                dosyasını ekleyince otomatik geçer.
              </p>
            </div>
          )}

          {/* Microphone selector */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-neutral-400">
              Mikrofon
            </label>
            <select
              value={selectedDeviceId}
              onChange={(e) => void setSelectedDeviceId(e.target.value)}
              className="w-full bg-[#181822] text-[#F5F4F0] text-xs px-2.5 py-2 rounded-xl border border-white/10 focus:border-rose-500 focus:outline-none"
            >
              <option value="">Varsayılan Mikrofon</option>
              {devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>

            {isArmed && (
              <div className="space-y-1 pt-0.5">
                <div className="flex items-center justify-between text-[10px] text-neutral-400">
                  <span>Mikrofon Seviyesi</span>
                  <span className={vadActive ? "text-emerald-300 font-semibold" : ""}>
                    {status === "capturing"
                      ? "Kaydediyor"
                      : vadActive
                        ? "Ses algılandı"
                        : "Sessiz"}
                  </span>
                </div>
                <div className="relative h-2 rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    ref={registerLevelBar}
                    className={`h-full w-full origin-left rounded-full transition-transform duration-75 ${
                      status === "capturing"
                        ? "bg-gradient-to-r from-rose-500 to-rose-300"
                        : vadActive
                          ? "bg-gradient-to-r from-emerald-500 to-emerald-300"
                          : "bg-emerald-500/40"
                    }`}
                    style={{ transform: "scaleX(0)" }}
                  />
                  <span
                    className="absolute top-0 bottom-0 w-[1.5px] bg-white/60"
                    style={{ left: "40%" }}
                    title="Algılama eşiği"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Sensitivity slider */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-neutral-400 font-medium">
                Uyanma Eşiği (Düşük = Daha Hassas)
              </span>
              <span className="font-mono text-neutral-300">
                {threshold.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              min={0.3}
              max={0.9}
              step={0.05}
              value={threshold}
              onChange={(e) => setThreshold(Number.parseFloat(e.target.value))}
              className="w-full accent-rose-500 cursor-pointer"
            />
          </div>

          {/* Manual push-to-talk test */}
          <button
            type="button"
            disabled={status === "capturing" || status === "processing" || status === "loading"}
            onClick={() => void triggerManualTest()}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-50 border border-rose-500/35 text-xs font-semibold text-rose-100 cursor-pointer btn-tactile"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              {status === "capturing"
                ? "Şimdi konuş..."
                : "Bas-Konuş Test (Uyanmasız)"}
            </span>
          </button>

          {/* Supported commands cheat-sheet */}
          <div className="pt-2 border-t border-white/[0.08] space-y-1 text-[11px] text-neutral-400">
            <p className="font-semibold text-neutral-300">Örnek Komutlar:</p>
            <p>&bull; &quot;{wakeLabel}, Ege&apos;den Bici Bici aç&quot;</p>
            <p>&bull; &quot;{wakeLabel}, [şarkı] sıraya ekle / sıradaki çal&quot;</p>
            <p>&bull; &quot;{wakeLabel}, geç / önceki / dur / devam et / sesi kıs&quot;</p>
          </div>

          {/* Collapsible Turkish Setup / Colab Guide */}
          <div className="pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => setShowColabGuide((prev) => !prev)}
              className="w-full flex items-center justify-between text-[11px] font-semibold text-neutral-300 hover:text-white cursor-pointer"
            >
              <span>Kurulum &amp; Özel &quot;Hey Batman&quot; Rehberi</span>
              {showColabGuide ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>

            {showColabGuide && (
              <ol className="mt-2 space-y-1.5 text-[11px] text-neutral-400 list-decimal list-inside">
                <li>
                  Kök <code className="font-mono text-neutral-200">.env</code>{" "}
                  dosyasına ücretsiz{" "}
                  <code className="font-mono text-neutral-200">GROQ_API_KEY</code>{" "}
                  ekle (console.groq.com).
                </li>
                <li>
                  Temel modelleri indir:{" "}
                  <code className="font-mono text-neutral-200">
                    pnpm --dir backend run voice:download-models
                  </code>
                </li>
                <li>
                  Özel &quot;Hey Batman&quot; için ücretsiz{" "}
                  <code className="font-mono text-neutral-200">
                    openWakeWord
                  </code>{" "}
                  Google Colab notebook&apos;unda{" "}
                  <code className="font-mono text-neutral-200">
                    hey_batman.onnx
                  </code>{" "}
                  üretip{" "}
                  <code className="font-mono text-neutral-200">
                    backend/voice-models/
                  </code>{" "}
                  klasörüne bırak (deploy gerekmez).
                </li>
              </ol>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
