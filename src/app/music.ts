// Background music: the two pieces in public/music/, one after the other, round and round. It starts with the app:
// Tauri's WebView2 plays media without waiting for a gesture. A plain browser may refuse, and then it starts at the
// first click or key. The menu's 音乐 switch mutes it; main.ts remembers the choice. It rests while the window is hidden.

const TRACKS = ['music/go-board-serenity.mp3', 'music/ting-quan-guan-shi.mp3'];
const VOLUME = 0.3;   // the pieces are mastered near -16 LUFS: this lays them about 10 dB under, a bed for study

export class Music {
  private readonly audio = new Audio();
  private i = 0;
  private resume = false;
  private readonly gesture = () => this.start();

  constructor(private on: boolean) {
    this.audio.volume = VOLUME;
    this.audio.preload = 'none';
    this.audio.addEventListener('ended', () => {
      this.i = (this.i + 1) % TRACKS.length;
      this.audio.src = TRACKS[this.i];
      this.start();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { this.resume = !this.audio.paused; this.audio.pause(); }
      else if (this.resume) this.start();
    });
    this.start();
  }

  set(on: boolean): void {
    this.on = on;
    if (on) this.start();
    else { this.audio.pause(); this.wait(false); }
  }

  private start(): void {
    if (!this.on || document.hidden) return;
    if (!this.audio.src) this.audio.src = TRACKS[this.i];
    this.audio.play().then(() => this.wait(false), () => this.wait(true));
  }

  /** While playing is refused, try again at each click or key. */
  private wait(on: boolean): void {
    for (const t of ['pointerup', 'keydown']) {
      if (on) addEventListener(t, this.gesture, true);
      else removeEventListener(t, this.gesture, true);
    }
  }
}
