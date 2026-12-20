// eslint-disable-next-line no-restricted-imports -- this file is the wrapper
import { Trans as BaseTrans } from 'react-i18next';

type TransProps = Parameters<typeof BaseTrans>[0];

/**
 * The app's <Trans>: use it instead of react-i18next's.
 *
 * Interpolated values (product, client, company names…) are escaped before
 * <Trans> parses the markup of the sentence, then shown as plain text. With
 * the library defaults a name such as "Crème <50ml>" loses part of its text,
 * and "<i>x</i>" is rendered as markup.
 */
function SafeTrans({ tOptions, ...props }: TransProps) {
  return (
    <BaseTrans
      shouldUnescape
      {...props}
      tOptions={{
        ...tOptions,
        interpolation: { ...tOptions?.interpolation, escapeValue: true },
      }}
    />
  );
}

export const Trans = SafeTrans as typeof BaseTrans;
