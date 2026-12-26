/**
 * A receipt on screen, as wide as its paper and smaller where there is less room (a phone).
 * margins: { left, right } in mm, shaded over the receipt.
 */
import { useEffect, useRef, useState } from 'react';

const SPACE_BELOW = 16;

export default function ReceiptSheet({ html, margins = null, title = 'Receipt' }) {
  const room = useRef(null);
  const frame = useRef(null);
  const [size, setSize] = useState({ width: 302, height: 400, scale: 1 });

  useEffect(() => {
    // Written into the same frame each time, so it does not flicker while a margin is being moved
    const doc = frame.current.contentDocument;
    doc.open();
    doc.write(html);
    doc.close();
    const fit = () => {
      const page = doc.querySelector('.print-page');
      if (!page || !room.current) return;
      const width = page.offsetWidth;
      setSize({ width, height: page.offsetHeight + SPACE_BELOW, scale: Math.min(1, room.current.clientWidth / width) });
    };
    fit();
    Array.from(doc.images).forEach((image) => {
      image.addEventListener('load', fit);
      image.addEventListener('error', () => {
        image.remove();
        fit();
      });
    });
    const watcher = new ResizeObserver(fit);
    watcher.observe(room.current);
    return () => watcher.disconnect();
  }, [html]);

  const { width, height, scale } = size;
  const shade = (side) => (
    <span aria-hidden="true" className="absolute inset-y-0" style={{ [side]: 0, width: `${margins[side] * scale}mm`, backgroundColor: 'rgba(8, 145, 178, 0.18)' }} />
  );
  return (
    <div ref={room} className="w-full">
      <div className="relative mx-auto overflow-hidden bg-white" style={{ width: width * scale, height: height * scale }}>
        <iframe
          ref={frame}
          title={title}
          sandbox="allow-same-origin"
          scrolling="no"
          tabIndex={-1}
          className="border-0"
          style={{ width, height, transform: `scale(${scale})`, transformOrigin: 'top left' }}
        />
        {margins && shade('left')}
        {margins && shade('right')}
      </div>
    </div>
  );
}
