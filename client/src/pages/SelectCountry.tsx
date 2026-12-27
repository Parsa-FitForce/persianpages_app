import { Link, useNavigate } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useState } from 'react';
import { countries, type Country } from '../i18n/locations';
import BrandMark from '../components/BrandMark';
import DirectoryIcon from '../components/DirectoryIcon';
import NeighborhoodArtwork from '../components/NeighborhoodArtwork';

const STARTING_COUNTRIES = ['us', 'ca', 'gb', 'de', 'au'];
const featuredCountries = STARTING_COUNTRIES.flatMap((code) => countries.filter((country) => country.code === code));

function normalizeCountry(value: string) {
  return value.toLowerCase().trim().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\s\u200c-]+/g, '');
}

function CountryCard({ country, index }: { country: Country; index: number }) {
  const colors = ['peach', 'mint', 'sky', 'lilac', 'sunny'];

  return (
    <Link to={`/browse/${country.code}`} onClick={() => localStorage.setItem('selectedCountry', country.code)} className="country-postcard" aria-label={`انتخاب ${country.name}`}>
      <div className={`country-postcard-art country-postcard-art--${colors[index % colors.length]}`} aria-hidden="true">
        <svg className="country-postmark" viewBox="0 0 150 80" width="150" height="80" fill="none" stroke="currentColor" strokeWidth="1.3" focusable="false">
          <path strokeDasharray="2 4" d="M8 72c20-39 43-51 76-33 24 13 42 11 60-23" />
          <circle cx="123" cy="49" r="17" /><circle cx="123" cy="49" r="12" />
          <path d="m123 42 2 5 5 2-5 2-2 5-2-5-5-2 5-2 2-5ZM18 23l3 5-3 5-3-5 3-5Z" />
        </svg>
        <span className="country-flag">{country.flag}</span>
      </div>
      <div className="flex items-center justify-between gap-2 p-3 sm:p-4">
        <div className="min-w-0"><h3 className="font-black text-ink">{country.name}</h3><p className="mt-0.5 w-fit break-words text-xs text-slate-600 font-latin" lang="en" dir="ltr">{country.nameEn}</p></div>
        <DirectoryIcon name="arrow" className="h-4 w-4 shrink-0 text-berry" />
      </div>
    </Link>
  );
}

export default function SelectCountry() {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const term = normalizeCountry(query);
  const remaining = term
    ? countries.filter((country) => [country.name, country.nameEn].some((name) => normalizeCountry(name).includes(term)))
    : countries.filter((country) => !STARTING_COUNTRIES.includes(country.code));

  return (
    <div className="min-h-screen bg-porcelain text-ink">
      <Helmet>
        <title>انتخاب کشور | پرشین‌پیجز</title>
        <meta name="description" content="کشور خود را انتخاب کنید و کسب‌وکارهای ایرانی نزدیک خود را پیدا کنید. بیش از ۲۰ کشور و ۱۰۰ شهر." />
        <meta name="robots" content="noindex, follow" />
        <link rel="canonical" href="https://persianpages.com/select-country" />
      </Helmet>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <BrandMark />
          <Link to="/search" className="btn-secondary text-sm">جستجو در راهنما</Link>
        </div>

        <div className="country-intro mb-8 grid items-center gap-1 rounded-2xl px-5 py-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,.65fr)] sm:px-9">
          <div>
            <h1 className="text-balance text-3xl font-black leading-tight lg:text-5xl">کدام کشور را جستجو می‌کنید؟</h1>
            <p className="mt-3 max-w-md text-sm leading-7 text-slate-700 sm:text-base">از اینجا شهرها و کسب‌وکارهای ایرانی هر کشور را پیدا کنید.</p>
            <div className="directory-searchbox mt-5 max-w-sm">
              <DirectoryIcon name="search" className="h-5 w-5 shrink-0 text-berry" />
              <label htmlFor="country-filter" className="sr-only">جستجوی نام کشور</label>
              <input id="country-filter" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="نام کشور، مثلاً کانادا" className="min-w-0 flex-1 bg-transparent py-2 text-base" />
            </div>
          </div>
          <NeighborhoodArtwork className="country-art" />
        </div>

        {!term && <section className="mb-9" aria-labelledby="featured-countries">
          <h2 id="featured-countries" className="mb-4 text-xl font-black">از اینجا شروع کنید</h2>
          <div className="country-card-grid">{featuredCountries.map((country, index) => <CountryCard key={country.code} country={country} index={index} />)}</div>
        </section>}

        <section aria-labelledby="countries-heading" aria-live="polite">
          <h2 id="countries-heading" className="mb-4 text-xl font-black">{term ? 'نتیجه جستجو' : 'کشورهای دیگر'}</h2>
          {remaining.length > 0
            ? <div className="country-card-grid">{remaining.map((country, index) => <CountryCard key={country.code} country={country} index={index} />)}</div>
            : <p className="directory-panel p-5 text-slate-600">کشوری پیدا نشد. نام دیگری را امتحان کنید.</p>}
        </section>

        <div className="mt-10 flex flex-col items-center justify-between gap-4 border-t border-slate-200 pt-6 text-sm text-slate-600 sm:flex-row">
          <p>{countries.length.toLocaleString('fa-IR')} کشور در یک راهنمای واحد</p>
          <button
            onClick={() => {
              localStorage.removeItem('selectedCountry');
              navigate('/');
            }}
            className="font-bold text-primary-800 underline decoration-primary-400 underline-offset-4"
          >
            فعلاً همه کشورها را ببینم
          </button>
        </div>
      </main>
    </div>
  );
}
