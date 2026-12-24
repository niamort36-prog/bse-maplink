import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import fr from './fr.json';
import en from './en.json';

export const LANGUAGES = ['fr', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Typographie française : « : », « ? », « » » ou une unité ne passent jamais seuls à la ligne (espaces insécables). */
export const unbreakable = <T extends object>(texts: T): T =>
  JSON.parse(JSON.stringify(texts).replace(/ (?=[:;?!»])|(?<=«) |(?<=\d|\}\}) (?=(?:h|min|s|m|km|%)(?![\p{L}\d]))/gu, '\u00a0')) as T;

/** Le français est la langue par défaut et la langue de référence (DECISIONS D11). */
export function initI18n(language: Language): typeof i18n {
  void i18n.use(initReactI18next).init({
    resources: { fr: { translation: unbreakable(fr) }, en: { translation: en } },
    lng: language,
    fallbackLng: 'fr',
    interpolation: { escapeValue: false },
  });
  return i18n;
}

export default i18n;
