import { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import CategoryCard from '../components/CategoryCard';
import ListingCard from '../components/ListingCard';
import NeighborhoodArtwork from '../components/NeighborhoodArtwork';
import DirectoryIcon from '../components/DirectoryIcon';
import { getCitiesByCountry, getCountryByCode, toSlug } from '../i18n/locations';
import { categoriesApi, listingsApi } from '../services/api';
import type { Category, Listing } from '../types';
import { getWebsiteSchema } from '../utils/structuredData';

const STRONG_GUIDES = [
  { href: '/browse/us/los-angeles', city: 'لس‌آنجلس', detail: 'رستوران، پزشک، وکیل و خدمات محلی' },
  { href: '/browse/us/new-york', city: 'نیویورک', detail: 'کسب‌وکارهای ایرانی در سراسر شهر' },
  { href: '/browse/us/san-francisco', city: 'سانفرانسیسکو', detail: 'راهنمای منطقه خلیج' },
  { href: '/browse/us/seattle', city: 'سیاتل', detail: 'متخصصان و خدمات ایرانی' },
  { href: '/browse/ca/toronto', city: 'تورنتو', detail: 'راهنمای جامعه ایرانی تورنتو' },
  { href: '/browse/ca/vancouver', city: 'ونکوور', detail: 'خدمات ایرانی در مترو ونکوور' },
];

const QUICK_SEARCHES = ['رستوران ایرانی', 'پزشک فارسی‌زبان', 'وکیل ایرانی', 'سوپرمارکت ایرانی'];

export default function Home() {
  const [search, setSearch] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [listings, setListings] = useState<Listing[]>([]);
  const [directoryTotal, setDirectoryTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const countryCode = searchParams.get('country') || localStorage.getItem('selectedCountry') || '';
  const selectedCountry = countryCode ? getCountryByCode(countryCode) : null;
  const countryCities = countryCode ? getCitiesByCountry(countryCode) : [];

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      categoriesApi.getAll(),
      listingsApi.getFeatured({ limit: 15, country: selectedCountry?.name }),
    ])
      .then(([categoryResponse, listingResponse]) => {
        if (cancelled) return;
        setCategories(categoryResponse.data);
        setListings(listingResponse.data.listings);
        setDirectoryTotal(listingResponse.data.pagination.total);
      })
      .catch((error) => {
        if (!cancelled) console.error(error);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedCountry?.name]);

  const runSearch = (query: string) => {
    const params = new URLSearchParams();
    if (query.trim()) params.set('search', query.trim());
    if (countryCode) params.set('country', countryCode);
    navigate(`/search?${params.toString()}`);
  };

  const pageTitle = selectedCountry
    ? `کسب‌وکارهای ایرانی در ${selectedCountry.name} | پرشین‌پیجز`
    : 'پرشین‌پیجز | راهنمای کسب‌وکارهای ایرانی در سراسر جهان';
  const pageDescription = selectedCountry
    ? `کسب‌وکارها و متخصصان ایرانی در ${selectedCountry.name} را بر اساس شهر و دسته‌بندی پیدا و مقایسه کنید.`
    : 'کسب‌وکارها، رستوران‌ها، پزشکان، وکلا و خدمات ایرانی را بر اساس شهر و تخصص پیدا کنید.';

  return (
    <div className="min-h-screen">
      <Helmet>
        <title>{pageTitle}</title>
        <meta name="description" content={pageDescription} />
        <meta property="og:title" content={pageTitle} />
        <meta property="og:description" content={pageDescription} />
        <link rel="canonical" href="https://persianpages.com/" />
        <script type="application/ld+json">{JSON.stringify(getWebsiteSchema())}</script>
      </Helmet>

      <section className="home-hero">
        <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-9 px-4 py-9 sm:px-6 md:py-14 lg:grid-cols-[1.06fr_.94fr] lg:gap-14 lg:px-8 lg:py-16">
          <div className="min-w-0">
            <p className="home-kicker"><span aria-hidden="true" />راهنمای جامعه ایرانی، شهر به شهر</p>
            <h1 className="home-title text-balance">
              کسب‌وکارهای ایرانی را در شهر خود پیدا کنید
            </h1>
            <p lang="en" dir="ltr" className="mt-4 w-fit text-sm font-semibold text-primary-800">Persian business directory by city and category</p>
            <p className="mt-4 max-w-xl text-base leading-8 text-slate-600">
              دنبال یک رستوران ایرانی یا متخصص فارسی‌زبان می‌گردید؟ اینجا می‌توانید گزینه‌ها را پیدا کنید، مقایسه کنید و مستقیم تماس بگیرید.
            </p>
            <form className="mt-7 max-w-xl" onSubmit={(event) => { event.preventDefault(); runSearch(search); }} role="search">
              <label htmlFor="home-search" className="sr-only">جستجوی کسب‌وکار یا خدمات</label>
              <div className="directory-searchbox">
                <DirectoryIcon name="search" className="h-5 w-5 shrink-0 text-primary-700" />
                <input id="home-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={selectedCountry ? `جستجو در ${selectedCountry.name}` : 'نام کسب‌وکار یا خدمات'} className="min-w-0 flex-1 bg-transparent py-3 text-base text-ink placeholder:text-slate-500" />
                <button type="submit" className="btn-sun shrink-0">جستجو</button>
              </div>
            </form>
            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-600 sm:text-sm">
              <span>جستجوهای رایج:</span>
              {QUICK_SEARCHES.map((term) => <button key={term} type="button" onClick={() => runSearch(term)} className="quick-search">{term}</button>)}
            </div>
          </div>

          <aside className="home-neighborhood" aria-label="مسیرهای سریع راهنما">
            <NeighborhoodArtwork className="neighborhood-art" />
            <div className="neighborhood-cities">
              <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-sm font-black sm:text-base">{selectedCountry ? `شهرهای ${selectedCountry.name}` : 'از کدام شهر شروع کنیم؟'}</h2><Link to="/select-country" className="text-xs font-bold text-berry hover:underline">همه شهرها</Link></div>
              <div className="flex flex-wrap gap-2">
              {(countryCities.length > 0
                ? countryCities.slice(0, 4).map((city) => ({ href: `/browse/${countryCode}/${toSlug(city.nameEn)}`, city: city.name }))
                : [STRONG_GUIDES[0], STRONG_GUIDES[4], STRONG_GUIDES[5], STRONG_GUIDES[1]]
              ).map((guide) => (
                <Link key={guide.href} to={guide.href} className="neighborhood-city"><DirectoryIcon name="pin" className="h-4 w-4 text-berry" />{guide.city}</Link>
              ))}
              </div>
            </div>
          </aside>
        </div>
      </section>

      <section className="border-b border-sand bg-white" aria-label="آمار راهنما">
        <div className="mx-auto grid max-w-7xl grid-cols-3 divide-x divide-x-reverse divide-slate-200 px-4 sm:px-6 lg:px-8">
          <div className="py-5 text-center"><strong className="block text-xl font-black text-ink md:text-2xl">{loading ? '—' : directoryTotal.toLocaleString('fa-IR')}</strong><span className="text-xs text-slate-600 md:text-sm">صفحه بررسی‌شده</span></div>
          <div className="py-5 text-center"><strong className="block text-xl font-black text-ink md:text-2xl">{loading ? '—' : categories.length.toLocaleString('fa-IR')}</strong><span className="text-xs text-slate-500 md:text-sm">دسته خدمات</span></div>
          <div className="py-5 text-center"><strong className="block text-xl font-black text-ink md:text-2xl">۲۰</strong><span className="text-xs text-slate-500 md:text-sm">کشور</span></div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 md:py-16 lg:px-8" aria-labelledby="categories-heading">
        <div className="mb-7 flex items-end justify-between gap-4">
          <div><h2 id="categories-heading" className="text-2xl font-black text-ink md:text-3xl">بر اساس نیازتان پیدا کنید</h2><p className="mt-2 text-slate-600">دسته را انتخاب کنید؛ سپس شهر و کشور را محدود کنید.</p></div>
          <Link to="/search" className="hidden text-sm font-bold text-primary-700 sm:block">جستجوی پیشرفته</Link>
        </div>
        {loading ? <div className="py-12 text-center text-slate-500">در حال بارگذاری راهنما…</div> : <div className="grid grid-cols-2 gap-3 md:grid-cols-5 md:gap-4">{categories.slice(0, 10).map((category) => <CategoryCard key={category.id} category={category} countryCode={countryCode} />)}</div>}
      </section>

      {!selectedCountry && (
        <section className="border-y border-slate-200 bg-white">
          <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 md:py-16 lg:px-8">
            <div className="grid gap-8 lg:grid-cols-[.7fr_1.3fr]">
              <div><h2 className="text-2xl font-black text-ink md:text-3xl">راهنمای شهرها</h2><p className="mt-3 max-w-md leading-8 text-slate-600">کسب‌وکارهای محلی، از فروشگاه‌های ایرانی تا خدمات حرفه‌ای، در یک راهنمای شهری.</p><Link to="/select-country" className="btn-secondary mt-6 inline-flex">مرور همه شهرها</Link></div>
              <nav className="grid gap-x-6 sm:grid-cols-2" aria-label="شهرهای پرتقاضا">
                {STRONG_GUIDES.map((guide) => <Link key={guide.href} to={guide.href} className="city-index-link"><DirectoryIcon name="pin" className="h-5 w-5 shrink-0 text-primary-700" /><span className="flex-1"><strong className="block text-lg text-ink">{guide.city}</strong><span className="mt-1 block text-sm text-slate-600">{guide.detail}</span></span><DirectoryIcon name="arrow" className="h-4 w-4 shrink-0" /></Link>)}
              </nav>
            </div>
          </div>
        </section>
      )}

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 md:py-16 lg:px-8" aria-labelledby="featured-heading">
        <div className="mb-7 flex items-end justify-between gap-4"><div><h2 id="featured-heading" className="text-2xl font-black text-ink md:text-3xl">صفحه‌های بررسی‌شده</h2><p className="mt-2 text-slate-600">اطلاعات تماس، وب‌سایت و جزئیات این کسب‌وکارها به‌تازگی بررسی شده است.</p></div><Link to={countryCode ? `/search?country=${countryCode}` : '/search'} className="text-sm font-bold text-primary-700">مشاهده همه</Link></div>
        {loading ? <div className="py-16 text-center text-slate-500">در حال بارگذاری کسب‌وکارها…</div> : listings.length === 0 ? <div className="rounded-2xl border border-dashed border-slate-300 p-12 text-center text-slate-500">هنوز فهرست کاملی برای این محدوده نداریم.</div> : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{listings.map((listing) => <ListingCard key={listing.id} listing={listing} />)}</div>}
      </section>

      <section className="mx-auto max-w-7xl px-4 pb-6 sm:px-6 lg:px-8">
        <div className="directory-invitation overflow-hidden rounded-2xl px-6 py-9 md:flex md:items-center md:justify-between md:gap-8 md:px-10">
          <div><h2 className="text-2xl font-black">اطلاعات کسب‌وکارتان را خودتان مدیریت کنید</h2><p className="mt-2 max-w-2xl text-sm leading-7 text-slate-600">صفحه کسب‌وکارتان را ثبت کنید یا مالکیت صفحه موجود را تأیید کنید تا مشتریان اطلاعات درست را ببینند.</p></div>
          <Link to="/register" className="btn-primary mt-5 inline-flex shrink-0 md:mt-0">ثبت یا تأیید کسب‌وکار</Link>
        </div>
      </section>
    </div>
  );
}
