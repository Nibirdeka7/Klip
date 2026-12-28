'use client';

import {AlertCircle, Loader2} from 'lucide-react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useState, type FormEvent} from 'react';

import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {authClient} from '@/lib/auth-client';
import {signInSchema, signUpSchema} from '@/lib/types';

type Mode = 'sign-in' | 'sign-up';
type FieldErrors = Partial<Record<'name' | 'email' | 'password', string>>;

const COPY: Record<
  Mode,
  {
    title: string;
    subtitle: string;
    submit: string;
    switchText: string;
    switchCta: string;
    switchHref: string;
  }
> = {
  'sign-in': {
    title: 'Sign in to Klip',
    subtitle: 'Enter your credentials to continue.',
    submit: 'Sign in',
    switchText: "Don't have an account?",
    switchCta: 'Sign up',
    switchHref: '/sign-up',
  },
  'sign-up': {
    title: 'Create your account',
    subtitle: 'Set up your Klip workspace.',
    submit: 'Create account',
    switchText: 'Already have an account?',
    switchCta: 'Sign in',
    switchHref: '/sign-in',
  },
};

export function AuthForm({mode}: {mode: Mode}) {
  const router = useRouter();
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const copy = COPY[mode];

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const parsed =
      mode === 'sign-up'
        ? ({mode, result: signUpSchema.safeParse(values)} as const)
        : ({mode, result: signInSchema.safeParse(values)} as const);
    if (!parsed.result.success) {
      setFieldErrors(toFieldErrors(parsed.result.error.issues));
      return;
    }
    setFieldErrors({});
    setPending(true);
    const {error} =
      parsed.mode === 'sign-up'
        ? await authClient.signUp(parsed.result.data)
        : await authClient.signIn(parsed.result.data);
    setPending(false);
    if (error) {
      setFormError(error.message ?? 'Something went wrong. Try again.');
      return;
    }
    router.push('/dashboard');
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <div className="space-y-1">
        <h1 className="text-[18px] font-medium tracking-[-0.02em] text-[#EDEDED]">{copy.title}</h1>
        <p className="text-[13px] text-zinc-400">{copy.subtitle}</p>
      </div>

      <div className="flex flex-col gap-3.5">
        {mode === 'sign-up' && (
          <Field
            label="Name"
            name="name"
            placeholder="Alex Rivera"
            autoComplete="name"
            error={fieldErrors.name}
          />
        )}
        <Field
          label="Email"
          name="email"
          type="email"
          placeholder="you@company.com"
          autoComplete="email"
          error={fieldErrors.email}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          placeholder="••••••••"
          autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
          error={fieldErrors.password}
        />
      </div>

      {formError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
          <span>{formError}</span>
        </div>
      )}

      <Button type="submit" size="md" disabled={pending} className="w-full">
        {pending && <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />}
        {pending ? 'Please wait…' : copy.submit}
      </Button>

      <p className="text-center text-xs text-zinc-500">
        {copy.switchText}{' '}
        <Link
          href={copy.switchHref}
          className="font-medium text-zinc-300 underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#EDEDED] hover:decoration-white/40"
        >
          {copy.switchCta}
        </Link>
      </p>
    </form>
  );
}

const FIELD_NAMES = new Set<string>(['name', 'email', 'password']);

function isFieldName(key: unknown): key is keyof FieldErrors {
  return typeof key === 'string' && FIELD_NAMES.has(key);
}

function toFieldErrors(issues: ReadonlyArray<{path: PropertyKey[]; message: string}>) {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    const key = issue.path[0];
    if (isFieldName(key)) errors[key] ??= issue.message;
  }
  return errors;
}

interface FieldProps {
  label: string;
  name: string;
  type?: string;
  placeholder?: string;
  autoComplete?: string;
  error?: string;
}

function Field({label, name, type = 'text', placeholder, autoComplete, error}: FieldProps) {
  const errorId = `${name}-error`;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name}
        name={name}
        type={type}
        placeholder={placeholder}
        autoComplete={autoComplete}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      {error && (
        <p id={errorId} className="text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
