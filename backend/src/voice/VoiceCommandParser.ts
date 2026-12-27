import type { ParsedVoiceCommand } from "./types.js";

const WHISPER_HALLUCINATION_PATTERNS: readonly RegExp[] = [
  /^altyaz[ıi](?:\s|$)/,
  /^izledi[gğ]iniz i[cç]in te[sş]ekk[uü]r/,
  /^abone ol/,
  /^be[gğ]enmeyi unutma/,
  /^thank you(?:\s|$)/,
  /^thanks for watching(?:\s|$)/,
  /^subtitles?(?:\s|$)/,
  /^you$/,
  /^mbc(?:\s|$)/,
  /^m[uü]zik$/,
  /^alk[ıi][sş]$/,
  /^sessizlik$/,
  /^g[uü]l[uü][sş]me$/,
  /^g[uü]lme$/,
  /^music$/,
  /^applause$/,
  /^laughter$/,
  /^ho[sş][cç]a kal[ıi]n$/,
  /^g[oö]r[uü][sş][uü]r[uü]z$/,
  /^sa[gğ]\s*ol$/,
  /^eyvallah$/,
  /^te[sş]ekk[uü]r(?:ler| ederim)?$/,
];

const NON_SONG_SINGLE_WORDS = new Set([
  "evet",
  "hayır",
  "tamam",
  "aynen",
  "olur",
  "peki",
  "yok",
  "hm",
  "hmm",
  "hı",
  "ee",
  "aa",
  "of",
  "ah",
  "oh",
  "müzik",
  "alkış",
  "sessizlik",
  "selam",
  "merhaba",
  "naber",
  "kanka",
  "abi",
  "oyun",
  "ne",
  "ya",
  "ve",
  "de",
  "da",
  "bi",
  "bir",
  "ok",
  "okay",
  "yes",
  "no",
  "yeah",
  "bye",
  "hello",
  "hey",
]);

function isBracketedNoiseOnly(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return true;
  // Strip bracketed/parenthesized Whisper non-speech tags like [Müzik], (Alkış), ♪
  const stripped = trimmed
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[♪♫♫♬♩]+/g, " ")
    .trim();
  return stripped.length === 0;
}

const BUILTIN_WAKE_PREFIXES: readonly string[] = [
  "hey batman",
  "ey batman",
  "hey betmen",
  "ey betmen",
  "batman",
  "betmen",
  "hey jarvis",
  "ey jarvis",
  "hey carvis",
  "ey carvis",
  "jarvis",
  "carvis",
];

const TURKISH_UPPER_WORDS = new Set([
  "KIS",
  "SIRAYA",
  "SIRADAKI",
  "SIRADAKİ",
  "KARISTIR",
  "KARIŞTIR",
  "SARKIYI",
  "ŞARKIYI",
  "SARKI",
  "ŞARKI",
  "TATLISES",
  "TATLISES'TEN",
  "TATLISES'IN",
  "YILMAZ",
  "YILDIZ",
  "KILIC",
  "KILIÇ",
]);

function normalizeTurkish(input: string): string {
  const nfc = input.normalize("NFC");
  // Lowercase per token: preserve English uppercase "I" -> "i" while honoring Turkish "İ" -> "i"
  // and Turkish words containing "I" -> "ı"
  const lowered = nfc
    .replace(/[.,!?;:"“”()[\]{}…]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => {
      const upper = token.toUpperCase();
      if (TURKISH_UPPER_WORDS.has(upper) || /[İÇĞÖŞÜçğıöşü]/.test(token)) {
        // Apply Turkish lowering only when token has Turkish diacritics or is a known Turkish I-word
        // (Avoid converting English "JARVIS" / "FEIN" just because "ÇAL" appeared later in the sentence!)
        if (/[İÇĞÖŞÜçğıöşü]/.test(token) || TURKISH_UPPER_WORDS.has(upper)) {
          return token.toLocaleLowerCase("tr-TR");
        }
      }
      return token.replace(/İ/g, "i").toLowerCase();
    })
    .join(" ");
  return lowered.replace(/\s+/g, " ").trim();
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripLeadingWakeWord(text: string, wakeWordLabel?: string): string {
  const candidates = new Set<string>(BUILTIN_WAKE_PREFIXES);
  if (wakeWordLabel) {
    const normalizedLabel = normalizeTurkish(wakeWordLabel);
    if (normalizedLabel) {
      candidates.add(normalizedLabel);
      const withoutHey = normalizedLabel.replace(/^(hey|ey)\s+/, "").trim();
      if (withoutHey) candidates.add(withoutHey);
    }
  }

  const ordered = Array.from(candidates).sort((a, b) => b.length - a.length);
  let current = text;
  let stripped = true;
  while (stripped) {
    stripped = false;
    for (const prefix of ordered) {
      const re = new RegExp(`^${escapeRegex(prefix)}(?:\\s+|$)`);
      if (re.test(current)) {
        current = current.replace(re, "").trim();
        stripped = true;
        break;
      }
    }
  }
  return current;
}

export function cleanSearchQuery(raw: string): string {
  const normalized = normalizeTurkish(raw);
  if (!normalized) return "";

  const tokens = normalized.split(" ");
  if (tokens.length <= 1) {
    return normalized.replace(/['’](?:den|dan|ten|tan)$/i, "").trim();
  }

  const cleaned = tokens.map((token, idx) => {
    const hasTrailingWords = idx < tokens.length - 1;
    if (!hasTrailingWords) return token;

    // Strip only explicit Turkish apostrophe ablatives on artist names (e.g. "ege'den", "ibrahim tatlıses'ten")
    // so English/Turkish words like "iron maiden", "golden hour", "kaptan amerika", "sultan süleyman" stay intact
    if (/['’](?:den|dan|ten|tan)$/.test(token)) {
      return token.replace(/['’](?:den|dan|ten|tan)$/, "");
    }

    return token;
  });

  return cleaned.filter(Boolean).join(" ").trim();
}

export function parseVoiceCommand(
  transcript: string,
  wakeWordLabel?: string
): ParsedVoiceCommand {
  if (isBracketedNoiseOnly(transcript)) {
    return { action: "none", reason: "hallucination" };
  }

  const normalizedRaw = normalizeTurkish(transcript);
  if (!normalizedRaw) {
    return { action: "none", reason: "empty" };
  }

  for (const pattern of WHISPER_HALLUCINATION_PATTERNS) {
    if (pattern.test(normalizedRaw)) {
      return { action: "none", reason: "hallucination" };
    }
  }

  const body = stripLeadingWakeWord(normalizedRaw, wakeWordLabel);
  if (!body) {
    return { action: "none", reason: "empty" };
  }

  for (const pattern of WHISPER_HALLUCINATION_PATTERNS) {
    if (pattern.test(body)) {
      return { action: "none", reason: "hallucination" };
    }
  }

  // Exact/anchored playback controls
  if (/^(?:şarkıyı\s+)?(?:geç|atla|sonraki(?:\s+şarkı)?|skip|next)$/.test(body)) {
    return { action: "skip" };
  }

  if (/^(?:önceki(?:\s+şarkı)?|geri(?:\s+dön)?|previous|prev)$/.test(body)) {
    return { action: "previous" };
  }

  if (/^(?:dur|durdur|beklet|pause|sus|müziği\s+durdur)$/.test(body)) {
    return { action: "pause" };
  }

  if (/^(?:devam(?:\s+et)?|başlat|müziği\s+başlat|resume)$/.test(body)) {
    return { action: "resume" };
  }

  if (/^(?:karıştır|kuyruğu\s+karıştır|listeyi\s+karıştır|shuffle)$/.test(body)) {
    return { action: "shuffle" };
  }

  // Volume commands
  const explicitVolume =
    /^(?:sesi|ses)\s+(?:yüzde\s+)?(\d{1,3})(?:\s*(?:%|yüzde))?(?:\s+yap)?$/.exec(body) ??
    /^(?:sesi|ses)\s+%(\d{1,3})(?:\s+yap)?$/.exec(body);
  if (explicitVolume && explicitVolume[1]) {
    const clamped = Math.max(0, Math.min(100, Number.parseInt(explicitVolume[1], 10)));
    return { action: "volume", mode: "set", value: clamped };
  }

  if (/^(?:sesi\s+(?:kapat|sıfırla)|sessize\s+al|mute)$/.test(body)) {
    return { action: "volume", mode: "set", value: 0 };
  }

  if (/^(?:sesi\s+(?:biraz\s+)?(?:k[ıi]s|azalt|düşür)|biraz\s+k[ıi]s)$/.test(body)) {
    return { action: "volume", mode: "delta", value: -15 };
  }

  if (/^(?:sesi\s+(?:biraz\s+)?(?:aç|yükselt|artır|arttır)|biraz\s+aç)$/.test(body)) {
    return { action: "volume", mode: "delta", value: 15 };
  }

  // Song intent matching (play_next -> queue -> play_now)
  const playNextMatch =
    /^(.+?)\s+(?:sıradaki\s+olarak\s+çal|sıradaki\s+çal|bundan\s+sonra\s+çal|sonraki\s+çal)$/.exec(
      body
    );
  if (playNextMatch && playNextMatch[1]) {
    const query = cleanSearchQuery(playNextMatch[1]);
    if (query) return { action: "play_next", query };
  }

  const queueMatch =
    /^(.+?)\s+(?:sıraya\s+ekle|kuyruğa\s+ekle|sıraya\s+at|kuyruğa\s+at|listeye\s+ekle|ekle)$/.exec(
      body
    );
  if (queueMatch && queueMatch[1]) {
    const query = cleanSearchQuery(queueMatch[1]);
    if (query) return { action: "queue", query };
  }

  const playNowMatch =
    /^(.+?)\s+(?:aç|çal|oynat|dinlet|başlat|play)$/.exec(body);
  if (playNowMatch && playNowMatch[1]) {
    const query = cleanSearchQuery(playNowMatch[1]);
    if (query) return { action: "play_now", query };
  }

  // Bare song/artist query defaults to play_now ONLY when it has >= 2 words
  // (Single bare words like "Evet", "Tamam", "Kanka" are far more likely to be Whisper hallucinations / ambient speech)
  const bareQuery = cleanSearchQuery(body);
  const words = bareQuery.split(" ").filter(Boolean);
  if (
    words.length >= 2 &&
    bareQuery.length >= 4 &&
    !words.every((w) => NON_SONG_SINGLE_WORDS.has(w))
  ) {
    return { action: "play_now", query: bareQuery };
  }

  return { action: "none", reason: words.length === 1 ? "hallucination" : "empty" };
}
