import type { FormEvent } from 'react';
import signupBackground from '../../Signup.png';

import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { Sprout, Loader2, Eye, EyeOff } from 'lucide-react';

export default function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [stage, setStage] = useState(0);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [cooperativeCode, setCooperativeCode] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState('en');
  const [preferredChannel, setPreferredChannel] = useState('in_app');
  const [preferredContactTime, setPreferredContactTime] = useState('');
  const [decisionStyle, setDecisionStyle] = useState('unknown');
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [proactiveContactConsent, setProactiveContactConsent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setMessage('');

    const normalizedEmail = email.normalize('NFKC').trim().toLowerCase();
    const normalizedFullName = fullName.normalize('NFKC').replace(/[<>\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
    const normalizedCooperativeCode = cooperativeCode.normalize('NFKC').replace(/[<>\u0000-\u001f\u007f]/g, '').trim().toUpperCase();
    const normalizedPhone = phoneNumber.normalize('NFKC').replace(/[\s().-]/g, '');

    if (mode === 'register') {
      if (normalizedFullName.length < 2 || normalizedFullName.length > 80) {
        setError('Enter a name between 2 and 80 characters.');
        return;
      }
      if (normalizedCooperativeCode.length < 3 || normalizedCooperativeCode.length > 40) {
        setError('Enter a valid cooperative code.');
        return;
      }
      if (password.length < 12 || password.length > 128) {
        setError('Use a password between 12 and 128 characters.');
        return;
      }
      if (normalizedPhone && !/^\+[1-9][0-9]{7,14}$/.test(normalizedPhone)) {
        setError('Enter your phone number in international format, for example +2567XXXXXXXX.');
        return;
      }
    }
    setLoading(true);

    try {
      if (mode === 'register') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: normalizedEmail,
          password,
          options: {
            emailRedirectTo: window.location.origin,
        data: {
              full_name: normalizedFullName,
              cooperative_code: normalizedCooperativeCode,
              phone_number: normalizedPhone,
              preferred_language: preferredLanguage,
              preferred_channel: preferredChannel,
              preferred_contact_time: preferredContactTime,
              decision_style: decisionStyle,
              privacy_consent: privacyConsent,
              proactive_contact_consent: proactiveContactConsent,
            },
          },
        });

        if (signUpError) throw signUpError;

        // Supabase may return an empty identities array for an existing email
        // instead of an error, to avoid revealing whether an account exists.
        // Treat that response as a duplicate registration, never as success.
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          throw new Error('User already registered');
        }

        if (data.session) {
          setMessage('Account created successfully. Opening Omulimi…');
        } else {
          setMessage(
            'Registration received. Check your email to verify your account, then sign in.'
          );
          setMode('login');
        }
      } else {
        const { error: signInError } =
          await supabase.auth.signInWithPassword({
            email: normalizedEmail,
            password,
          });

        if (signInError) throw signInError;
        setMessage('Signed in successfully. Opening Omulimi…');
      }
    } catch (err: unknown) {
      const rawMessage = err instanceof Error ? err.message : '';
      const normalizedMessage = rawMessage.toLowerCase();

      if (normalizedMessage.includes('privacy consent is required')) {
        setError('Please agree to the account and farm information notice to create your account.');
      } else if (normalizedMessage.includes('phone number must use international format')) {
        setError('Enter your phone number in international format, for example +2567XXXXXXXX.');
      } else if (normalizedMessage.includes('whatsapp contact requires a phone number and consent')) {
        setError('WhatsApp updates need your phone number and your permission.');
      } else if (
        normalizedMessage.includes('a valid cooperative code is required') ||
        normalizedMessage.includes('database error saving new user') ||
        normalizedMessage.includes('error creating user')
      ) {
        setError('Omulimi could not verify your cooperative registration. Check the code with your cooperative and try again. No farmer account has been created.');
      } else if (normalizedMessage.includes('full name is required')) {
        setError('Please enter your full name.');
      } else if (
        normalizedMessage.includes('user already registered') ||
        normalizedMessage.includes('already been registered')
      ) {
        setError('This email already has an account. Sign in with your existing password instead.');
        setMode('login');
      } else if (normalizedMessage.includes('invalid login credentials')) {
        setError('The email or password is incorrect.');
      } else if (normalizedMessage.includes('email not confirmed')) {
        setError('Please verify your email before signing in.');
      } else {
        setError('We couldn’t complete your request. Check your connection and try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative isolate flex min-h-[100dvh] items-center justify-center overflow-hidden bg-[#0E2319] px-4 py-8 font-sans text-white sm:py-12">
      <img src={signupBackground} alt="Lush green farmland in Uganda" className="absolute inset-0 -z-20 h-full w-full object-cover object-center" />
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(135deg,rgba(5,20,13,0.78)_0%,rgba(8,30,19,0.56)_48%,rgba(5,20,13,0.82)_100%)]" />
      <div className="w-full max-w-md rounded-[28px] border border-white/35 bg-white/[0.12] p-6 shadow-[0_24px_90px_rgba(0,0,0,0.28)] ring-1 ring-inset ring-white/10 backdrop-blur-[28px] sm:p-9">
        <div className="flex items-center gap-3 mb-8">
          <div className="rounded-2xl border border-white/15 bg-white/10 p-3 text-[#8BCB91] backdrop-blur-xl">
            <Sprout className="h-7 w-7" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">Omulimi</h1>
            <p className="text-sm text-white/65">Farm guidance, made simple.</p>
          </div>
        </div>

        <h2 className="text-xl font-bold text-white">
          {mode === 'register' ? 'Join Omulimi' : 'Welcome back'}
        </h2>
        <p className="mb-6 mt-2 text-sm leading-6 text-white/70">
          {mode === 'register'
            ? 'Use your cooperative code to register.'
            : 'Sign in to open your farm.'}
        </p>

        {mode === 'register' && <div className="mb-5">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#B9DCC0]"><span>STEP {stage + 1} OF 4</span><span>{['Farmer identity','Contact & language','Communication consent','Account security'][stage]}</span></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-[#70BD78] transition-all" style={{ width: `${((stage + 1) / 4) * 100}%` }}/></div>
        </div>}
        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && stage === 0 && (
            <>
              <div>
                <label htmlFor="fullName" className="mb-1 block text-sm font-medium text-white/85">
                  Your name
                </label>
                <input
                  id="fullName"
                  required
                  maxLength={80}
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                  placeholder="Your full name"
                />
              </div>

              <div>
                <label htmlFor="cooperativeCode" className="mb-1 block text-sm font-medium text-white/85">
                  Cooperative code
                </label>
                <input
                  id="cooperativeCode"
                  required
                  maxLength={40}
                  autoComplete="off"
                  value={cooperativeCode}
                  onChange={(e) => setCooperativeCode(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                  placeholder="Enter your cooperative code"
                  aria-describedby="cooperativeCodeHelp"
                />
                <p id="cooperativeCodeHelp" className="mt-1 text-xs leading-5 text-white/55">
                  Omulimi checks this code against active cooperatives before your farmer account is created.
                </p>
              </div>
            </>
          )}

          {mode === 'register' && stage === 1 && (
            <>
              <div>
                <label htmlFor="phoneNumber" className="mb-1 block text-sm font-medium text-white/85">
                  Phone number (optional)
                </label>
                <input
                  id="phoneNumber"
                  type="tel"
                  maxLength={16}
                  autoComplete="tel"
                  required={preferredChannel === 'whatsapp'}
                  pattern="^\\+[1-9][0-9]{7,14}$"
                  title="Use international format, for example +2567XXXXXXXX"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                  placeholder="+2567XXXXXXXX"
                />
                <p className="mt-1 text-xs leading-5 text-white/55">Use the international format if you want WhatsApp updates.</p>
              </div>

              <div>
                <label htmlFor="preferredLanguage" className="mb-1 block text-sm font-medium text-white/85">
                  Preferred language
                </label>
                <select
                  id="preferredLanguage"
                  value={preferredLanguage}
                  onChange={(e) => setPreferredLanguage(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                >
                  <option value="en">English</option>
                  <option value="lg">Luganda</option>
                  <option value="ach">Luo / Acholi</option>
                  <option value="nyn">Runyakitara</option>
                  <option value="teo">Ateso</option>
                  <option value="other">Other</option>
                  <option value="cgg">Rukiga</option>
                  <option value="sw">Swahili</option>
                </select>
                <p className="mt-1 text-xs leading-5 text-white/55">Some Kato replies may still appear in English while language support is being improved.</p>
              </div>

              <div>
                <label htmlFor="decisionStyle" className="mb-1 block text-sm font-medium text-white/85">
                  Do you make farming decisions alone or with someone?
                </label>
                <select
                  id="decisionStyle"
                  value={decisionStyle}
                  onChange={(e) => setDecisionStyle(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                >
                  <option value="unknown">I don't know / skip</option>
                  <option value="alone">I decide alone</option>
                  <option value="with_someone">I decide with someone</option>
                </select>
              </div>

            </>
          )}
          {mode === 'register' && stage === 2 && (
            <>
              <div>
                <label htmlFor="preferredChannel" className="mb-1 block text-sm font-medium text-white/85">
                  How should Omulimi contact you?
                </label>
                <select
                  id="preferredChannel"
                  value={preferredChannel}
                  onChange={(e) => {
                    setPreferredChannel(e.target.value);
                    if (e.target.value === 'none') setProactiveContactConsent(false);
                  }}
                  className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                >
                  <option value="in_app">Inside Omulimi</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="none">I will come to Kato myself</option>
                </select>
              </div>

              <div>
                <label htmlFor="preferredContactTime" className="mb-1 block text-sm font-medium text-white/85">
                  Best time to receive updates (optional)
                </label>
                <select
                  id="preferredContactTime"
                  value={preferredContactTime}
                  onChange={(e) => setPreferredContactTime(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                >
                  <option value="">I don't know / skip</option>
                  <option value="08:00">Morning</option>
                  <option value="12:00">Midday</option>
                  <option value="18:00">Evening</option>
                </select>
              </div>

              <label className="flex items-start gap-3 text-sm leading-5 text-white/75">
                <input
                  type="checkbox"
                  required
                  checked={privacyConsent}
                  onChange={(e) => setPrivacyConsent(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#70BD78]"
                />
                <span>I agree that Omulimi can use the farm and account information I provide to deliver farm guidance and operate my account.</span>
              </label>

              <label className="flex items-start gap-3 text-sm leading-5 text-white/75">
                <input
                  type="checkbox"
                  required={preferredChannel === 'whatsapp'}
                  disabled={preferredChannel === 'none'}
                  checked={proactiveContactConsent}
                  onChange={(e) => setProactiveContactConsent(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#70BD78]"
                />
                <span>I agree to receive proactive farming updates through my selected contact channel.</span>
              </label>

            </>
          )}

          {(mode === 'login' || stage === 3) && <>
          <div>
            <label htmlFor="email" className="mb-1 block text-sm font-medium text-white/85">
              Email
            </label>
            <input
              id="email"
              type="email"
              maxLength={254}
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-1 block text-sm font-medium text-white/85">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={mode === 'register' ? 12 : 6}
                maxLength={128}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 pr-12 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                placeholder={mode === 'register' ? 'At least 12 characters' : 'Your password'}
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-white/65"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>
          </>}

          {error && (
            <p role="alert" className="rounded-xl border border-rose-300/30 bg-rose-500/15 p-3 text-sm text-rose-100 backdrop-blur-xl">
              {error}
            </p>
          )}

          {message && (
            <p role="status" className="rounded-xl border border-[#8BCB91]/25 bg-[#8BCB91]/10 p-3 text-sm text-[#D8F0DB] backdrop-blur-xl">
              {message}
            </p>
          )}

          {mode === 'register' && stage < 3 ? (
            <div className="flex gap-3">
              {stage > 0 && <button type="button" onClick={() => { setError(''); setStage(current => current - 1); }} className="flex-1 rounded-xl border border-white/20 bg-white/[0.08] py-3 font-semibold text-white/85 backdrop-blur-xl transition hover:bg-white/[0.14]">Back</button>}
              <button type="button" onClick={() => {
                setError('');
                if (stage === 0 && (!fullName.trim() || !cooperativeCode.trim())) {
                  setError('Enter your name and cooperative code to continue.');
                  return;
                }
                if (stage === 2) {
                  if (!privacyConsent) { setError('Please agree to the account and farm information notice.'); return; }
                  if (preferredChannel === 'whatsapp' && (!phoneNumber.trim() || !/^[+][1-9][0-9]{7,14}$/.test(phoneNumber.trim()) || !proactiveContactConsent)) {
                    setError('WhatsApp updates need a valid international phone number and your permission.');
                    return;
                  }
                }
                setStage(current => Math.min(3, current + 1));
              }} className="flex-1 rounded-xl border border-[#8BCB91]/30 bg-[#3C8D4B]/85 py-3 font-bold text-white shadow-lg shadow-black/10 transition hover:bg-[#3C8D4B]">Continue</button>
            </div>
          ) : (
            <div className="flex gap-3">
              {mode === 'register' && <button type="button" onClick={() => { setError(''); setStage(2); }} className="rounded-xl border border-white/20 bg-white/[0.08] px-4 py-3 font-semibold text-white/85 backdrop-blur-xl transition hover:bg-white/[0.14]">Back</button>}
              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#8BCB91]/30 bg-[#3C8D4B]/90 py-3 font-bold text-white shadow-lg shadow-black/10 transition hover:bg-[#3C8D4B] disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {loading ? 'Please wait…' : mode === 'register' ? 'Create account' : 'Sign in'}
              </button>
            </div>
          )}
        </form>

        <p className="mt-6 text-center text-sm text-white/65">
          {mode === 'register' ? 'Have an account?' : 'New to Omulimi?'}{' '}
          <button
            type="button"
            onClick={() => {
              setMode(mode === 'register' ? 'login' : 'register');
              setStage(0);
              setError('');
              setMessage('');
            }}
            className="font-bold text-[#A8D9AE] hover:text-white hover:underline"
          >
            {mode === 'register' ? 'Sign in' : 'Register'}
          </button>
        </p>
      </div>
    </div>
  );
}
