import { TablePlay } from '@poker33568/shared';

const STORAGE_KEY = 'poker33568_voice_enabled';
const audioCache = new Map<string, HTMLAudioElement>();
let currentAudio: HTMLAudioElement | null = null;
let unlocked = false;

export function isVoiceEnabled(): boolean {
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw === null ? true : raw === '1';
}

export function setVoiceEnabled(enabled: boolean): void {
  localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
  if (!enabled && currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
  }
}

/** Call on first user tap to satisfy mobile / WeChat autoplay policies */
export function unlockAudio(): void {
  if (unlocked) return;
  unlocked = true;
  try {
    const a = new Audio('/voice/pass.mp3');
    a.volume = 0;
    const p = a.play();
    if (p) {
      p.then(() => {
        a.pause();
        a.currentTime = 0;
      }).catch(() => {});
    }
  } catch {
    // ignore
  }
}

export function playVoiceKey(key: string): void {
  if (!isVoiceEnabled()) return;
  try {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.currentTime = 0;
    }
    let audio = audioCache.get(key);
    if (!audio) {
      audio = new Audio(`/voice/${key}.mp3`);
      audio.preload = 'auto';
      audioCache.set(key, audio);
    }
    audio.volume = 1;
    audio.currentTime = 0;
    currentAudio = audio;
    const p = audio.play();
    if (p) p.catch(() => {});
  } catch {
    // ignore autoplay errors before first interaction
  }
}

export function getVoiceKeyForPlay(play: TablePlay): string | null {
  if (play.interceptKind === 'CHA') return 'cha';
  if (play.interceptKind === 'DIAN') return 'dian';

  const { type, cards } = play.combo;
  if (type === 'SINGLE' && cards[0]) return `single_${cards[0].rank}`;
  if (type === 'PAIR' && cards[0]) return `pair_${cards[0].rank}`;
  if (type === 'TRIPLE' && cards[0]) return `triple_${cards[0].rank}`;
  if (type === 'STRAIGHT') return 'straight';
  if (type === 'DOUBLE_STRAIGHT') return 'double_straight';
  if (type === 'BOMB') return 'bomb';
  if (type === 'JOKER_BOMB') return 'joker_bomb';
  if (type === 'FOUR_ONE_FOUR') return '414';
  if (type === 'THREE_THREE_FIVE_SIX_EIGHT') return '33568';
  return null;
}

export function playVoiceForTablePlay(play: TablePlay): void {
  const key = getVoiceKeyForPlay(play);
  if (key) playVoiceKey(key);
}
