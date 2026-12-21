import 'i18next';
import type { resources } from './resources';

// Type-checked keys: `t('orders:title')` fails to compile if the key is not in
// the English file.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'common';
    resources: (typeof resources)['en'];
  }
}
