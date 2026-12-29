export type AiAvailability = {
  available: boolean;
  reason: string | null;
  policyVersion: string;
};

export const unavailableAiRegion: AiAvailability = {
  available: false,
  reason: 'ai_region_check_unavailable',
  policyVersion: 'unknown',
};

export function parseAiAvailability(value: unknown): AiAvailability {
  if (!value || typeof value !== 'object') return unavailableAiRegion;
  const result = value as Partial<AiAvailability>;
  if (typeof result.available !== 'boolean' || typeof result.policyVersion !== 'string'
    || !result.policyVersion.trim() || (result.available && result.reason !== null)
    || (!result.available && typeof result.reason !== 'string')) return unavailableAiRegion;
  return result as AiAvailability;
}

export function isAiRegionRejection(status: number, code: unknown): boolean {
  if (status === 403) return code === 'ai_region_unsupported' || code === 'ai_region_unverified';
  return status === 503 && code === 'ai_region_check_unavailable';
}

export function aiRegionMessage(reason: string | null, showCredits = true): string {
  const suffix = showCredits ? ' Your boards and existing credits are unchanged.' : '';
  if (reason === 'ai_region_unsupported') return "Kora isn't available in your current region." + suffix;
  if (reason === 'ai_region_unverified') return "Kora couldn't verify your current region." + suffix;
  return "Kora's regional availability check is temporarily unavailable. Please try again later.";
}
