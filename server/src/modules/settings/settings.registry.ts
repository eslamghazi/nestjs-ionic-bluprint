import { z, type ZodType } from 'zod';

interface SettingDef<T extends ZodType = ZodType> {
  schema: T;
  default: z.infer<T>;
  /** Readable without signing in (e.g. by the login screen). Everything else needs `settings.manage`. */
  public: boolean;
}

const def = <T extends ZodType>(d: SettingDef<T>) => d;

/**
 * Every setting the app knows: key -> schema, default, visibility. Unknown keys are rejected,
 * so a setting cannot exist without being declared here. To add one: add a line.
 */
export const SETTINGS = {
  'general.appName': def({
    schema: z.object({ ar: z.string().trim().min(1).max(100), en: z.string().trim().min(1).max(100) }),
    default: { ar: 'التطبيق', en: 'App' },
    public: true,
  }),
  /** Printed at the bottom of every exported file. */
  'general.footer': def({
    schema: z.object({ ar: z.string().trim().min(1).max(200), en: z.string().trim().min(1).max(200) }),
    default: { ar: 'بُني بواسطة فريقنا', en: 'Built by our team' },
    public: true,
  }),
  'general.maintenanceMode': def({ schema: z.boolean(), default: false, public: true }),
} as const;

export type SettingKey = keyof typeof SETTINGS;
export const SETTING_KEYS = Object.keys(SETTINGS) as [SettingKey, ...SettingKey[]];
