/**
 * Safari shows the page's background past its ends. Pages whose first screen has a
 * colour of its own use this to say when that screen is behind the reader, so the
 * colour past the bottom matches the footer. The colours are in app.css.
 */
export function markScrolledBelow(): () => void {
  const root = document.documentElement;
  const mark = () => {
    // A short page never scrolls half a screen, so halfway to its end counts too.
    const end = root.scrollHeight - innerHeight;
    root.toggleAttribute('data-below', scrollY > Math.min(innerHeight, end) / 2);
  };
  mark();
  addEventListener('scroll', mark, { passive: true });
  return () => {
    removeEventListener('scroll', mark);
    root.removeAttribute('data-below');
  };
}
