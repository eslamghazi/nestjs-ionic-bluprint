import { useEffect, useRef, useState } from 'react';

/** `shown` turns true the first time `ref`'s element scrolls into view (at once where IntersectionObserver is missing). */
export function useReveal<T extends Element = HTMLDivElement>() {
  const ref = useRef<T>(null);
  const [shown, setShown] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (shown || !el) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setShown(true);
        io.disconnect();
      }
    }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, [shown]);
  return { ref, shown };
}
