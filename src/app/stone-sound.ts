// Alternate recorded impacts so consecutive moves don't sound identical.
export class StoneSound {
  private readonly clips = [3, 1, 5, 2, 4].map(number => {
    const audio = new Audio(`sounds/stone${number}.wav`);
    audio.preload = 'auto';
    audio.volume = 0.45;
    return audio;
  });
  private index = 0;

  constructor(private on: boolean) {}

  get enabled(): boolean { return this.on; }

  set(on: boolean): void {
    this.on = on;
    if (!on) for (const clip of this.clips) clip.pause();
  }

  play(): void {
    if (!this.on || document.hidden) return;
    const clip = this.clips[this.index];
    this.index = (this.index + 1) % this.clips.length;
    clip.currentTime = 0;
    void clip.play().catch(() => {});
  }
}
