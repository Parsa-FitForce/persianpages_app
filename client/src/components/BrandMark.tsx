import { Link } from 'react-router-dom';

export default function BrandMark({ inverted = false }: { inverted?: boolean }) {
  return (
    <Link to="/" className={`brand-mark${inverted ? ' brand-mark--inverted' : ''}`} aria-label="پرشین‌پیجز، صفحه اصلی">
      <img className="brand-mark__symbol" src="/favicon.svg" alt="" width="48" height="48" />
      <span className="brand-mark__wordmark">
        <span className="brand-mark__persian" lang="fa">پرشین‌پیجز</span>
        <span className="brand-mark__english" lang="en" dir="ltr">PersianPages</span>
      </span>
    </Link>
  );
}
