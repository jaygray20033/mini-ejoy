// Từ điển tiếng Anh: Free Dictionary API (https://dictionaryapi.dev/ - miễn phí, CC BY-SA 3.0 / Wiktionary, 0 KB gói cài).
export async function lookupEnglish(word) {
  const w = String(word || "").trim().toLowerCase();
  if (!w) return null;
  const r = await fetch("https://api.dictionaryapi.dev/api/v2/entries/en/" + encodeURIComponent(w));
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("dictionary " + r.status);
  const d = await r.json();
  const e = d[0];
  if (!e) return null;
  const ph = (e.phonetics || []).find((p) => p.audio) || (e.phonetics || [])[0] || {};
  return {
    word: e.word || w,
    lang: "en",
    phonetic: e.phonetic || ph.text || "",
    audio: ph.audio || "",
    meanings: (e.meanings || []).map((m) => ({
      pos: m.partOfSpeech || "",
      defs: (m.definitions || []).slice(0, 3).map((x) => ({
        definition: x.definition,
        example: x.example || "",
      })),
    })),
  };
}
