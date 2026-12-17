import Lightbox, { type Slide } from 'yet-another-react-lightbox';
import Captions from 'yet-another-react-lightbox/plugins/captions';
import Counter from 'yet-another-react-lightbox/plugins/counter';
import Download from 'yet-another-react-lightbox/plugins/download';
import Fullscreen from 'yet-another-react-lightbox/plugins/fullscreen';
import Slideshow from 'yet-another-react-lightbox/plugins/slideshow';
import Thumbnails from 'yet-another-react-lightbox/plugins/thumbnails';
import Video from 'yet-another-react-lightbox/plugins/video';
import Zoom from 'yet-another-react-lightbox/plugins/zoom';
import { useTranslation } from 'react-i18next';
import 'yet-another-react-lightbox/styles.css';
import 'yet-another-react-lightbox/plugins/captions.css';
import 'yet-another-react-lightbox/plugins/counter.css';
import 'yet-another-react-lightbox/plugins/thumbnails.css';

export interface MediaItem {
  src: string;
  /** Default 'image'. A video is played with the browser's own controls. */
  type?: 'image' | 'video';
  /** Shown as the caption heading. */
  title?: string;
  /** Shown under the title. */
  description?: string;
  alt?: string;
  /** Video placeholder frame. */
  poster?: string;
  /** File name used when downloading. */
  filename?: string;
}

/** Every feature is on by default except thumbnails and slideshow. Pass `{ zoom: false }` to switch one off where it doesn't belong. */
export interface MediaFeatures {
  close: boolean;
  fullscreen: boolean;
  zoom: boolean;
  download: boolean;
  /** Swipe left/right to change slide, drag down to close. */
  swipe: boolean;
  /** Previous / next arrows. */
  navigation: boolean;
  caption: boolean;
  /** "3 / 12". */
  counter: boolean;
  thumbnails: boolean;
  slideshow: boolean;
  /** Last slide wraps to the first. */
  loop: boolean;
  /** Clicking outside the media closes it. */
  closeOnBackdrop: boolean;
}
export const DEFAULT_FEATURES: MediaFeatures = {
  close: true, fullscreen: true, zoom: true, download: true, swipe: true, navigation: true, caption: true, counter: true,
  thumbnails: false, slideshow: false, loop: false, closeOnBackdrop: true,
};

export interface MediaViewerProps {
  items: MediaItem[];
  open: boolean;
  onClose: () => void;
  /** Slide shown first. */
  index?: number;
  features?: Partial<MediaFeatures>;
  /** Replaces the default download (a plain link to `src`): use it for files behind the Authorization header, e.g. `downloadFile`. */
  onDownload?: (item: MediaItem) => void | Promise<void>;
}

const toSlide = (m: MediaItem): Slide =>
  m.type === 'video'
    ? { type: 'video', sources: [{ src: m.src, type: guessVideoType(m.src) }], poster: m.poster, title: m.title, description: m.description, download: m.filename ? { url: m.src, filename: m.filename } : undefined }
    : { src: m.src, alt: m.alt ?? m.title, title: m.title, description: m.description, download: m.filename ? { url: m.src, filename: m.filename } : undefined };

// A blob: URL has no extension; the browser sniffs it, so only well-known extensions are declared.
const guessVideoType = (src: string) => (/\.webm(\?|$)/i.test(src) ? 'video/webm' : /\.ogv(\?|$)/i.test(src) ? 'video/ogg' : 'video/mp4');
const none = () => null;

/** One viewer for images and videos. Wrap in React.lazy where the page rarely opens it: the library is the heavy part. */
export default function MediaViewer({ items, open, onClose, index = 0, features, onDownload }: MediaViewerProps) {
  const { t } = useTranslation();
  const f = { ...DEFAULT_FEATURES, ...features };
  const plugins = [
    Video,
    f.fullscreen && Fullscreen,
    f.zoom && Zoom,
    f.download && Download,
    f.caption && Captions,
    f.counter && Counter,
    f.thumbnails && Thumbnails,
    f.slideshow && Slideshow,
  ].filter(Boolean) as NonNullable<Parameters<typeof Lightbox>[0]['plugins']>;

  return (
    <Lightbox
      open={open}
      close={onClose}
      index={index}
      slides={items.map(toSlide)}
      plugins={plugins}
      carousel={{ finite: !f.loop }}
      controller={{ closeOnBackdropClick: f.closeOnBackdrop, closeOnPullDown: f.swipe, disableSwipeNavigation: !f.swipe }}
      animation={{ swipe: f.swipe ? undefined : 0 }}
      render={{
        ...(f.close ? {} : { buttonClose: none }),
        ...(f.navigation ? {} : { buttonPrev: none, buttonNext: none }),
      }}
      download={onDownload ? { download: ({ slide }) => void onDownload(items[slideIndex(slide, items)]) } : undefined}
      labels={{
        Previous: t('media.previous'), Next: t('media.next'), Close: t('media.close'), Download: t('media.download'),
        'Zoom in': t('media.zoomIn'), 'Zoom out': t('media.zoomOut'), 'Enter Fullscreen': t('media.fullscreen'), 'Exit Fullscreen': t('media.exitFullscreen'),
        Play: t('media.play'), Pause: t('media.pause'),
      }}
    />
  );
}

const slideIndex = (slide: Slide, items: MediaItem[]) => {
  const src = 'src' in slide ? slide.src : 'sources' in slide ? slide.sources[0]?.src : undefined;
  return Math.max(0, items.findIndex((m) => m.src === src));
};
