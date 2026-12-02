type Dictionary = Record<string, string>;
export type Language = 'zh' | 'en';
export type LanguagePreference = 'auto' | Language;
export type TranslationValues = Record<string, string | number>;

// Reuse the extension dictionaries registered with Cocos; manual overrides stay local to this panel.
const dictionaries: Record<Language, Dictionary> = {
    zh: require('../../../i18n/zh'),
    en: require('../../../i18n/en'),
};
export const languageStorageKey = 'plist-split-image.language';
let preference: LanguagePreference = 'auto';

export function resolveLanguage(editorLanguage: string, selected: LanguagePreference = 'auto'): Language {
    if (selected !== 'auto') { return selected; }
    return /^zh(?:[-_]|$)/i.test(editorLanguage) ? 'zh' : 'en';
}

export function getLanguagePreference(): LanguagePreference { return preference; }

export function setLanguagePreference(value: string): void {
    preference = value === 'zh' || value === 'en' ? value : 'auto';
}

function editorLanguage(): string {
    return typeof Editor !== 'undefined' && Editor.I18n?.getLanguage ? Editor.I18n.getLanguage() : 'en';
}

export function getLanguage(): Language { return resolveLanguage(editorLanguage(), preference); }

export function t(key: string, values: TranslationValues = {}): string {
    const nativeLanguage = editorLanguage();
    const language = resolveLanguage(nativeLanguage, preference);
    const fullKey = `plist-split-image.${key}`;
    if (nativeLanguage === language && typeof Editor !== 'undefined' && Editor.I18n?.t) {
        const translated = Editor.I18n.t(fullKey, values);
        if (translated && translated !== fullKey && translated !== `i18n:${fullKey}`) { return translated; }
    }
    // Cocos exposes only the current locale through t(). Overrides and Chinese locale variants
    // read the same registered data, without calling Editor.I18n.select() for the whole editor.
    const message = dictionaries[language][key] ?? dictionaries.en[key] ?? fullKey;
    return message.replace(/\{(\w+)\}/g, (token, name) => Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : token);
}

export class LocalizedError extends Error {
    constructor(readonly key: string, readonly values: TranslationValues = {}) {
        super(t(key, values));
        this.name = 'LocalizedError';
    }
}

export function errorMessage(error: unknown): string {
    return error instanceof LocalizedError ? t(error.key, error.values) : error instanceof Error ? error.message : String(error);
}

export function translateElement(root: HTMLElement): void {
    const selector = '[data-i18n], [data-i18n-title], [data-i18n-aria-label]';
    for (const element of [root, ...Array.from(root.querySelectorAll<HTMLElement>(selector))]) {
        const text = element.getAttribute('data-i18n');
        if (text) { element.textContent = t(text); }
        for (const attribute of ['title', 'aria-label']) {
            const key = element.getAttribute(`data-i18n-${attribute}`);
            if (key) { element.setAttribute(attribute, t(key)); }
        }
    }
}
