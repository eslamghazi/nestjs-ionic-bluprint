import { useCallback, useMemo, useState } from 'react';
import { z, type ZodType } from 'zod';
import i18n from '../i18n';
import { useHoldUpdate } from '../pwa';

export type FieldKind = 'text' | 'email' | 'number' | 'boolean' | 'select' | 'date' | 'url' | 'uuid';
export interface FieldInfo {
  name: string;
  kind: FieldKind;
  required: boolean;
  min?: number;
  max?: number;
  options?: string[];
}

/** What a form needs to know about each field of a Zod object schema, so a screen can be generated from the same schema the server checks. */
export function describeSchema(schema: ZodType): FieldInfo[] {
  const js = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as { properties?: Record<string, Record<string, unknown>>; required?: string[] };
  return Object.entries(js.properties ?? {}).map(([name, p]) => {
    const t = (p.type ?? (Array.isArray(p.anyOf) ? (p.anyOf as { type?: string }[]).find((x) => x.type)?.type : undefined)) as string | undefined;
    const kind: FieldKind = p.enum ? 'select' : t === 'number' || t === 'integer' ? 'number' : t === 'boolean' ? 'boolean' : p.format === 'email' ? 'email' : p.format === 'uuid' ? 'uuid' : p.format === 'uri' ? 'url' : p.format === 'date-time' || p.format === 'date' ? 'date' : 'text';
    return {
      name,
      kind,
      required: (js.required ?? []).includes(name),
      min: (p.minLength ?? p.minimum) as number | undefined,
      max: (p.maxLength ?? p.maximum) as number | undefined,
      options: p.enum as string[] | undefined,
    };
  });
}

/** Zod's English messages are replaced with the app's language. Keys live under `form.errors` in src/locales. */
export function messageFor(issue: z.core.$ZodIssue): string {
  const t = i18n.t.bind(i18n);
  switch (issue.code) {
    case 'too_small':
      return issue.origin === 'string' && Number(issue.minimum) <= 1 ? t('form.errors.required') : t('form.errors.tooSmall', { min: String(issue.minimum) });
    case 'too_big':
      return t('form.errors.tooBig', { max: String(issue.maximum) });
    case 'invalid_format':
      return t(`form.errors.format.${issue.format}`, { defaultValue: t('form.errors.invalid') });
    case 'invalid_type':
      return t('form.errors.required');
    default:
      return t('form.errors.invalid');
  }
}

type Values = Record<string, unknown>;

/**
 * Form state validated by the same schema the server uses:
 *
 *   const f = useZodForm(createSchema, { name: '' });
 *   <input {...f.field('name')} />   // value, onChange, name, aria-invalid, plus f.errors.name
 *   <form onSubmit={f.submit((data) => create.mutateAsync(data))}>
 *
 * Errors show for a field after it was touched or after a submit attempt. While there are unsaved edits
 * an app update waits (see useHoldUpdate). Server errors can be put on fields with `f.setErrors`.
 */
export function useZodForm<S extends ZodType>(schema: S, initial: Partial<z.input<S>> = {}) {
  const [values, setValues] = useState<Values>(initial as Values);
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [baseline, setBaseline] = useState<Values>(initial as Values);

  const parsed = useMemo(() => schema.safeParse(values), [schema, values]);
  const all = useMemo(() => {
    const out: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) out[String(i.path[0] ?? '')] ??= messageFor(i);
    return out;
  }, [parsed]);
  const errors = useMemo(() => {
    const shown: Record<string, string> = { ...serverErrors };
    for (const [k, v] of Object.entries(all)) if (submitted || touched.has(k)) shown[k] ??= v;
    return shown;
  }, [all, serverErrors, submitted, touched]);

  const dirty = JSON.stringify(values) !== JSON.stringify(baseline);
  useHoldUpdate(dirty);

  const set = useCallback((name: string, value: unknown) => {
    setValues((v) => ({ ...v, [name]: value }));
    setServerErrors((e) => (name in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== name)) : e));
  }, []);

  return {
    values,
    errors,
    valid: parsed.success,
    dirty,
    set,
    setErrors: setServerErrors,
    /** Spread on an input/select/checkbox. Empty text becomes undefined so optional fields validate as "not given". */
    field: (name: string) => ({
      name,
      value: (values[name] as string | number | undefined) ?? '',
      'aria-invalid': !!errors[name] || undefined,
      onChange: (e: { target: { value: string; type?: string; checked?: boolean } }) => set(name, e.target.type === 'checkbox' ? e.target.checked : e.target.value === '' ? undefined : e.target.type === 'number' ? Number(e.target.value) : e.target.value),
      onBlur: () => setTouched((t) => new Set(t).add(name)),
    }),
    /** Wraps a submit handler: validates first, passes the parsed (typed) data, and marks the form clean when it resolves. */
    submit: (handler: (data: z.output<S>) => unknown | Promise<unknown>) => async (e?: { preventDefault?: () => void }) => {
      e?.preventDefault?.();
      setSubmitted(true);
      const r = schema.safeParse(values);
      if (!r.success) return;
      await handler(r.data);
      setBaseline(values);
    },
    reset: (next: Partial<z.input<S>> = initial) => {
      setValues(next as Values);
      setBaseline(next as Values);
      setTouched(new Set());
      setSubmitted(false);
      setServerErrors({});
    },
  };
}
