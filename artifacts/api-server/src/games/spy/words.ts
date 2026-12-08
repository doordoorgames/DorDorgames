import { readSpyWords } from "./firebase-rooms.js";

const builtIn: Record<"en" | "ar", [string, string][]> = {
    en:[["Beach","Desert"],["Hospital","Pharmacy"],["School","Library"],["Airport","Train Station"],["Restaurant","Café"],["Cinema","Theater"],["Museum","Gallery"],["Football","Basketball"]],
    ar:[["الشاطئ","الصحراء"],["المستشفى","الصيدلية"],["المدرسة","المكتبة"],["المطار","محطة القطار"],["المطعم","المقهى"],["السينما","المسرح"],["المتحف","المعرض"],["كرة القدم","كرة السلة"]]
  };

export async function chooseSpyWords(language: string, previous?: string): Promise<[string, string]> {
  const lang = language === "en" ? "en" : "ar";
  const pairs: [string, string][] = [];
  try {
    const configured = await readSpyWords();
    if (configured && typeof configured === "object") {
      for (const item of Object.values(configured)) {
        if (!item || typeof item !== "object") continue;
        const a = Array.isArray(item) ? item[0] : item[lang + "Word1"] ?? item.word1 ?? item.first;
        const b = Array.isArray(item) ? item[1] : item[lang + "Word2"] ?? item.word2 ?? item.second;
        if (typeof a === "string" && typeof b === "string" && a && b) pairs.push([a, b]);
      }
    }
  } catch {
    // Preserve the existing built-in fallback when the word bank is unavailable.
  }
  const choices = pairs.length ? pairs : builtIn[lang];
  const alternatives = choices.filter(([word]) => word !== previous);
  const pool = alternatives.length ? alternatives : choices;
  return pool[Math.floor(Math.random() * pool.length)];
}
