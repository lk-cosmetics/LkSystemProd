import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import i18n, { applyLanguage, withFrenchMany } from './index';
import { resources } from './resources';
import { Trans } from './Trans';

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out.set(path, value);
    else for (const [k, v] of leaves(value, path)) out.set(k, v);
  }
  return out;
}

const placeholders = (text: string) => [...text.matchAll(/{{\s*([\w.]+)\s*(?:,[^}]*)?}}/g)].map(m => m[1]).sort();

describe('translations', () => {
  for (const ns of Object.keys(resources.en) as (keyof typeof resources.en)[]) {
    it(`${ns}: French has every English key, filled, with the same placeholders`, () => {
      const en = leaves(resources.en[ns] as Tree);
      const fr = leaves(resources.fr[ns] as Tree);
      expect([...fr.keys()].sort()).toEqual([...en.keys()].sort());
      for (const [key, text] of en) {
        const french = fr.get(key) ?? '';
        expect(french.trim(), `${ns}:${key} is empty in French`).not.toBe('');
        expect(text.trim(), `${ns}:${key} is empty in English`).not.toBe('');
        expect(placeholders(french), `${ns}:${key} placeholders`).toEqual(placeholders(text));
      }
    });
  }
});

describe('language switch', () => {
  it('switches the interface and the document language', () => {
    applyLanguage('en');
    expect(i18n.t('actions.save')).toBe('Save');
    expect(document.documentElement.lang).toBe('en');
    applyLanguage('fr');
    expect(i18n.t('actions.save')).toBe('Enregistrer');
    expect(document.documentElement.lang).toBe('fr');
    expect(localStorage.getItem('language')).toBe('fr');
  });

  it('shows French plurals for 1 000 000 instead of the raw key', () => {
    i18n.addResources('fr', 'common', withFrenchMany({ test_one: '{{count}} ligne', test_other: '{{count}} lignes' }));
    applyLanguage('fr');
    // @ts-expect-error test-only key
    expect(i18n.t('test', { count: 1000000 })).toBe('1000000 lignes');
    // @ts-expect-error test-only key
    expect(i18n.t('test', { count: 0 })).toBe('0 ligne');
  });
});

describe('withFrenchMany', () => {
  it('adds "many" next to every "other", nested too, without overriding', () => {
    expect(withFrenchMany({ a_one: 'x', a_other: 'y', b: { c_other: 'z' }, d_other: 'o', d_many: 'm' })).toEqual({
      a_one: 'x', a_other: 'y', a_many: 'y', b: { c_other: 'z', c_many: 'z' }, d_other: 'o', d_many: 'm',
    });
  });
});

describe('Trans', () => {
  it('shows names exactly as typed, even with < > or &', () => {
    i18n.addResource('en', 'common', 'zzTransProbe', 'Delete <b>{{name}}</b>?');
    applyLanguage('en');
    const render = (name: string) => renderToStaticMarkup(
      // @ts-expect-error -- probe key added at run time, not in the typed resources
      <Trans i18nKey="zzTransProbe" values={{ name }} components={{ b: <strong /> }} />,
    );
    expect(render('Crème <50ml> & co')).toBe('Delete <strong>Crème &lt;50ml&gt; &amp; co</strong>?');
    expect(render('<i>x</i>')).toBe('Delete <strong>&lt;i&gt;x&lt;/i&gt;</strong>?');
    expect(render('Tom & Jerry')).toBe('Delete <strong>Tom &amp; Jerry</strong>?');
  });
});
