export type PublicNationProfile = {
  canonical_leader: string;
  flag_url: string;
  lore: string;
};

export const emptyPublicNationProfile: PublicNationProfile = {
  canonical_leader: "",
  flag_url: "",
  lore: ""
};

export function parsePublicNationProfile(raw: unknown): PublicNationProfile {
  const source = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const nested = source.nation_profile && typeof source.nation_profile === "object" && !Array.isArray(source.nation_profile)
    ? source.nation_profile as Record<string, unknown>
    : source.public_profile && typeof source.public_profile === "object" && !Array.isArray(source.public_profile)
      ? source.public_profile as Record<string, unknown>
      : source;
  return {
    canonical_leader: typeof nested.canonical_leader === "string"
      ? nested.canonical_leader
      : typeof nested.canonicalLeader === "string"
        ? nested.canonicalLeader
        : "",
    flag_url: typeof nested.flag_url === "string"
      ? nested.flag_url
      : typeof nested.flagUrl === "string"
        ? nested.flagUrl
        : "",
    lore: typeof nested.lore === "string"
      ? nested.lore
      : typeof nested.description === "string"
        ? nested.description
        : ""
  };
}

export function cleanPublicNationProfile(profile: Partial<PublicNationProfile>): PublicNationProfile {
  return {
    canonical_leader: String(profile.canonical_leader ?? "").trim().slice(0, 120),
    flag_url: String(profile.flag_url ?? "").trim().slice(0, 1_000_000),
    lore: String(profile.lore ?? "").trim().slice(0, 4000)
  };
}
