import type { FormEvent } from 'react';
import signupBackground from '../../Signup.png';

import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { Sprout, Loader2, Eye, EyeOff } from 'lucide-react';

function normalizePhoneNumber(value: string): string {
  const cleaned = value.normalize('NFKC').trim().replace(/[\\s().-]/g, '');
  // Uganda is the first supported market. Accept the common local 07… form
  // and convert it to E.164 before sending it to Supabase Auth.
  if (/^0[0-9]{9}$/.test(cleaned)) return `+256${cleaned.slice(1)}`;
  if (/^256[0-9]{9}$/.test(cleaned)) return `+${cleaned}`;
  return cleaned;
}

export default function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [stage, setStage] = useState(0);
  const [fullName, setFullName] = useState('');
  const [cooperativeCode, setCooperativeCode] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [verificationCode, setVerificationCode] = useState('');
  const [pendingPhoneVerification, setPendingPhoneVerification] = useState(false);
  const [legacyLoginMode, setLegacyLoginMode] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setMessage('');

    const normalizedFullName = fullName.normalize('NFKC').replace(/[<>\\u0000-\\u001f\\u007f]/g, '').replace(/\\s+/g, ' ').trim();
    const normalizedCooperativeCode = cooperativeCode.normalize('NFKC').replace(/[<>\\u0000-\\u001f\\u007f]/g, '').trim().toUpperCase();
    const normalizedPhone = normalizePhoneNumber(pendingPhoneVerification || mode === 'register' ? phoneNumber : loginIdentifier);

    setLoading(true);
    try {
      if (pendingPhoneVerification) {
        if (!/^\\+[1-9][0-9]{7,14}$/.test(normalizedPhone)) {
          throw new Error('Enter the same phone number used during registration.');
        }
        if (!/^\\d{6,8}$/.test(verificationCode.trim())) {
          throw new Error('Enter the verification code sent to your phone.');
        }
        const { error: verifyError } = await supabase.auth.verifyOtp({
          phone: normalizedPhone,
          token: verificationCode.trim(),
          type: 'sms',
        });
        if (verifyError) throw verifyError;
        setPendingPhoneVerification(false);
        setVerificationCode('');
        setMessage('Phone verified and account created. Opening Omulimi…');
        return;
      }

      if (mode === 'register') {
        if (normalizedFullName.length < 2 || normalizedFullName.length > 80) {
          throw new Error('Enter a name between 2 and 80 characters.');
        }
        if (normalizedCooperativeCode.length < 3 || normalizedCooperativeCode.length > 40) {
          throw new Error('Enter a valid cooperative code.');
        }
        if (!/^\\+[1-9][0-9]{7,14}$/.test(normalizedPhone)) {
          throw new Error('Enter a valid phone number. You can use 07XXXXXXXX or +2567XXXXXXXX.');
        }
        if (password.length < 8 || password.length > 128) {
          throw new Error('Use a password between 8 and 128 characters.');
        }
        if (!privacyConsent) {
          throw new Error('Please agree to the account and farm information notice.');
        }

        const { data, error: signUpError } = await supabase.auth.signUp({
          phone: normalizedPhone,
          password,
          options: {
            data: {
              full_name: normalizedFullName,
              cooperative_code: normalizedCooperativeCode,
              phone_number: normalizedPhone,
              preferred_language: 'en',
              preferred_channel: 'in_app',
              decision_style: 'unknown',
              privacy_consent: true,
              proactive_contact_consent: false,
            },
          },
        });
        if (signUpError) throw signUpError;
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          throw new Error('This phone number already has an Omulimi account. Please sign in.');
        }
        if (data.session) {
          setMessage('Account created successfully. Opening Omulimi…');
        } else if (data.user) {
          setPendingPhoneVerification(true);
          setMessage('Enter the verification code sent to your phone to finish creating your account.');
        } else {
          setMessage('Registration could not be confirmed. Please try again.');
        }
      } else {
        const identifier = loginIdentifier.normalize('NFKC').trim();
        if (!identifier) throw new Error('Enter your phone number.');
        if (password.length < 1 || password.length > 128) {
          throw new Error('Enter your password.');
        }

        // Keep a temporary compatibility route for accounts created before
        // phone authentication. New registrations always use phone + password.
        if (legacyLoginMode) {
          if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(identifier)) {
            throw new Error('Enter the email address used by your older Omulimi account.');
          }
          const { error: signInError } = await supabase.auth.signInWithPassword({
            email: identifier.toLowerCase(),
            password,
          });
          if (signInError) throw signInError;
        } else {
          const normalizedLoginPhone = normalizePhoneNumber(identifier);
          if (!/^\\+[1-9][0-9]{7,14}$/.test(normalizedLoginPhone)) {
            throw new Error('Enter your phone number in international format, for example +2567XXXXXXXX.');
          }
          const { error: signInError } = await supabase.auth.signInWithPassword({
            phone: normalizedLoginPhone,
            password,
          });
          if (signInError) throw signInError;
        }
        setMessage('Signed in successfully. Opening Omulimi…');
      }
    } catch (err: unknown) {
      const rawMessage = err instanceof Error ? err.message : '';
      const normalizedMessage = rawMessage.toLowerCase();
      if (normalizedMessage.includes('privacy consent is required')) {
        setError('Please agree to the account and farm information notice to create your account.');
      } else if (normalizedMessage.includes('a valid cooperative code is required') || normalizedMessage.includes('database error saving new user') || normalizedMessage.includes('error creating user')) {
        setError('Omulimi could not verify your cooperative registration. Check the code with your cooperative and try again. No farmer account has been created.');
      } else if (normalizedMessage.includes('phone number must use international format') || normalizedMessage.includes('invalid phone')) {
        setError('Enter a valid phone number in international format, for example +2567XXXXXXXX.');
      } else if (normalizedMessage.includes('user already registered') || normalizedMessage.includes('already been registered') || normalizedMessage.includes('phone number already')) {
        setError('This phone number already has an Omulimi account. Sign in instead.');
        setMode('login');
        setPendingPhoneVerification(false);
      } else if (normalizedMessage.includes('invalid login credentials')) {
        setError('The phone number or password is incorrect.');
      } else if (normalizedMessage.includes('phone provider is disabled') || normalizedMessage.includes('phone signups are disabled')) {
        setError('Phone registration is not enabled in Omulimi authentication yet. Please contact the Omulimi administrator.');
      } else if (normalizedMessage.includes('sms') && (normalizedMessage.includes('provider') || normalizedMessage.includes('not configured'))) {
        setError('Phone verification is not configured yet. Please contact the Omulimi administrator.');
      } else {
        setError(rawMessage && rawMessage.length < 180 ? rawMessage : 'We couldn’t complete your request. Check your connection and try again.');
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
        <div className="mb-8 flex items-center gap-3">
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
            ? 'Register with your cooperative code and phone number.'
            : 'Sign in with your phone number and password.'}
        </p>

        {mode === 'register' && !pendingPhoneVerification && (
          <div className="mb-5">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#B9DCC0]">
              <span>STEP {stage + 1} OF 2</span>
              <span>{stage === 0 ? 'Farmer identity' : 'Phone & account security'}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/15">
              <div className="h-full rounded-full bg-[#70BD78] transition-all" style={{ width: `${((stage + 1) / 2) * 100}%` }} />
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && !pendingPhoneVerification && stage === 0 && (
            <>
              <div>
                <label htmlFor="fullName" className="mb-1 block text-sm font-medium text-white/85">Your full name</label>
                <input id="fullName" required maxLength={80} autoComplete="name" value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                  placeholder="Enter your full name" />
              </div>
              <div>
                <label htmlFor="cooperativeCode" className="mb-1 block text-sm font-medium text-white/85">Cooperative code</label>
                <input id="cooperativeCode" required maxLength={40} autoComplete="off" value={cooperativeCode}
                  onChange={(e) => setCooperativeCode(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                  placeholder="Enter your cooperative code" />
                <p className="mt-1 text-xs leading-5 text-white/55">Your code is checked against active cooperatives before your account is created.</p>
              </div>
            </>
          )}

          {mode === 'register' && !pendingPhoneVerification && stage === 1 && (
            <>
              <div>
                <label htmlFor="phoneNumber" className="mb-1 block text-sm font-medium text-white/85">Phone number</label>
                <input id="phoneNumber" type="tel" required maxLength={20} autoComplete="tel" value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                  placeholder="07XXXXXXXX or +2567XXXXXXXX" />
                <p className="mt-1 text-xs leading-5 text-white/55">Your phone number becomes your sign-in ID. Use a number you can access.</p>
              </div>
              <div>
                <label htmlFor="password" className="mb-1 block text-sm font-medium text-white/85">Create password</label>
                <div className="relative">
                  <input id="password" type={showPassword ? 'text' : 'password'} required minLength={8} maxLength={128}
                    autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 pr-12 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                    placeholder="At least 8 characters" />
                  <button type="button" onClick={() => setShowPassword((value) => !value)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-white/65"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}>
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
              <label className="flex items-start gap-3 text-sm leading-5 text-white/75">
                <input type="checkbox" required checked={privacyConsent} onChange={(e) => setPrivacyConsent(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#70BD78]" />
                <span>I agree that Omulimi can use the account and farm information I provide to operate my account and deliver farm guidance.</span>
              </label>
            </>
          )}

          {pendingPhoneVerification && (
            <>
              <div className="rounded-xl border border-[#8BCB91]/25 bg-[#8BCB91]/10 p-3 text-sm text-[#D8F0DB]">
                Enter the verification code sent to {normalizePhoneNumber(phoneNumber)}.
              </div>
              <div>
                <label htmlFor="verificationCode" className="mb-1 block text-sm font-medium text-white/85">Phone verification code</label>
                <input id="verificationCode" inputMode="numeric" autoComplete="one-time-code" maxLength={8}
                  required value={verificationCode} onChange={(e) => setVerificationCode(e.target.value.replace(/\\D/g, '').slice(0, 8))}
                  className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                  placeholder="Enter verification code" />
              </div>
            </>
          )}

          {mode === 'login' && (
            <>
              <div>
                <label htmlFor="loginIdentifier" className="mb-1 block text-sm font-medium text-white/85">{legacyLoginMode ? 'Existing account email' : 'Phone number'}</label>
                <input id="loginIdentifier" type={legacyLoginMode ? 'email' : 'tel'} required maxLength={254}
                  autoComplete={legacyLoginMode ? 'email' : 'tel'}
                  value={loginIdentifier} onChange={(e) => setLoginIdentifier(e.target.value)}
                  className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                  placeholder={legacyLoginMode ? 'you@example.com' : '+2567XXXXXXXX'} />
              </div>
              <div>
                <label htmlFor="password" className="mb-1 block text-sm font-medium text-white/85">Password</label>
                <div className="relative">
                  <input id="password" type={showPassword ? 'text' : 'password'} required maxLength={128}
                    autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-white/20 bg-white/[0.09] px-4 py-3 pr-12 text-white outline-none placeholder:text-white/40 backdrop-blur-xl transition focus:border-[#8BCB91]/70 focus:bg-white/[0.13] focus:ring-2 focus:ring-[#8BCB91]/25"
                    placeholder="Your password" />
                  <button type="button" onClick={() => setShowPassword((value) => !value)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-white/65"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}>
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
            </>
          )}

          {error && <p role="alert" className="rounded-xl border border-rose-300/30 bg-rose-500/15 p-3 text-sm text-rose-100 backdrop-blur-xl">{error}</p>}
          {message && <p role="status" className="rounded-xl border border-[#8BCB91]/25 bg-[#8BCB91]/10 p-3 text-sm text-[#D8F0DB] backdrop-blur-xl">{message}</p>}

          {mode === 'register' && !pendingPhoneVerification && stage === 0 ? (
            <button type="button" onClick={() => {
              setError('');
              if (fullName.trim().length < 2 || !cooperativeCode.trim()) {
                setError('Enter your name and cooperative code to continue.');
                return;
              }
              setStage(1);
            }} className="w-full rounded-xl border border-[#8BCB91]/30 bg-[#3C8D4B]/85 py-3 font-bold text-white shadow-lg shadow-black/10 transition hover:bg-[#3C8D4B]">
              Continue
            </button>
          ) : (
            <div className="flex gap-3">
              {mode === 'register' && !pendingPhoneVerification && (
                <button type="button" onClick={() => { setError(''); setStage(0); }}
                  className="rounded-xl border border-white/20 bg-white/[0.08] px-4 py-3 font-semibold text-white/85 backdrop-blur-xl transition hover:bg-white/[0.14]">Back</button>
              )}
              <button type="submit" disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#8BCB91]/30 bg-[#3C8D4B]/90 py-3 font-bold text-white shadow-lg shadow-black/10 transition hover:bg-[#3C8D4B] disabled:opacity-60">
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {loading ? 'Please wait…' : pendingPhoneVerification ? 'Verify phone' : mode === 'register' ? 'Create account' : 'Sign in'}
              </button>
            </div>
          )}
        </form>

        {!pendingPhoneVerification && (
          <>
            <p className="mt-6 text-center text-sm text-white/65">
              {mode === 'register' ? 'Have an account?' : 'New to Omulimi?'}{' '}
              <button type="button" onClick={() => {
                setMode(mode === 'register' ? 'login' : 'register');
                setStage(0);
                setError('');
                setMessage('');
                setPendingPhoneVerification(false);
                setVerificationCode('');
                setLegacyLoginMode(false);
              }} className="font-bold text-[#A8D9AE] hover:text-white hover:underline">
                {mode === 'register' ? 'Sign in' : 'Register'}
              </button>
            </p>
            {mode === 'login' && (
              <p className="mt-3 text-center text-xs text-white/55">
                <button type="button" onClick={() => {
                  setLegacyLoginMode(value => !value);
                  setLoginIdentifier('');
                  setError('');
                  setMessage('');
                }} className="font-semibold text-[#A8D9AE] hover:text-white hover:underline">
                  {legacyLoginMode ? 'Use phone number sign-in' : 'Older account? Use email sign-in'}
                </button>
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
