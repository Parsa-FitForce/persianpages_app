export interface User {
  id: string;
  email: string;
  name: string;
  emailVerified?: boolean;
  googleId?: string;
  hasPassword?: boolean;
}

export interface Category {
  id: string;
  name: string;
  nameFa: string;
  icon: string;
  slug: string;
}

export type VerificationStatus = 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'STALE' | 'RETIRED';

export interface Listing {
  id: string;
  slug?: string;
  title: string;
  titleEn?: string;
  description: string;
  phone?: string;
  address: string;
  city: string;
  country: string;
  latitude?: number;
  longitude?: number;
  placeId?: string;
  website?: string;
  socialLinks?: {
    instagram?: string;
    telegram?: string;
    whatsapp?: string;
    facebook?: string;
    youtube?: string;
    tiktok?: string;
  };
  businessHours?: {
    [key: string]: string | { open?: string; close?: string } | null | false;
  };
  photos: string[];
  phoneVerified?: boolean;
  isActive: boolean;
  source: string;
  isClaimed: boolean;
  claimedAt?: string;
  legacySource?: string;
  legacyRecordId?: number;
  legacyCategoryId?: number;
  legacyCategoryLabel?: string;
  legacyAddedAt?: string;
  legacyUpdatedAt?: string;
  verificationStatus?: VerificationStatus;
  verificationMethod?: string;
  lastVerifiedAt?: string;
  contentUpdatedAt?: string;
  importBatchId?: string;
  seoIndexable?: boolean;
  canonicalPath?: string;
  currentlyVerified?: boolean;
  createdAt: string;
  updatedAt: string;
  userId?: string;
  user?: { id: string; name: string };
  categoryId: string;
  category: Category;
}

export type ListingEditorial = {
  checkedOn: string;
  specialty: string;
  pageTitle: string;
  summary: string;
  sections: { heading: string; text: string }[];
  sources: { label: string; href: string }[];
  guide: { label: string; href: string };
};

export interface ListingDetailResponse extends Listing {
  relatedListings: Listing[];
  editorial?: ListingEditorial;
}

export interface ListingsResponse {
  listings: Listing[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    pages: number;
  };
}

export interface BrowsePageContent {
  intro: string;
  overviewHeading: string;
  paragraphs: string[];
  checklistHeading: string;
  checklist: string[];
  accuracyNote: string;
  metaDescription: string;
  references?: { label: string; href: string }[];
  nearby?: {
    heading: string;
    intro: string;
    listings: { title: string; city: string; href: string; specialty?: string }[];
  } | null;
}

export interface BrowseListingsResponse extends ListingsResponse {
  facets: {
    categories: { slug: string; nameFa: string; count: number }[];
    cities: { name: string; count: number }[];
  };
  content: BrowsePageContent;
}

export interface AuthResponse {
  user: User;
  token: string;
}
