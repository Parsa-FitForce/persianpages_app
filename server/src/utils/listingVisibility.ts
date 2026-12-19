export interface ListingVisibilityState {
  isActive: boolean;
  userId: string | null;
}

export function canReadListing(
  listing: ListingVisibilityState,
  requesterId?: string,
): boolean {
  return listing.isActive || Boolean(requesterId && listing.userId === requesterId);
}
