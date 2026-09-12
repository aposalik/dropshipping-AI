// Shared country → VO language mapping used by the Templates flow.
// Language is what we tell Veo to speak; countryAccent describes the cadence.

export interface CountryOption {
  code: string;              // ISO-3166 alpha-2
  label: string;             // English name shown in dropdowns
  flag: string;              // emoji
  voLanguage: string;        // language name for the VO prompt
  countryAccent: string;     // accent/cadence descriptor
}

export const COUNTRIES: CountryOption[] = [
  { code: 'US', label: 'United States', flag: '🇺🇸', voLanguage: 'American English',    countryAccent: 'natural upbeat American' },
  { code: 'GB', label: 'United Kingdom', flag: '🇬🇧', voLanguage: 'British English',    countryAccent: 'friendly British' },
  { code: 'CA', label: 'Canada',         flag: '🇨🇦', voLanguage: 'Canadian English',   countryAccent: 'warm Canadian' },
  { code: 'AU', label: 'Australia',      flag: '🇦🇺', voLanguage: 'Australian English', countryAccent: 'casual Australian' },
  { code: 'DE', label: 'Germany',        flag: '🇩🇪', voLanguage: 'German',             countryAccent: 'natural conversational German' },
  { code: 'FR', label: 'France',         flag: '🇫🇷', voLanguage: 'French',             countryAccent: 'natural Parisian French' },
  { code: 'IT', label: 'Italy',          flag: '🇮🇹', voLanguage: 'Italian',            countryAccent: 'natural conversational Italian' },
  { code: 'ES', label: 'Spain',          flag: '🇪🇸', voLanguage: 'Spanish',            countryAccent: 'Castilian Spanish' },
  { code: 'MX', label: 'Mexico',         flag: '🇲🇽', voLanguage: 'Spanish',            countryAccent: 'Mexican Spanish' },
  { code: 'BR', label: 'Brazil',         flag: '🇧🇷', voLanguage: 'Brazilian Portuguese', countryAccent: 'warm Brazilian Portuguese' },
  { code: 'PT', label: 'Portugal',       flag: '🇵🇹', voLanguage: 'European Portuguese', countryAccent: 'natural European Portuguese' },
  { code: 'NL', label: 'Netherlands',    flag: '🇳🇱', voLanguage: 'Dutch',              countryAccent: 'natural Dutch' },
  { code: 'SE', label: 'Sweden',         flag: '🇸🇪', voLanguage: 'Swedish',            countryAccent: 'natural Swedish' },
  { code: 'NO', label: 'Norway',         flag: '🇳🇴', voLanguage: 'Norwegian',          countryAccent: 'natural Norwegian' },
  { code: 'DK', label: 'Denmark',        flag: '🇩🇰', voLanguage: 'Danish',             countryAccent: 'natural Danish' },
  { code: 'PL', label: 'Poland',         flag: '🇵🇱', voLanguage: 'Polish',             countryAccent: 'natural Polish' },
  { code: 'TR', label: 'Türkiye',        flag: '🇹🇷', voLanguage: 'Turkish',            countryAccent: 'natural Istanbul-cadence Turkish' },
  { code: 'SA', label: 'Saudi Arabia',   flag: '🇸🇦', voLanguage: 'Modern Standard Arabic', countryAccent: 'clear Gulf Arabic' },
  { code: 'AE', label: 'UAE',            flag: '🇦🇪', voLanguage: 'Modern Standard Arabic', countryAccent: 'clear Gulf Arabic' },
  { code: 'EG', label: 'Egypt',          flag: '🇪🇬', voLanguage: 'Egyptian Arabic',     countryAccent: 'natural Egyptian Arabic' },
  { code: 'JP', label: 'Japan',          flag: '🇯🇵', voLanguage: 'Japanese',           countryAccent: 'natural conversational Japanese' },
  { code: 'KR', label: 'South Korea',    flag: '🇰🇷', voLanguage: 'Korean',             countryAccent: 'natural conversational Korean' },
  { code: 'IN', label: 'India',          flag: '🇮🇳', voLanguage: 'Indian English',     countryAccent: 'warm Indian English' },
  { code: 'ID', label: 'Indonesia',      flag: '🇮🇩', voLanguage: 'Bahasa Indonesia',   countryAccent: 'natural conversational Indonesian' },
];

export function getCountry(code: string): CountryOption {
  return COUNTRIES.find(c => c.code === code) ?? COUNTRIES[0];
}
