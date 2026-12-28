import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { StatsStore } from "./StatsStore.js";
import type { DislikedTrack, QueueTrack } from "../types.js";

const tempFiles: string[] = [];

function createTempStore(): StatsStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarmusic-stats-test-"));
  const filePath = path.join(dir, "stats.json");
  tempFiles.push(dir);
  return new StatsStore(filePath);
}

function makeTrack(
  id: string,
  title: string,
  artist: string,
  duration = 180,
  uri = `https://www.youtube.com/watch?v=${id}`
): QueueTrack {
  return {
    id,
    encoded: "enc",
    title,
    artist,
    duration,
    thumbnail: `https://img.youtube.com/vi/${id}/hqdefault.jpg`,
    uri,
    requester: "TestUser",
  };
}

function playTimes(store: StatsStore, track: QueueTrack, count: number): void {
  for (let i = 0; i < count; i++) {
    store.recordPlay(track);
  }
}

afterEach(() => {
  while (tempFiles.length > 0) {
    const dir = tempFiles.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("StatsStore.getAutoPlaylist", () => {
  it("defaults to strictly more than 3 plays (minPlays = 4)", () => {
    const store = createTempStore();
    playTimes(store, makeTrack("v1", "One Play", "Artist A"), 1);
    playTimes(store, makeTrack("v2", "Two Plays", "Artist A"), 2);
    playTimes(store, makeTrack("v3", "Three Plays", "Artist A"), 3);
    playTimes(store, makeTrack("v4", "Four Plays", "Artist B", 200), 4);
    playTimes(store, makeTrack("v5", "Five Plays", "Artist B", 150), 5);

    const playlist = store.getAutoPlaylist();

    assert.equal(playlist.id, "auto:frequently-played");
    assert.equal(playlist.minPlays, 4);
    assert.equal(playlist.tracks.length, 2);
    assert.equal(playlist.totalDurationSeconds, 350);

    const ids = new Set(playlist.tracks.map((t) => t.id));
    assert.deepEqual(ids, new Set(["v4", "v5"]));
    assert.match(playlist.description, /3'ten fazla/);
  });

  it("excludes dismissed tracks, disliked tracks, and tracks without URI", () => {
    const store = createTempStore();
    const kept = makeTrack("kept1", "Kept Song", "Artist A");
    const dismissed = makeTrack("dism1", "Dismissed Song", "Artist B");
    const disliked = makeTrack("disl1", "Disliked Song", "Artist C");
    const noUri = makeTrack("nouri", "No URI Song", "Artist D", 120, "");

    playTimes(store, kept, 5);
    playTimes(store, dismissed, 6);
    playTimes(store, disliked, 7);
    playTimes(store, noUri, 8);

    store.dismissTrack(dismissed);

    const dislikedList: DislikedTrack[] = [
      {
        id: "yt:disl1",
        title: disliked.title,
        artist: disliked.artist,
        thumbnail: disliked.thumbnail,
        uri: disliked.uri,
        duration: disliked.duration,
        dislikedAt: Date.now(),
      },
    ];

    const playlist = store.getAutoPlaylist({ dislikedTracks: dislikedList });
    assert.deepEqual(
      playlist.tracks.map((t) => t.id),
      ["kept1"]
    );
  });

  it("supports custom minPlays and falls back to 4 on invalid values", () => {
    const store = createTempStore();
    playTimes(store, makeTrack("t3", "Three", "Artist"), 3);
    playTimes(store, makeTrack("t4", "Four", "Artist"), 4);
    playTimes(store, makeTrack("t10", "Ten", "Artist"), 10);

    assert.equal(store.getAutoPlaylist({ minPlays: 3 }).tracks.length, 3);
    assert.equal(store.getAutoPlaylist({ minPlays: 10 }).tracks.length, 1);
    assert.equal(store.getAutoPlaylist({ minPlays: 0 }).minPlays, 4);
    assert.equal(store.getAutoPlaylist({ minPlays: 0 }).tracks.length, 2);
    assert.equal(store.getAutoPlaylist({ minPlays: Number.NaN }).minPlays, 4);
  });

  it("shuffles order randomly on each call", () => {
    const store = createTempStore();
    for (let i = 0; i < 20; i++) {
      playTimes(store, makeTrack(`trk${i}`, `Song ${i}`, "Artist"), 4);
    }

    const firstOrder = store.getAutoPlaylist().tracks.map((t) => t.id);
    const secondOrder = store.getAutoPlaylist().tracks.map((t) => t.id);

    assert.equal(firstOrder.length, 20);
    assert.equal(secondOrder.length, 20);
    assert.notDeepEqual(firstOrder, secondOrder);
  });
});
