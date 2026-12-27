export type VoiceAction =
  | "play_now"
  | "queue"
  | "play_next"
  | "skip"
  | "previous"
  | "pause"
  | "resume"
  | "volume"
  | "shuffle"
  | "none";

export type ParsedVoiceCommand =
  | { action: "play_now" | "queue" | "play_next"; query: string }
  | { action: "skip" | "previous" | "pause" | "resume" | "shuffle" }
  | { action: "volume"; mode: "set" | "delta"; value: number }
  | { action: "none"; reason: "empty" | "hallucination" };

export interface VoiceModelAsset {
  filename: string;
  url: string;
  etag: string;
}

export interface VoiceConfigResponse {
  enabled: boolean;
  wakeWordReady: boolean;
  wakeWordLabel: string;
  wakeWordLabels?: string[];
  configuredWakeWordLabel: string;
  keywordModelFile: string;
  missingCustomModel: boolean;
  configuredKeywordFile: string;
  cooldownMs: number;
  models: {
    melspectrogram: VoiceModelAsset | null;
    embedding: VoiceModelAsset | null;
    keyword: VoiceModelAsset | null;
    keywords?: VoiceModelAsset[];
  };
}

export interface VoiceCommandTrackSummary {
  title: string;
  artist: string;
  thumbnail: string;
  uri: string;
}

export interface VoiceCommandResponse {
  ok: boolean;
  duplicate?: boolean;
  transcript: string;
  action: VoiceAction;
  track?: VoiceCommandTrackSummary;
  volume?: number;
  message: string;
}
