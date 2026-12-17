import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_PARTNER_SETTINGS,
  partnerService,
  type PartnerSettings,
} from '@/services/partner.service';

/** The company's tax defaults for partner documents (server defaults until loaded). */
export function usePartnerSettings() {
  const [settings, setSettings] = useState<PartnerSettings>(DEFAULT_PARTNER_SETTINGS);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    try {
      setSettings(await partnerService.getSettings());
    } catch {
      // Keep the defaults: the server applies its own anyway.
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { settings, setSettings, loaded, reload };
}
