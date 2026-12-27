import { Router, Request, Response } from 'express';
import { PrismaClient, VerificationStatus } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { authenticate, optionalAuth } from '../middleware/auth.js';
import { normalizePhone, toE164 } from '../utils/phone.js';
import { generateUniqueSlug } from '../utils/slug.js';
import { invalidateSitemapCache } from './sitemap.js';
import {
  getListingSeoDecision,
  hasCurrentTrustSignal,
  isSeoEligibleBrowseSource,
  MIN_INDEXABLE_BROWSE_LISTINGS,
  selectCanonicalListings,
} from '../utils/seo.js';
import { buildBrowsePageContent } from '../utils/browseContent.js';
import { getNearbyBrowseSection } from '../utils/browseDiscovery.js';
import { getListingEditorial, latestEditorialDate } from '../utils/listingEditorial.js';
import { canReadListing } from '../utils/listingVisibility.js';
import { isClaimableListing } from '../utils/listingClaim.js';

const router = Router();
const prisma = new PrismaClient();
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret';

// Get all listings (with search & filters)
router.get('/', optionalAuth, async (req: Request, res: Response) => {
  try {
    const {
      search,
      category,
      city,
      country,
      page = '1',
      limit = '12',
    } = req.query;

    const skip = (parseInt(page as string) - 1) * parseInt(limit as string);
    const take = parseInt(limit as string);

    const where: any = { isActive: true };

    if (search) {
      where.OR = [
        { title: { contains: search as string, mode: 'insensitive' } },
        { description: { contains: search as string, mode: 'insensitive' } },
        { legacyCategoryLabel: { contains: search as string, mode: 'insensitive' } },
      ];
    }

    if (category) {
      where.category = { slug: category as string };
    }

    if (city) {
      where.city = { contains: city as string, mode: 'insensitive' };
    }

    if (country) {
      where.country = { contains: country as string, mode: 'insensitive' };
    }

    const [listings, total] = await Promise.all([
      prisma.listing.findMany({
        where,
        include: {
          category: true,
          user: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.listing.count({ where }),
    ]);

    res.json({
      listings,
      pagination: {
        page: parseInt(page as string),
        limit: take,
        total,
        pages: Math.ceil(total / take),
      },
    });
  } catch (error) {
    console.error('Get listings error:', error);
    res.status(500).json({ error: 'خطا در دریافت کسب‌وکارها' });
  }
});

// Curated browse results used by indexable country/city/category landing pages.
// This intentionally mirrors the sitemap and prerender quality policy so users
// and search engines see the same result count and the same canonical listings.
router.get('/browse', async (req: Request, res: Response) => {
  try {
    const country = typeof req.query.country === 'string' ? req.query.country.trim() : '';
    const city = typeof req.query.city === 'string' ? req.query.city.trim() : '';
    const categorySlug = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(24, Math.max(1, Number.parseInt(String(req.query.limit || '12'), 10) || 12));

    if (!country) {
      return res.status(400).json({ error: 'کشور الزامی است' });
    }

    const allListings = await prisma.listing.findMany({
      where: { isActive: true },
      include: {
        category: true,
        user: { select: { id: true, name: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    const canonicalCountryListings = selectCanonicalListings(
      allListings,
      isSeoEligibleBrowseSource
    ).filter((listing) => listing.country === country);
    const cityMatches = (listingCity: string) => !city
      || listingCity.toLocaleLowerCase().includes(city.toLocaleLowerCase());
    const categoryMatches = (listingCategorySlug: string) => !categorySlug
      || listingCategorySlug === categorySlug;

    const filteredListings = canonicalCountryListings.filter(
      (listing) => cityMatches(listing.city) && categoryMatches(listing.category.slug)
    );
    const categoryCandidates = canonicalCountryListings.filter((listing) => cityMatches(listing.city));
    const cityCandidates = canonicalCountryListings.filter((listing) => categoryMatches(listing.category.slug));

    const categoryCounts = new Map<string, { nameFa: string; count: number }>();
    for (const listing of categoryCandidates) {
      const current = categoryCounts.get(listing.category.slug);
      categoryCounts.set(listing.category.slug, {
        nameFa: listing.category.nameFa,
        count: (current?.count || 0) + 1,
      });
    }
    const cityCounts = new Map<string, number>();
    for (const listing of cityCandidates) {
      cityCounts.set(listing.city, (cityCounts.get(listing.city) || 0) + 1);
    }

    const selectedCategory = categorySlug
      ? allListings.find((listing) => listing.category.slug === categorySlug)?.category
      : undefined;
    const total = filteredListings.length;
    const start = (page - 1) * limit;
    const content = buildBrowsePageContent({
      countryName: country,
      cityName: city || undefined,
      categorySlug: categorySlug || undefined,
      categoryName: selectedCategory?.nameFa,
      totalCount: total,
    });
    const nearby = getNearbyBrowseSection({
      country,
      city,
      categorySlug,
      cityListingCount: total,
      countryListings: canonicalCountryListings,
    });

    res.set('Cache-Control', 'public, max-age=300');
    return res.json({
      listings: filteredListings.slice(start, start + limit),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
      facets: {
        categories: [...categoryCounts.entries()]
          .filter(([, value]) => value.count >= MIN_INDEXABLE_BROWSE_LISTINGS)
          .sort((a, b) => b[1].count - a[1].count)
          .map(([slug, value]) => ({ slug, ...value })),
        cities: [...cityCounts.entries()]
          .filter(([, count]) => count >= MIN_INDEXABLE_BROWSE_LISTINGS)
          .sort((a, b) => b[1] - a[1])
          .map(([name, count]) => ({ name, count })),
      },
      content: { ...content, nearby },
    });
  } catch (error) {
    console.error('Get browse listings error:', error);
    return res.status(500).json({ error: 'خطا در دریافت کسب‌وکارها' });
  }
});

// First-party-trusted canonical listings for homepage discovery. Keep this
// route aligned with the listing sitemap so the homepage never promotes a
// standalone URL that the SEO policy intentionally marks noindex.
router.get('/featured', async (req: Request, res: Response) => {
  try {
    const country = typeof req.query.country === 'string' ? req.query.country.trim() : '';
    const limit = Math.min(15, Math.max(1, Number.parseInt(String(req.query.limit || '15'), 10) || 15));
    const allListings = await prisma.listing.findMany({
      where: { isActive: true },
      include: {
        category: true,
        user: { select: { id: true, name: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    const canonicalListings = selectCanonicalListings(allListings)
      .filter((listing) => !country || listing.country === country);

    res.set('Cache-Control', 'public, max-age=300');
    return res.json({
      listings: canonicalListings.slice(0, limit),
      pagination: {
        page: 1,
        limit,
        total: canonicalListings.length,
        pages: Math.ceil(canonicalListings.length / limit),
      },
    });
  } catch (error) {
    console.error('Get featured listings error:', error);
    return res.status(500).json({ error: 'خطا در دریافت کسب‌وکارهای منتخب' });
  }
});

// Get a public listing by slug or ID. An authenticated owner may still load
// their own inactive listing in the edit form; unowned staged imports stay
// completely private until an explicit review activates them.
router.get('/:idOrSlug', optionalAuth, async (req: Request, res: Response) => {
  try {
    const param = req.params.idOrSlug;
    const include = {
      category: true,
      user: { select: { id: true, name: true } },
    };

    // Try slug first, then fall back to id
    let listing = await prisma.listing.findUnique({
      where: { slug: param },
      include,
    });

    if (!listing) {
      listing = await prisma.listing.findUnique({
        where: { id: param },
        include,
      });
    }

    if (!listing) {
      return res.status(404).json({ error: 'کسب‌وکار یافت نشد' });
    }

    if (!canReadListing(listing, req.user?.id)) {
      return res.status(404).json({ error: 'کسب‌وکار یافت نشد' });
    }

    const [duplicateCandidates, relatedCandidates] = await Promise.all([
      prisma.listing.findMany({
        where: {
          isActive: true,
          OR: [
            ...(listing.placeId ? [{ placeId: listing.placeId }] : []),
            { address: listing.address, city: listing.city, country: listing.country },
          ],
        },
        include,
        orderBy: { updatedAt: 'desc' },
      }),
      prisma.listing.findMany({
        where: {
          isActive: true,
          id: { not: listing.id },
          OR: [
            { city: listing.city },
            { categoryId: listing.categoryId },
          ],
        },
        include,
        orderBy: { updatedAt: 'desc' },
        take: 30,
      }),
    ]);
    const { seoIndexable, canonicalPath } = getListingSeoDecision(
      listing,
      duplicateCandidates
    );
    const relatedListings = selectCanonicalListings(
      relatedCandidates,
      isSeoEligibleBrowseSource
    )
      .sort((a, b) => {
        const aScore = Number(a.city === listing.city) + Number(a.categoryId === listing.categoryId);
        const bScore = Number(b.city === listing.city) + Number(b.categoryId === listing.categoryId);
        return bScore - aScore;
      })
      .slice(0, 6);

    const editorial = getListingEditorial(listing, seoIndexable);
    res.json({
      ...listing,
      seoIndexable,
      canonicalPath,
      currentlyVerified: hasCurrentTrustSignal(listing),
      ...(editorial && {
        editorial,
        contentUpdatedAt: latestEditorialDate(listing.contentUpdatedAt || listing.updatedAt, editorial.checkedOn),
      }),
      relatedListings,
    });
  } catch (error) {
    console.error('Get listing error:', error);
    res.status(500).json({ error: 'خطا در دریافت کسب‌وکار' });
  }
});

// Create listing (auth required)
router.post('/', authenticate, async (req: Request, res: Response) => {
  try {
    const {
      title,
      description,
      categoryId,
      phone,
      address,
      city,
      country,
      website,
      socialLinks,
      businessHours,
      photos,
      latitude,
      longitude,
      placeId,
    } = req.body;

    if (!title || !description || !categoryId || !address || !city || !country || !phone) {
      return res.status(400).json({ error: 'لطفا فیلدهای الزامی را پر کنید (تلفن الزامی است)' });
    }

    // Normalize phone to E.164
    const normalizedPhone = toE164(phone) || phone;

    const category = await prisma.category.findUnique({ where: { id: categoryId } });
    if (!category) {
      return res.status(400).json({ error: 'دسته‌بندی نامعتبر است' });
    }

    const slug = await generateUniqueSlug(prisma, title, city);

    const listing = await prisma.listing.create({
      data: {
        title,
        description,
        phone: normalizedPhone,
        address,
        city,
        country,
        website,
        socialLinks,
        businessHours,
        photos: photos || [],
        userId: req.user!.id,
        categoryId,
        latitude: latitude ? parseFloat(latitude) : undefined,
        longitude: longitude ? parseFloat(longitude) : undefined,
        placeId,
        slug,
        contentUpdatedAt: new Date(),
      },
      include: {
        category: true,
        user: { select: { id: true, name: true } },
      },
    });

    invalidateSitemapCache();
    res.status(201).json(listing);
  } catch (error) {
    console.error('Create listing error:', error);
    res.status(500).json({ error: 'خطا در ایجاد کسب‌وکار' });
  }
});

// Update listing (auth + owner required)
router.put('/:id', authenticate, async (req: Request, res: Response) => {
  try {
    const existing = await prisma.listing.findUnique({
      where: { id: req.params.id },
    });

    if (!existing) {
      return res.status(404).json({ error: 'کسب‌وکار یافت نشد' });
    }

    if (existing.userId !== req.user!.id) {
      return res.status(403).json({ error: 'شما اجازه ویرایش این کسب‌وکار را ندارید' });
    }

    const {
      title,
      description,
      categoryId,
      phone,
      address,
      city,
      country,
      website,
      socialLinks,
      businessHours,
      photos,
      isActive,
      latitude,
      longitude,
      placeId,
      verificationToken,
    } = req.body;

    // Normalize phone to E.164 if provided
    const normalizedPhone = phone ? (toE164(phone) || phone) : undefined;

    // If phone changed, reset phoneVerified
    let phoneVerified: boolean | undefined;
    let verificationStatus: VerificationStatus | undefined;
    let verificationMethod: string | undefined;
    let lastVerifiedAt: Date | null | undefined;
    if (normalizedPhone !== undefined && normalizePhone(normalizedPhone) !== normalizePhone(existing.phone || '')) {
      phoneVerified = false;
      if (existing.verificationStatus !== VerificationStatus.RETIRED) {
        verificationStatus = VerificationStatus.PENDING;
        verificationMethod = 'phone-pending';
        lastVerifiedAt = null;
      }
    }

    // If verification token provided, verify and mark phone as verified
    if (verificationToken) {
      try {
        const decoded = jwt.verify(verificationToken, JWT_SECRET) as {
          userId: string;
          phone: string;
          verificationId: string;
        };

        if (decoded.userId !== req.user!.id) {
          return res.status(403).json({ error: 'توکن تایید نامعتبر است' });
        }

        const currentPhone = normalizedPhone || existing.phone;
        if (currentPhone && normalizePhone(decoded.phone) !== normalizePhone(currentPhone)) {
          return res.status(400).json({ error: 'شماره تلفن با شماره تایید شده مطابقت ندارد' });
        }

        const verification = await prisma.phoneVerification.findUnique({
          where: { id: decoded.verificationId },
        });

        if (!verification || !verification.verified) {
          return res.status(400).json({ error: 'تایید تلفن انجام نشده است' });
        }

        phoneVerified = true;
        verificationStatus = VerificationStatus.VERIFIED;
        verificationMethod = 'phone';
        lastVerifiedAt = new Date();
      } catch (err) {
        return res.status(400).json({ error: 'توکن تایید منقضی شده یا نامعتبر است' });
      }
    }

    // Regenerate slug if title or city changed
    let newSlug = undefined;
    const newTitle = title || existing.title;
    const newCity = city || existing.city;
    if ((title && title !== existing.title) || (city && city !== existing.city)) {
      newSlug = await generateUniqueSlug(prisma, newTitle, newCity, existing.id);
    }

    const listing = await prisma.listing.update({
      where: { id: req.params.id },
      data: {
        title,
        description,
        categoryId,
        phone: normalizedPhone,
        address,
        city,
        country,
        website,
        socialLinks,
        businessHours,
        photos,
        isActive,
        phoneVerified,
        verificationStatus,
        verificationMethod,
        lastVerifiedAt,
        contentUpdatedAt: new Date(),
        ...(newSlug && { slug: newSlug }),
        latitude: latitude !== undefined ? (latitude ? parseFloat(latitude) : null) : undefined,
        longitude: longitude !== undefined ? (longitude ? parseFloat(longitude) : null) : undefined,
        placeId: placeId !== undefined ? (placeId || null) : undefined,
      },
      include: {
        category: true,
        user: { select: { id: true, name: true } },
      },
    });

    invalidateSitemapCache();
    res.json(listing);
  } catch (error) {
    console.error('Update listing error:', error);
    res.status(500).json({ error: 'خطا در ویرایش کسب‌وکار' });
  }
});

// Delete listing (auth + owner required)
router.delete('/:id', authenticate, async (req: Request, res: Response) => {
  try {
    const existing = await prisma.listing.findUnique({
      where: { id: req.params.id },
    });

    if (!existing) {
      return res.status(404).json({ error: 'کسب‌وکار یافت نشد' });
    }

    if (existing.userId !== req.user!.id) {
      return res.status(403).json({ error: 'شما اجازه حذف این کسب‌وکار را ندارید' });
    }

    await prisma.listing.delete({ where: { id: req.params.id } });
    invalidateSitemapCache();
    res.json({ message: 'کسب‌وکار با موفقیت حذف شد' });
  } catch (error) {
    console.error('Delete listing error:', error);
    res.status(500).json({ error: 'خطا در حذف کسب‌وکار' });
  }
});

// Claim an imported public business (auth + phone verification required).
// Inactive staged imports remain private and cannot enter this flow.
router.post('/:id/claim', authenticate, async (req: Request, res: Response) => {
  try {
    const listing = await prisma.listing.findUnique({
      where: { id: req.params.id },
    });

    if (!listing) {
      return res.status(404).json({ error: 'کسب‌وکار یافت نشد' });
    }

    if (!listing.isActive) {
      return res.status(404).json({ error: 'کسب‌وکار یافت نشد' });
    }

    if (listing.isClaimed) {
      return res.status(400).json({ error: 'این کسب‌وکار قبلا ثبت شده است' });
    }

    if (!isClaimableListing(listing)) {
      return res.status(400).json({ error: 'این صفحه امکان ثبت مالکیت ندارد' });
    }

    if (!listing.phone) {
      return res.status(400).json({ error: 'این کسب‌وکار شماره تلفن ندارد و امکان تایید مالکیت وجود ندارد' });
    }

    // Verify phone verification token
    const { verificationToken } = req.body;
    if (!verificationToken) {
      return res.status(400).json({ error: 'تایید شماره تلفن الزامی است' });
    }

    try {
      const decoded = jwt.verify(verificationToken, JWT_SECRET) as {
        userId: string;
        phone: string;
        verificationId: string;
      };

      if (decoded.userId !== req.user!.id) {
        return res.status(403).json({ error: 'توکن تایید نامعتبر است' });
      }

      if (normalizePhone(decoded.phone) !== normalizePhone(listing.phone)) {
        return res.status(400).json({ error: 'شماره تلفن تایید شده با شماره کسب‌وکار مطابقت ندارد' });
      }

      const verification = await prisma.phoneVerification.findUnique({
        where: { id: decoded.verificationId },
      });

      if (!verification || !verification.verified) {
        return res.status(400).json({ error: 'تایید تلفن انجام نشده است' });
      }
    } catch (err) {
      return res.status(400).json({ error: 'توکن تایید منقضی شده یا نامعتبر است' });
    }

    const claimed = await prisma.listing.update({
      where: { id: req.params.id },
      data: {
        userId: req.user!.id,
        isClaimed: true,
        claimedAt: new Date(),
        phoneVerified: true,
        verificationStatus: VerificationStatus.VERIFIED,
        verificationMethod: 'phone-claim',
        lastVerifiedAt: new Date(),
      },
      include: {
        category: true,
        user: { select: { id: true, name: true } },
      },
    });

    invalidateSitemapCache();
    res.json(claimed);
  } catch (error) {
    console.error('Claim listing error:', error);
    res.status(500).json({ error: 'خطا در ثبت مالکیت کسب‌وکار' });
  }
});

// Get user's listings
router.get('/user/me', authenticate, async (req: Request, res: Response) => {
  try {
    const listings = await prisma.listing.findMany({
      where: { userId: req.user!.id },
      include: { category: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json(listings);
  } catch (error) {
    console.error('Get user listings error:', error);
    res.status(500).json({ error: 'خطا در دریافت کسب‌وکارهای شما' });
  }
});

export default router;
