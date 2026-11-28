import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Disc3, Play, Sparkles } from "lucide-react";
import type { Track } from "../types";
import { normalizeTrackMatchKey } from "../utils";

type FeedbackKind = "queue" | "playNext" | "playNow";

interface FlyingParticle {
  id: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  kind: FeedbackKind;
  thumbnail?: string;
}

interface ActionFeedbackContextValue {
  triggerQueueFly: (
    sourceEl: HTMLElement | null,
    kind?: FeedbackKind,
    thumbnail?: string
  ) => void;
  registerQueueTarget: (el: HTMLElement | null) => void;
  queuePulseTick: number;
  currentTrack: Track | null;
  isPlaying: boolean;
  isTrackCurrent: (track: {
    uri?: string;
    title: string;
    artist: string;
  }) => boolean;
}

const ActionFeedbackContext = createContext<ActionFeedbackContextValue>({
  triggerQueueFly: () => {},
  registerQueueTarget: () => {},
  queuePulseTick: 0,
  currentTrack: null,
  isPlaying: false,
  isTrackCurrent: () => false,
});

export function useActionFeedback() {
  return useContext(ActionFeedbackContext);
}

export function ActionFeedbackProvider({
  children,
  currentTrack = null,
  isPlaying = false,
}: {
  children: ReactNode;
  currentTrack?: Track | null;
  isPlaying?: boolean;
}) {
  const [particles, setParticles] = useState<FlyingParticle[]>([]);
  const [queuePulseTick, setQueuePulseTick] = useState(0);
  const targetRefs = useRef<Set<HTMLElement>>(new Set());
  const nextIdRef = useRef(1);

  const currentMatchKey = currentTrack
    ? normalizeTrackMatchKey(currentTrack)
    : "";

  const isTrackCurrent = useCallback(
    (track: { uri?: string; title: string; artist: string }) => {
      if (!currentMatchKey) return false;
      return normalizeTrackMatchKey(track) === currentMatchKey;
    },
    [currentMatchKey]
  );

  const registerQueueTarget = useCallback((el: HTMLElement | null) => {
    if (el) {
      targetRefs.current.add(el);
    }
  }, []);

  const triggerQueueFly = useCallback(
    (
      sourceEl: HTMLElement | null,
      kind: FeedbackKind = "queue",
      thumbnail?: string
    ) => {
      setQueuePulseTick((prev) => prev + 1);

      let targetEl: HTMLElement | null = null;
      for (const candidate of targetRefs.current) {
        if (!candidate.isConnected) {
          targetRefs.current.delete(candidate);
          continue;
        }
        const r = candidate.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          targetEl = candidate;
          break;
        }
      }

      if (!sourceEl) return;
      const srcRect = sourceEl.getBoundingClientRect();
      const startX = srcRect.left + srcRect.width / 2;
      const startY = srcRect.top + srcRect.height / 2;

      const dstRect = targetEl?.getBoundingClientRect();
      const endX = dstRect
        ? dstRect.left + dstRect.width / 2
        : Math.max(80, window.innerWidth * 0.12);
      const endY = dstRect
        ? dstRect.top + dstRect.height / 2
        : Math.max(80, window.innerHeight * 0.22);

      const id = nextIdRef.current++;
      setParticles((prev) => [
        ...prev.slice(-6),
        { id, startX, startY, endX, endY, kind, thumbnail },
      ]);

      window.setTimeout(() => {
        setParticles((prev) => prev.filter((p) => p.id !== id));
      }, 720);
    },
    []
  );

  return (
    <ActionFeedbackContext.Provider
      value={{
        triggerQueueFly,
        registerQueueTarget,
        queuePulseTick,
        currentTrack,
        isPlaying,
        isTrackCurrent,
      }}
    >
      {children}

      {/* Flying Cover-Art Layer */}
      <div className="pointer-events-none fixed inset-0 z-[120] overflow-hidden">
        {particles.map((p) => (
          <FlyingCover key={p.id} particle={p} />
        ))}
      </div>
    </ActionFeedbackContext.Provider>
  );
}

function FlyingCover({ particle }: { particle: FlyingParticle }) {
  const refCallback = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) return;
      const dx = particle.endX - particle.startX;
      const dy = particle.endY - particle.startY;
      const midX = dx * 0.44;
      const midY = Math.min(dy * 0.35 - 52, -44);

      node.animate(
        [
          {
            transform: "translate3d(-50%, -50%, 0) scale(0.65) rotate(-10deg)",
            opacity: 0.95,
          },
          {
            transform: `translate3d(calc(-50% + ${midX}px), calc(-50% + ${midY}px), 0) scale(1.18) rotate(8deg)`,
            opacity: 1,
            offset: 0.42,
          },
          {
            transform: `translate3d(calc(-50% + ${dx}px), calc(-50% + ${dy}px), 0) scale(0.32) rotate(0deg)`,
            opacity: 0,
          },
        ],
        {
          duration: 660,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          fill: "forwards",
        }
      );
    },
    [particle]
  );

  const ringClass =
    particle.kind === "playNow"
      ? "border-rose-400 shadow-[0_0_26px_rgba(244,63,94,0.85)]"
      : particle.kind === "playNext"
        ? "border-sky-400 shadow-[0_0_26px_rgba(56,189,248,0.85)]"
        : "border-[#F5F4F0]/90 shadow-[0_0_26px_rgba(245,244,240,0.75)]";

  return (
    <div
      ref={refCallback}
      style={{ left: particle.startX, top: particle.startY }}
      className={`fixed w-12 h-12 rounded-xl overflow-hidden bg-[#121218] border-2 flex items-center justify-center ${ringClass}`}
    >
      {particle.thumbnail ? (
        <img
          src={particle.thumbnail}
          alt=""
          className="w-full h-full object-cover"
        />
      ) : particle.kind === "playNow" ? (
        <Play className="w-5 h-5 text-rose-400 fill-current" />
      ) : particle.kind === "playNext" ? (
        <Sparkles className="w-5 h-5 text-sky-400" />
      ) : (
        <Disc3 className="w-6 h-6 text-[#F5F4F0] animate-spin" />
      )}
    </div>
  );
}
