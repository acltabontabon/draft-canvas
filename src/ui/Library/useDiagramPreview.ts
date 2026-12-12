import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import { useLibraryHost } from '../../host/library';
import type { PreviewImage } from '../../library/types';
import { usePreviewLook } from './usePreviewLook';

/** Whether the element has come within reach of the screen: once it has, it stays seen. */
export function useSeen(ref: RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const element = ref.current;
    if (seen || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setSeen(true);
        observer.disconnect();
      },
      // A screen's height ahead, so a drawing is ready by the time it scrolls in.
      { rootMargin: '100% 0px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, seen]);
  return seen;
}

/**
 * A library entry's drawn preview, once its tile has been seen and the library
 * has one; `null` until then and for a diagram that has none (its silhouette stays). Asked again
 * when the diagram changes or this device's look does.
 */
export function useDiagramPreview(entryId: string | undefined, seen: boolean): PreviewImage | null {
  const host = useLibraryHost();
  const { look, key } = usePreviewLook();
  const revision = useSyncExternalStore(
    (listener) => host?.subscribe(listener) ?? (() => {}),
    () => (entryId ? host?.entry(entryId)?.revision : undefined),
  );
  const [image, setImage] = useState<{ for: string; image: PreviewImage | null } | null>(null);
  const wanted = host && entryId && revision && seen ? `${entryId}|${revision}|${key}` : null;
  useEffect(() => {
    if (!wanted || !host || !entryId) return;
    let live = true;
    void host.preview(entryId, look, key).then((next) => {
      if (live) setImage({ for: wanted, image: next });
    });
    return () => {
      live = false;
    };
  }, [wanted, host, entryId, look, key]);
  return image && image.for === wanted ? image.image : null;
}
