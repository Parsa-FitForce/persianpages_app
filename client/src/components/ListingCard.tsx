import { Link } from 'react-router-dom';
import { useState } from 'react';
import type { Listing } from '../types';
import { countries, getCitiesByCountry, toSlug } from '../i18n/locations';
import { resolveImageUrl } from '../utils/image';
import DirectoryIcon from './DirectoryIcon';
import CategoryIcon from './CategoryIcon';

interface Props { listing: Listing; }

export default function ListingCard({ listing }: Props) {
  const detailUrl = `/listing/${listing.slug || listing.id}`;
  const photo = listing.photos[0];
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const showPhoto = photo && failedPhoto !== photo;
  const country = countries.find((item) => item.name === listing.country);
  const city = country
    ? getCitiesByCountry(country.code).find((item) => item.name === listing.city)
    : undefined;
  const cityUrl = country && city ? `/browse/${country.code}/${toSlug(city.nameEn)}` : undefined;
  const categoryUrl = country
    ? cityUrl
      ? `${cityUrl}/${listing.category.slug}`
      : `/browse/${country.code}/category/${listing.category.slug}`
    : `/search?category=${listing.category.slug}`;
  const hasReviewedInformation = listing.verificationStatus === 'VERIFIED'
    && Boolean(listing.lastVerifiedAt);

  return (
    <article className="listing-card group flex h-full min-w-0 flex-col overflow-hidden">
      <Link to={detailUrl} className={`relative block overflow-hidden bg-primary-50 ${showPhoto ? 'aspect-[16/9]' : 'h-[6.5rem]'}`} aria-label={`مشاهده ${listing.title}`}>
        {showPhoto ? (
          <img src={resolveImageUrl(photo)} alt={listing.title} loading="lazy" decoding="async" onError={() => setFailedPhoto(photo)} className="h-full w-full object-cover" />
        ) : (
          <CategoryIcon slug={listing.category.slug} size="cover" />
        )}
        {(listing.isClaimed || listing.phoneVerified || hasReviewedInformation) && (
          <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-lg bg-white/95 px-2 py-1 text-[11px] font-bold text-primary-800 shadow-sm">
            <DirectoryIcon name="check" className="h-3.5 w-3.5" />
            {listing.isClaimed
              ? 'مالک ثبت‌شده'
              : listing.phoneVerified
                ? 'تلفن تأیید‌شده'
                : 'اطلاعات بررسی‌شده'}
          </span>
        )}
      </Link>
      <div className="flex flex-1 flex-col p-4 md:p-5">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold text-primary-700">
          <Link to={categoryUrl} className="inline-flex items-center gap-1.5 hover:underline">{showPhoto && <CategoryIcon slug={listing.category.slug} size="chip" />}{listing.category.nameFa}</Link>
          {cityUrl && <><span className="text-slate-300" aria-hidden="true">/</span><Link to={cityUrl} className="text-slate-500 hover:text-primary-700">{listing.city}</Link></>}
        </div>
        <h3 className="text-base font-black leading-7 text-ink md:text-lg"><Link to={detailUrl} className="hover:text-primary-700">{listing.title}</Link></h3>
        <p className="mb-4 mt-2 line-clamp-2 break-words text-sm leading-6 text-slate-600">{listing.description}</p>
        <div className="mt-auto flex items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs text-slate-500">
          <span className="line-clamp-1">{listing.city}، {listing.country}</span>
          <Link to={detailUrl} className="inline-flex shrink-0 items-center gap-1 font-bold text-primary-800 hover:underline">اطلاعات و تماس <DirectoryIcon name="arrow" className="h-3.5 w-3.5" /></Link>
        </div>
      </div>
    </article>
  );
}
