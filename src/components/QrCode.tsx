// QR code as an inline SVG (uqr, no canvas and no innerHTML). Used for the customer form at the till.
import { encode } from 'uqr';

export function QrCode({ text, size = 200, label }: { text: string; size?: number; label: string }) {
  const { data } = encode(text, { ecc: 'M', border: 2 });
  const n = data.length;
  let d = '';
  data.forEach((row, y) => row.forEach((on, x) => { if (on) d += `M${x} ${y}h1v1h-1z`; }));
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" className="rounded-lg bg-white">
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#0f172a" />
    </svg>
  );
}
