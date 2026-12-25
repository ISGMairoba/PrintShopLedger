import { useEffect, useState } from 'react';

/**
 * A success message that clears itself after a while, so messages don't pile up (console audit C-29).
 * The same text shown again (after another action) appears again.
 */
export default function Notice({ text, seconds = 12 }: { text: string; seconds?: number }) {
  const [shown, setShown] = useState(text);
  useEffect(() => {
    setShown(text);
    if (!text) return;
    const timer = window.setTimeout(() => setShown(''), seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [text, seconds]);
  if (!shown) return null;
  return (
    <p role="status" className="notice notice-success">
      {shown}
    </p>
  );
}
