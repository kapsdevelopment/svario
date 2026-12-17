import type { SurveyFreeTextResult, WordCloudMode } from '../../domain/surveys/survey';

export type FreeTextWordCloudItem = {
  word: string;
  count: number;
  weight: 1 | 2 | 3 | 4 | 5;
  tone: 1 | 2 | 3 | 4 | 5;
};

const defaultMaxWords = 36;
const minimumWordLength = 3;
const stopWords = new Set([
  'alle',
  'alt',
  'andre',
  'at',
  'av',
  'bare',
  'ble',
  'bli',
  'blir',
  'blei',
  'da',
  'de',
  'deg',
  'dei',
  'den',
  'denne',
  'der',
  'dere',
  'det',
  'dette',
  'din',
  'dine',
  'disse',
  'du',
  'eg',
  'ein',
  'eit',
  'eller',
  'en',
  'enn',
  'er',
  'et',
  'ett',
  'etter',
  'for',
  'fordi',
  'fra',
  'få',
  'fekk',
  'fikk',
  'gjennom',
  'ha',
  'hadde',
  'han',
  'har',
  'hele',
  'her',
  'hos',
  'hun',
  'hva',
  'hvem',
  'hver',
  'hvor',
  'hvis',
  'i',
  'ikke',
  'ingen',
  'inn',
  'ja',
  'jeg',
  'kan',
  'kanskje',
  'kom',
  'kommer',
  'kun',
  'kunne',
  'kva',
  'kvar',
  'kven',
  'man',
  'med',
  'meg',
  'meget',
  'men',
  'mer',
  'meir',
  'mi',
  'min',
  'mine',
  'mot',
  'mye',
  'mykje',
  'må',
  'ned',
  'nei',
  'noe',
  'noen',
  'nok',
  'nokon',
  'noko',
  'nå',
  'når',
  'og',
  'også',
  'om',
  'opp',
  'oss',
  'over',
  'på',
  'samme',
  'seg',
  'selv',
  'si',
  'sia',
  'siden',
  'sin',
  'sine',
  'sitt',
  'skal',
  'skulle',
  'slik',
  'som',
  'så',
  'til',
  'ut',
  'var',
  'ved',
  'vel',
  'vi',
  'vil',
  'ville',
  'vår',
  'våre',
  'vårt',
  'å',
]);

export function buildFreeTextWordCloud(
  results: SurveyFreeTextResult[],
  mode: WordCloudMode = 'answers',
  maxWords = defaultMaxWords,
): FreeTextWordCloudItem[] {
  return buildWordCloud(results, mode, (text) => tokenize(text).filter(isRelevantWord), maxWords);
}

// A repeated word from one phone should only contribute once to its size.
export function liveAnswerWords(text: string) {
  const words = tokenize(text).filter((word) => /\p{L}/u.test(word));
  return new Set(words.filter((word) =>
    word.length >= 2 && (words.length === 1 || !stopWords.has(word)),
  ));
}

export function buildLiveWordCloud(results: { text: string }[], mode: WordCloudMode = 'answers') {
  return buildWordCloud(results, mode, liveAnswerWords, defaultMaxWords);
}

function buildWordCloud(
  results: { text: string }[],
  mode: WordCloudMode,
  getWords: (text: string) => Iterable<string>,
  maxWords: number,
): FreeTextWordCloudItem[] {
  const entries = new Map<string, { word: string; count: number }>();

  for (const { text } of results) {
    const labels = mode === 'answers'
      ? [text.normalize('NFKC').trim().replace(/\s+/gu, ' ')]
      : getWords(text);
    for (const word of labels) {
      if (!word) continue;
      // Count equivalent answers together but keep the first spelling for display.
      const key = mode === 'answers' ? word.toLocaleLowerCase('nb-NO') : word;
      const entry = entries.get(key);
      if (entry) entry.count += 1;
      else entries.set(key, { word, count: 1 });
    }
  }

  const sortedWords = [...entries.values()]
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word, 'nb-NO'))
    .slice(0, maxWords);

  const counts = sortedWords.map(({ count }) => count);
  const minCount = Math.min(...counts);
  const maxCount = Math.max(...counts);

  return sortedWords.map(({ word, count }, index) => ({
    word,
    count,
    weight: getWordWeight(count, minCount, maxCount),
    tone: getWordTone(word, index),
  }));
}

export function cloudCountLabel(count: number, mode: WordCloudMode) {
  if (mode === 'words') return `${count} ord`;
  return count === 1 ? '1 unikt svar' : `${count} unike svar`;
}

// Wrap after grouping so visually similar long answers still count separately.
// All 140 characters of a live answer fit. Longer survey comments stay in the list.
export function wordCloudLines(label: string, fontSize: number) {
  const remaining = Array.from(label);
  const lines: string[] = [];
  while (remaining.length > 48 && lines.length < 3) {
    const boundary = remaining.lastIndexOf(' ', 48);
    const end = boundary >= 32 ? boundary : 48;
    lines.push(remaining.splice(0, end).join('').trimEnd());
    if (remaining[0] === ' ') remaining.shift();
  }
  lines.push(remaining.length > 48 ? remaining.slice(0, 47).join('') + '…' : remaining.join(''));
  return lines.map((text, index) => ({
    text,
    width: Array.from(text).length * fontSize * 0.56,
    y: (index - (lines.length - 1) / 2) * fontSize * 1.15,
  }));
}

function tokenize(text: string) {
  return (
    text
      .normalize('NFKC')
      .toLocaleLowerCase('nb-NO')
      .match(/[\p{L}\p{N}]+(?:[-'][\p{L}\p{N}]+)*/gu) ?? []
  )
    .map((word) => word.replace(/^[-']+|[-']+$/g, ''));
}

function isRelevantWord(word: string) {
  return (
    word.length >= minimumWordLength &&
    !/^\d+$/.test(word) &&
    !stopWords.has(word)
  );
}

function getWordWeight(
  count: number,
  minCount: number,
  maxCount: number,
): FreeTextWordCloudItem['weight'] {
  if (!Number.isFinite(minCount) || !Number.isFinite(maxCount)) {
    return 3;
  }

  if (minCount === maxCount) {
    return 3;
  }

  const normalizedWeight = (count - minCount) / (maxCount - minCount);
  return Math.round(1 + normalizedWeight * 4) as FreeTextWordCloudItem['weight'];
}

function getWordTone(
  word: string,
  index: number,
): FreeTextWordCloudItem['tone'] {
  const tone = [...word].reduce(
    (sum, character) => sum + character.charCodeAt(0),
    index,
  );

  return ((tone % 5) + 1) as FreeTextWordCloudItem['tone'];
}
