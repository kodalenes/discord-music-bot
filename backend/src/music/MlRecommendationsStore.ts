import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PersonalizedTrackRecommendation } from "../types.js";
import { normalizeMetaKey } from "./StatsStore.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, "../../data");
const FILE_PATH = path.join(DATA_DIR, "ml-recommendations.json");

interface RawMlTrack {
  id?: string;
  title?: string;
  artist?: string;
  duration?: number;
  thumbnail?: string;
  uri?: string;
  score?: number;
  reason?: string;
}

interface RawMlFile {
  generatedAt?: number;
  model?: string;
  tracks?: RawMlTrack[];
}

export interface MlRecommendationsOptions {
  excludedIds: Set<string>;
  excludedMeta: Set<string>;
  recentIds?: Set<string>;
  limit?: number;
  shuffle?: boolean;
}

function primaryArtistKey(artist: string): string {
  return artist
    .replace(/\s*-\s*Topic$/i, "")
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b/i)[0]
    .trim()
    .toLowerCase();
}

export class MlRecommendationsStore {
  private tracks: PersonalizedTrackRecommendation[] = [];
  private model = "";
  private generatedAt = 0;
  private lastMtimeMs = 0;

  constructor() {
    this.reloadIfNeeded();
  }

  private reloadIfNeeded(): void {
    try {
      if (!fs.existsSync(FILE_PATH)) {
        this.tracks = [];
        this.model = "";
        this.generatedAt = 0;
        this.lastMtimeMs = 0;
        return;
      }

      const stat = fs.statSync(FILE_PATH);
      if (stat.mtimeMs === this.lastMtimeMs && this.tracks.length > 0) {
        return;
      }

      const raw = fs.readFileSync(FILE_PATH, "utf-8");
      const parsed = JSON.parse(raw) as RawMlFile;
      const list = Array.isArray(parsed.tracks) ? parsed.tracks : [];

      this.tracks = list
        .filter(
          (t): t is Required<Pick<RawMlTrack, "id" | "title" | "artist" | "uri">> & RawMlTrack =>
            Boolean(t.id && t.title && t.artist && t.uri)
        )
        .map((t) => ({
          id: t.id,
          title: t.title,
          artist: t.artist,
          duration: typeof t.duration === "number" ? t.duration : 0,
          thumbnail: t.thumbnail || `https://i.ytimg.com/vi/${t.id}/hqdefault.jpg`,
          uri: t.uri,
          score: typeof t.score === "number" ? t.score : 0,
          reason: t.reason || "CLAP Ses Analizi",
        }))
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

      this.model = typeof parsed.model === "string" ? parsed.model : "";
      this.generatedAt = typeof parsed.generatedAt === "number" ? parsed.generatedAt : 0;
      this.lastMtimeMs = stat.mtimeMs;
    } catch (err) {
      console.error("[MlRecommendationsStore] Failed to load ml-recommendations.json:", err);
      this.tracks = [];
    }
  }

  public getMetadata(): { model: string; generatedAt: number; count: number } {
    this.reloadIfNeeded();
    return {
      model: this.model,
      generatedAt: this.generatedAt,
      count: this.tracks.length,
    };
  }

  public getRecommendations(
    options: MlRecommendationsOptions
  ): PersonalizedTrackRecommendation[] {
    this.reloadIfNeeded();
    if (this.tracks.length === 0) return [];

    const limit = options.limit ?? 6;
    const recentIds = options.recentIds ?? new Set<string>();
    const artistCounts = new Map<string, number>();

    const eligible = this.tracks.filter(
      (t) =>
        !options.excludedIds.has(t.id) &&
        !options.excludedMeta.has(normalizeMetaKey(t.title, t.artist))
    );

    // Split into unseen vs recently shown so "Yenile" rotates cleanly through all 100 tracks
    const fresh = eligible.filter((t) => !recentIds.has(t.id));
    const shown = eligible.filter((t) => recentIds.has(t.id));

    const pickFrom = (pool: PersonalizedTrackRecommendation[], out: PersonalizedTrackRecommendation[]) => {
      // On refresh, mildly shuffle top slice so high-scored tracks still lead while rotating
      const ordered = [...pool];
      if (options.shuffle && ordered.length > 1) {
        const headSize = Math.min(ordered.length, 24);
        for (let i = headSize - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
        }
      }

      for (const track of ordered) {
        if (out.length >= limit) break;
        const aKey = primaryArtistKey(track.artist);
        const count = artistCounts.get(aKey) ?? 0;
        if (count >= 2) continue;
        artistCounts.set(aKey, count + 1);
        out.push(track);
      }
    };

    const result: PersonalizedTrackRecommendation[] = [];
    pickFrom(fresh, result);
    if (result.length < limit) {
      pickFrom(shown, result);
    }

    return result;
  }
}
