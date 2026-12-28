export const keys = {
  source(videoId: string, extension: string): string {
    const ext = extension.replace(/^\./, '').toLowerCase() || 'bin';
    return `sources/${videoId}/original.${ext}`;
  },
  renditionMp4(videoId: string, rendition: string): string {
    return `work/${videoId}/${rendition}.mp4`;
  },
  publicRoot(videoId: string): string {
    return `public/videos/${videoId}/`;
  },
  master(videoId: string): string {
    return `public/videos/${videoId}/master.m3u8`;
  },
  renditionDir(videoId: string, rendition: string): string {
    return `public/videos/${videoId}/${rendition}/`;
  },
  poster(videoId: string): string {
    return `public/videos/${videoId}/poster.jpg`;
  },
  thumbnail(videoId: string, index: number): string {
    return `public/videos/${videoId}/thumbs/${String(index).padStart(4, '0')}.jpg`;
  },
  sprite(videoId: string): string {
    return `public/videos/${videoId}/sprite.jpg`;
  },
  spriteVtt(videoId: string): string {
    return `public/videos/${videoId}/sprite.vtt`;
  },
  allPrefixes(videoId: string): string[] {
    return [`sources/${videoId}/`, `work/${videoId}/`, `public/videos/${videoId}/`];
  },
};

export const CACHE = {
  immutable: 'public, max-age=31536000, immutable',
  playlist: 'public, max-age=60',
  private: 'private, no-store',
} as const;
