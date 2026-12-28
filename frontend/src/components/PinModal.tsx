import { useState, type FormEvent } from "react";
import { Lock, ArrowRight, AlertCircle, User } from "lucide-react";

interface PinModalProps {
  initialNickname?: string;
  onSuccess: (pin: string, nickname: string) => void;
  error?: string | null;
}

export function PinModal({
  initialNickname = "",
  onSuccess,
  error,
}: PinModalProps) {
  const [pin, setPin] = useState("");
  const [nickname, setNickname] = useState(initialNickname);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleanPin = pin.trim();
    if (!cleanPin) {
      setLocalError("Lütfen bir PIN girin");
      return;
    }
    setSubmitting(true);
    setLocalError(null);
    onSuccess(cleanPin, nickname.trim() || "Misafir");
    setSubmitting(false);
  };

  const displayError = error || localError;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#060608] overflow-hidden">
      {/* Ambient studio radial glow */}
      <div
        className="pointer-events-none absolute w-[520px] h-[520px] rounded-full blur-[140px] opacity-30 animate-aurora-a"
        style={{
          background:
            "radial-gradient(circle, rgba(225, 29, 72, 0.7) 0%, rgba(124, 58, 237, 0.35) 50%, transparent 75%)",
        }}
      />
      <div className="w-full max-w-md relative z-10 bg-[#0E0E12]/95 backdrop-blur-2xl border border-white/[0.1] rounded-3xl p-6 sm:p-8 shadow-[0_32px_90px_rgba(0,0,0,0.85)] animate-modal-pop">
        <div className="flex flex-col items-center text-center mb-7">
          <img
            src="/Ikarus_Logo.webp"
            alt="ikarusgg"
            className="w-16 h-16 rounded-2xl object-cover mb-4 shadow-xl border border-white/15"
          />
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#F5F4F0]">
            TARmusic
          </h2>
          <p className="text-sm text-neutral-400 mt-1">
            Müzik odasına katılmak için erişim PIN kodunu girin
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-neutral-300 mb-1.5">
              Takma adın (isteğe bağlı)
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-neutral-500">
                <User className="w-4 h-4" />
              </div>
              <input
                type="text"
                maxLength={24}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="Örn: Ahmet"
                className="w-full bg-[#16161C] border border-white/10 rounded-xl py-3 pl-10 pr-4 text-white text-sm placeholder:text-neutral-600 focus:outline-none focus:border-rose-500/60 focus:ring-1 focus:ring-rose-500/50 transition-colors"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-neutral-300 mb-1.5">
              Erişim PIN kodu
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-neutral-500">
                <Lock className="w-4 h-4" />
              </div>
              <input
                type="password"
                inputMode="numeric"
                autoFocus
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value);
                  if (displayError) setLocalError(null);
                }}
                placeholder="••••"
                className="w-full bg-[#16161C] border border-white/10 rounded-xl py-3 pl-10 pr-4 text-white text-base tracking-widest placeholder:text-neutral-600 placeholder:tracking-normal focus:outline-none focus:border-rose-500/60 focus:ring-1 focus:ring-rose-500/50 transition-colors"
              />
            </div>
          </div>

          {displayError && (
            <div className="flex items-center gap-2 p-3 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl animate-view-enter">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{displayError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !pin.trim()}
            className="w-full flex items-center justify-center gap-2 bg-[#F5F4F0] text-[#060608] font-semibold py-3 px-4 rounded-xl hover:bg-neutral-200 active:scale-[0.99] disabled:opacity-40 disabled:hover:bg-[#F5F4F0] disabled:active:scale-100 transition-all cursor-pointer"
          >
            <span>{submitting ? "Bağlanıyor..." : "Odaya Gir"}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-neutral-500">
          Oturum PIN&apos;i bu tarayıcıda yerel olarak saklanır.
        </p>
      </div>
    </div>
  );
}
