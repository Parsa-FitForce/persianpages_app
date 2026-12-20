import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAcceptedNonReviewedPromotionState,
  isManagedLegacyRetirementState,
} from './review-promote.js';

const unverified = {
  isActive: true,
  verificationStatus: 'UNVERIFIED' as const,
  verificationMethod: null,
  lastVerifiedAt: null,
};

test('promotion accepts only known steady states for records outside the wave', () => {
  assert.equal(isAcceptedNonReviewedPromotionState(unverified), true);
  assert.equal(isAcceptedNonReviewedPromotionState({
    isActive: true,
    verificationStatus: 'VERIFIED',
    verificationMethod: `legacy-review:${'a'.repeat(64)}`,
    lastVerifiedAt: new Date(),
  }), true);
  assert.equal(isAcceptedNonReviewedPromotionState({
    isActive: false,
    verificationStatus: 'RETIRED',
    verificationMethod: 'legacy-retirement:synthetic-source-record',
    lastVerifiedAt: null,
  }), true);
  assert.equal(isManagedLegacyRetirementState({
    isActive: false,
    verificationStatus: 'RETIRED',
    verificationMethod: 'legacy-retirement:synthetic-source-record',
    lastVerifiedAt: null,
  }), true);
});

test('promotion rejects arbitrary or contradictory retirement states', () => {
  assert.equal(isAcceptedNonReviewedPromotionState({
    isActive: false,
    verificationStatus: 'RETIRED',
    verificationMethod: 'manual-retirement',
    lastVerifiedAt: null,
  }), false);
  assert.equal(isManagedLegacyRetirementState({
    isActive: false,
    verificationStatus: 'RETIRED',
    verificationMethod: `legacy-review:${'a'.repeat(64)}`,
    lastVerifiedAt: null,
  }), false);
  assert.equal(isAcceptedNonReviewedPromotionState({
    isActive: true,
    verificationStatus: 'RETIRED',
    verificationMethod: 'legacy-retirement:synthetic-source-record',
    lastVerifiedAt: null,
  }), false);
  assert.equal(isAcceptedNonReviewedPromotionState({
    isActive: false,
    verificationStatus: 'RETIRED',
    verificationMethod: null,
    lastVerifiedAt: null,
  }), false);
});
