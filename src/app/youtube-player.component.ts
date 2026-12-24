import { Component, computed, inject, input, output } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';

/** YouTube's own video id: 11 letters, digits, `_` or `-`. Nothing else goes into the address. */
export const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/** Plays one YouTube video in the page, from YouTube's no-cookie address. */
@Component({
  selector: 'hug-youtube-player',
  standalone: true,
  template: `
    @if (src(); as url) {
      <iframe
        [src]="url"
        [title]="'YouTube video: ' + title()"
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        allowfullscreen
        referrerpolicy="strict-origin-when-cross-origin"
        data-testid="tube-yt-player"
      ></iframe>
    }
    <button type="button" class="tube-btn tube-btn--secondary" (click)="closed.emit()" data-testid="tube-yt-close">
      Close video
    </button>
  `,
  styleUrl: './youtube-player.component.scss',
})
export class YoutubePlayerComponent {
  private readonly sanitizer = inject(DomSanitizer);
  readonly videoId = input.required<string>();
  readonly title = input('');
  readonly closed = output<void>();

  /** Trusted because only a checked id is put into a fixed address. */
  protected readonly src = computed(() =>
    YOUTUBE_ID.test(this.videoId())
      ? this.sanitizer.bypassSecurityTrustResourceUrl(
          `https://www.youtube-nocookie.com/embed/${this.videoId()}?autoplay=1`)
      : null,
  );
}
