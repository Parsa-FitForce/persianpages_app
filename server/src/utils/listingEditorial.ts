export type ListingEditorial = {
  checkedOn: string;
  specialty: string;
  pageTitle: string;
  summary: string;
  sections: { heading: string; text: string }[];
  sources: { label: string; href: string }[];
  guide: { label: string; href: string };
};

type EditorialEntry = {
  city: string;
  country: string;
  content: ListingEditorial;
};

const profiles = new Map<string, EditorialEntry>([
  ['sayan-photo-toronto', {
    city: 'تورن‌هیل',
    country: 'کانادا',
    content: {
      checkedOn: '2026-12-27',
      specialty: 'استودیوی عکاسی و خدمات تصویر',
      pageTitle: 'عکاسی سایان در تورن‌هیل | نمونه‌کار و رزرو | PersianPages',
      summary: 'عکاسی سایان استودیویی در تورن‌هیل، شمال تورنتو، برای پرتره، هدشات کاری و عکس خانوادگی است. نمونه‌کارها، راه تماس برای هماهنگی جلسه و نشانی دقیق واحد ۲۰۳ را اینجا پیدا کنید.',
      sections: [
        {
          heading: 'پیش از رزرو جلسه عکاسی',
          text: 'اگر برای پروفایل کاری یا پورتفولیو عکس می‌خواهید، نمونه‌کارهای پرتره را در سایت استودیو ببینید. هنگام تماس بگویید عکس برای چه کاربردی است و درباره تعداد فایل‌های نهایی، میزان روتوش، هزینه و زمان تحویل بپرسید. می‌توانید از فرم تماس رسمی هم برای هماهنگی وقت استفاده کنید.',
        },
        {
          heading: 'نشانی استودیو و ساعت اعلام‌شده',
          text: 'وب‌سایت استودیو نشانی ۸۱۸۵ خیابان یانگ، واحد ۲۰۳، تورن‌هیل را اعلام کرده است. ساعت اعلام‌شده دوشنبه تا جمعه ۱۰ تا ۱۸ و شنبه ۱۱ تا ۱۵ است. چون شماره واحد در بعضی فهرست‌ها متفاوت است، هنگام هماهنگی وقت، شماره واحد و ساعت مراجعه را دوباره بپرسید.',
        },
      ],
      sources: [
        { label: 'نمونه‌کارهای رسمی عکاسی سایان', href: 'https://sayanphotography.ca/portfolio/' },
        { label: 'تماس با استودیو و ساعت اعلام‌شده', href: 'https://sayanphotography.ca/contact-us/' },
      ],
      guide: { label: 'راهنمای کسب‌وکارهای ایرانی تورنتو و اطراف', href: '/browse/ca/toronto' },
    },
  }],
  ['farmers-insurance-los-angeles', {
    city: 'بربنک',
    country: 'آمریکا',
    content: {
      checkedOn: '2026-12-27',
      specialty: 'نمایندگی بیمه با امکان گفت‌وگو به فارسی',
      pageTitle: 'ادوارد مددی | نماینده فارسی‌زبان بیمه فارمرز در بربنک | PersianPages',
      summary: 'ادوارد مددی نماینده بیمه فارمرز در بربنک است. دفتر او فارسی، انگلیسی و ارمنی را به‌عنوان زبان‌های ارتباطی معرفی کرده است. اطلاعات تماس، مسیر گرفتن وقت و راه بررسی مجوز کالیفرنیا را اینجا ببینید.',
      sections: [
        {
          heading: 'درخواست وقت به زبان فارسی',
          text: 'برای گفت‌وگو درباره بیمه خودرو، خانه یا کسب‌وکار، با دفتر تماس بگیرید یا از گزینه درخواست وقت در پروفایل رسمی فارمرز استفاده کنید. اگر می‌خواهید جلسه به فارسی باشد، همان ابتدا بگویید. ثبت فرم به معنی تأیید نوبت نیست؛ منتظر پاسخ دفتر بمانید.',
        },
        {
          heading: 'ساعت دفتر و استعلام مجوز',
          text: 'پروفایل فارمرز ساعت دفتر را دوشنبه تا جمعه ۹ تا ۱۸ و شنبه و یکشنبه تعطیل اعلام کرده است. پیش از مراجعه به دفتر بربنک ساعت را تأیید کنید. شماره مجوز فردی ادوارد مددی در پروفایل فارمرز 0F89656 است؛ وضعیت فعلی مجوز را از مرجع رسمی کالیفرنیا بررسی کنید.',
        },
      ],
      sources: [
        { label: 'پروفایل رسمی فارمرز و درخواست وقت', href: 'https://agents.farmers.com/ca/burbank/edward-madadi/' },
        { label: 'استعلام مجوز از اداره بیمه کالیفرنیا', href: 'https://www.insurance.ca.gov/license-status/' },
      ],
      guide: { label: 'راهنمای کسب‌وکارهای ایرانی لس‌آنجلس و اطراف', href: '/browse/us/los-angeles' },
    },
  }],
]);

export function getListingEditorial(
  listing: { slug: string | null; source: string; city: string; country: string; isClaimed: boolean },
  isIndexableCanonical: boolean,
): ListingEditorial | null {
  if (!isIndexableCanonical || listing.source !== 'legacy' || listing.isClaimed || !listing.slug) return null;
  const profile = profiles.get(listing.slug);
  return profile?.city === listing.city && profile.country === listing.country ? profile.content : null;
}

export function latestEditorialDate(existing: Date, checkedOn?: string): Date {
  if (!checkedOn) return existing;
  const editedAt = new Date(`${checkedOn}T00:00:00Z`);
  return editedAt > existing ? editedAt : existing;
}
