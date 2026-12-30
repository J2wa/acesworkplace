'use client';

import Link from 'next/link';
import { PayoutProfile, type Payout } from './payment-details';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Camera,
  CheckCircle2,
  Circle,
  Download,
  Eye,
  FileText,
  FolderKanban,
  LockKeyhole,
  LogOut,
  Maximize2,
  Minimize2,
  PenLine,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import { AuthOnboardingSteps, AuthShell, PasswordInput, PasswordStrength } from './auth-shell';
import { day, PAY_BASES } from '@/lib/core.mjs';
import {
  clearOnboardingDraft,
  getOnboardingDraft,
  setOnboardingDraft,
} from '@/lib/nav-preferences';
import { formatManilaDate } from '@/lib/status-labels';
import WorkspaceSkeleton from './workspace-skeleton';
import type { OnboardingRequirements } from '@/lib/contracts';
import type { ProfileCompletion } from '@/lib/profile';

type Contract = {
  id: string;
  user_id: string;
  name: string;
  email: string;
  title: string;
  sha256: string;
  signed_at: number | null;
  method: string | null;
  document_sha256: string | null;
};
type ContractUser = { id: string; name: string; email: string; role: string; photo?: string | null };
type ProfilePayload = {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    active: boolean;
    created_at: number;
    photo: string | null;
    has_uploaded_photo: boolean;
  };
  staff: {
    code: string;
    department: string;
    position: string;
    employment: string;
    start: string;
    availability: string;
    skills: string;
    languages: string;
  };
  personal: {
    preferred_name: string;
    phone: string;
    address: string;
    emergency_contact_name: string;
    emergency_contact_phone: string;
    bio: string;
    updated_at: number;
  };
  payout: Payout | null;
  completion: ProfileCompletion;
  assigned_projects: Array<{
    id: string;
    name: string;
    description: string;
    status: string;
    pay_basis: string;
    rate_cents: number;
    color: string;
    project_role: string;
    access_status: string;
    is_leads_linked: boolean;
    project_source: string;
    accounts: Array<{ id: string; name: string; active: boolean }>;
  }>;
  contracts_summary: { total: number; signed: number; pending: number };
};

type AgreementPhase = 'address' | 'review' | 'signature' | 'complete';

type Props = {
  user: ContractUser;
  onPasswordChange?: () => void;
  renderProjectActions?: (projectId: string) => React.ReactNode;
  onReload: () => Promise<unknown>;
  onboarding?: {
    phase: AgreementPhase;
    go: (phase: AgreementPhase) => void;
    signed: (more: boolean) => void;
    setSaving: (saving: boolean) => void;
  };
  readOnly?: boolean;
  focusSection?: string;
  onClearFocus?: () => void;
};

const money = (cents: number) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 2 }).format(
    cents / 100,
  );

async function request(path: string, body?: unknown) {
  const r = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    let msg = 'Request failed. Please retry.';
    try {
      msg = (await r.json()).error ?? msg;
    } catch {}
    throw new Error(msg);
  }
  return r;
}

const b64 = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Unable to read the file.'));
    reader.readAsDataURL(file);
  });

function ContractPdf({ src, title }: { src: string; title: string }) {
  const [expanded, setExpanded] = useState(false);
  const canEmbed = typeof navigator === 'undefined' ? true : navigator.pdfViewerEnabled !== false;
  return (
    <div className={`contract-pdf agreement-reader${expanded ? ' is-expanded' : ''}`}>
      <div className="agreement-reader-head">
        <div>
          <strong>{title}</strong>
          <small>23 pages incl. annexes</small>
        </div>
        <div className="setup-links">
          <a className="button row-action" href={src} target="_blank" rel="noopener noreferrer">
            <Eye size={15} aria-hidden="true" /> Open full PDF
          </a>
          <a className="button row-action" href={src} download>
            <Download size={15} aria-hidden="true" /> Download PDF
          </a>
          {canEmbed && (
            <button
              type="button"
              className="button row-action"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
              {expanded ? 'Standard height' : 'Expand reader'}
            </button>
          )}
        </div>
      </div>
      {canEmbed ? (
        <iframe className="contract-preview" title={title} src={src} />
      ) : (
        <p className="agreement-reader-fallback">
          Your browser cannot display embedded PDFs. Open or download the full PDF above to read every page.
        </p>
      )}
    </div>
  );
}

type OnboardingProps = {
  user: ContractUser;
  requirements: OnboardingRequirements;
  onReload: Props['onReload'];
  onSignOut: () => Promise<void>;
  signOutError: string;
};

export function EmployeeOnboarding({
  user,
  requirements,
  onReload,
  onSignOut,
  signOutError,
}: OnboardingProps) {
  const [saving, setSaving] = useState(false);
  const [phase, go] = useState<AgreementPhase>('address');
  const [signedCount, setSignedCount] = useState(0);
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const { requires_password_change: needsPassword, requires_contract_signature: needsSignature } =
    requirements;

  async function updatePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!passwordSaved) {
      if (newPassword.length < 12) {
        setError('Use at least 12 characters for your new password.');
        return;
      }
      if (newPassword !== confirmPassword) {
        setError('Passwords do not match. Please re-enter them.');
        return;
      }
    }
    setSaving(true);
    setError('');
    try {
      if (!passwordSaved) {
        await request('auth/password', {
          current_password: currentPassword,
          password: newPassword,
        });
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setPasswordSaved(true);
      }
      await onReload();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const recruitmentPending = Boolean(requirements.recruitment_pending);
  const complete = !needsPassword && (!needsSignature || phase === 'complete');
  const step = complete ? 4 : needsPassword ? 1 : phase === 'signature' ? 3 : 2;
  const title = complete
    ? recruitmentPending
      ? 'Awaiting final activation'
      : 'Welcome to ACES Intelligence!'
    : needsPassword
      ? 'Secure your account'
      : phase === 'address'
        ? 'Confirm your details'
        : phase === 'review'
          ? 'Review your agreement'
          : 'Sign your agreement';
  const subtitle = complete
    ? 'Your required steps are complete.'
    : needsPassword
      ? 'Replace your temporary password with a personal password.'
      : phase === 'address'
        ? 'Your name and residential address will appear on your agreement.'
        : phase === 'review'
          ? 'Read all 23 pages, including the annexes, before you agree.'
          : 'Sign only for yourself. Your signing date in Manila will be the effective date.';

  async function refreshStatus() {
    setSaving(true);
    setError('');
    try {
      await onReload();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <AuthShell
      wide
      brandTitle="Welcome to ACES Workzone"
      brandSubtitle="Finish these steps to set up your account."
      brandBody={<AuthOnboardingSteps step={step} />}
      eyebrow={complete ? 'Onboarding complete' : 'Step ' + step + ' of 3'}
      title={title}
      subtitle={subtitle}
      footer={
        <div className="auth-onboarding-footer">
          {signOutError ? (
            <div className="auth-alert is-error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{signOutError}</span>
            </div>
          ) : (
            <span className="auth-footer-note">
              Signed in as <b>{user.email}</b>
            </span>
          )}
          <button className="button" type="button" onClick={() => void onSignOut()} disabled={saving}>
            <LogOut size={15} aria-hidden="true" />
            Sign out
          </button>
        </div>
      }
    >
      <div className="auth-onboarding-stack">
        <div className="setup-progress" aria-hidden="true">
          {[1, 2, 3].map((n) => (
            <span key={n} className={n <= step ? 'filled' : ''} />
          ))}
        </div>
        <ol className="onboarding-mini-steps" aria-label="Onboarding step summary">
          {[
            { num: 1, label: 'Secure account' },
            { num: 2, label: 'Review agreement' },
            { num: 3, label: 'Sign agreement' },
          ].map((item) => {
            const state = item.num < step ? 'is-done' : item.num === step ? 'is-active' : 'is-upcoming';
            const badge = item.num < step ? 'Completed' : item.num === step ? 'Current' : 'Upcoming';
            return (
              <li key={item.num} className={state}>
                <span className="onboarding-mini-num" aria-hidden="true">
                  {item.num < step ? <CheckCircle2 size={14} /> : item.num}
                </span>
                <span className="onboarding-mini-label">{item.label}</span>
                <small>{badge}</small>
              </li>
            );
          })}
        </ol>
        {complete && (
          <section className="setup-flow onboarding-welcome-card">
            <div className="auth-alert is-success" role="status">
              <CheckCircle2 size={18} aria-hidden="true" />
              <span>
                {signedCount > 0 && 'Agreement signed. You can download your signed copy from Profile. '}
                {recruitmentPending
                  ? 'An administrator needs to activate your account before you can access projects.'
                  : 'Your workspace is ready.'}
              </span>
            </div>
            {!recruitmentPending && (
              <div className="onboarding-welcome-body">
                <h3>Completed steps</h3>
                <ul className="onboarding-done-list">
                  <li><CheckCircle2 size={14} aria-hidden="true" /> Account password secured</li>
                  <li><CheckCircle2 size={14} aria-hidden="true" /> Agreement signed &amp; stored in Profile</li>
                </ul>
                <h3>Next steps in Workzone</h3>
                <ol className="onboarding-next-list">
                  <li>Open your assigned projects from My Projects.</li>
                  <li>Check your assigned work accounts before starting tasks.</li>
                  <li>Complete your payment details in Profile before payout.</li>
                </ol>
              </div>
            )}
            {error && (
              <div className="auth-alert is-error" role="alert">
                {error}
              </div>
            )}
            <button className="button primary" type="button" disabled={saving} onClick={refreshStatus}>
              {saving ? 'Checking…' : recruitmentPending ? 'Check activation status' : 'Go to my workspace'}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </section>
        )}
        {needsPassword && (
          <section className="auth-onboarding-section">
            <form className="auth-form" onSubmit={updatePassword}>
              {passwordSaved ? (
                <div className="auth-alert is-success" role="status">
                  <CheckCircle2 size={16} aria-hidden="true" />
                  <span>Password updated. Refreshing your onboarding status…</span>
                </div>
              ) : (
                <>
                  <PasswordInput
                    label="Current password"
                    name="current_password"
                    autoComplete="current-password"
                    placeholder="Temporary password"
                    value={currentPassword}
                    onChange={setCurrentPassword}
                    required
                    disabled={saving}
                  />
                  <PasswordInput
                    label="New password"
                    name="password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={128}
                    placeholder="At least 12 characters"
                    value={newPassword}
                    onChange={setNewPassword}
                    required
                    disabled={saving}
                  />
                  <PasswordStrength password={newPassword} confirmPassword={confirmPassword} />
                  <PasswordInput
                    label="Confirm new password"
                    name="confirm_password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={128}
                    placeholder="Repeat password"
                    value={confirmPassword}
                    onChange={setConfirmPassword}
                    required
                    disabled={saving}
                  />
                  <p className="auth-footer-note" style={{ textAlign: 'left', marginBottom: 10 }}>
                    Use at least 12 characters. Changing your password signs out your other sessions.
                  </p>
                </>
              )}
              {error && (
                <div className="auth-alert is-error" role="alert">
                  <AlertCircle size={16} aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}
              <button className="button primary auth-submit" disabled={saving}>
                {saving ? (
                  'Saving…'
                ) : passwordSaved ? (
                  'Refresh onboarding status'
                ) : (
                  <>
                    Save password &amp; continue
                    <ArrowRight size={16} aria-hidden="true" />
                  </>
                )}
              </button>
            </form>
          </section>
        )}
        {!needsPassword && needsSignature && !complete && (
          <>
            {signedCount > 0 && phase === 'address' && (
              <div className="auth-alert is-success" role="status">
                Agreement signed. Please review the next agreement.
              </div>
            )}
            <ProfileContracts
              key={signedCount}
              user={user}
              onReload={onReload}
              onboarding={{
                phase,
                go,
                setSaving,
                signed: (more) => {
                  setSignedCount((count) => count + 1);
                  go(more ? 'address' : 'complete');
                },
              }}
            />
          </>
        )}
      </div>
    </AuthShell>
  );
}

function ProfileAvatar({
  name,
  photoUrl,
  previewUrl,
}: {
  name: string;
  photoUrl?: string | null;
  previewUrl?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((x) => x[0])
      .slice(0, 2)
      .join('')
      .toUpperCase() || '?';
  const activeSrc = previewUrl || (photoUrl && failed !== photoUrl ? photoUrl : '');
  if (activeSrc) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        className="profile-avatar-lg"
        src={activeSrc}
        alt={name}
        onError={() => {
          if (!previewUrl && photoUrl) setFailed(photoUrl);
        }}
      />
    );
  }
  return (
    <span className="profile-avatar-lg profile-avatar-fallback" aria-label={name}>
      {initials}
    </span>
  );
}

export default function ProfileContracts({
  user,
  onPasswordChange,
  renderProjectActions,
  onReload,
  onboarding: guide,
  readOnly = false,
  focusSection,
  onClearFocus,
}: Props) {
  const onboarding = Boolean(guide);
  const [profile, setProfile] = useState<ProfilePayload | null>(null);
  const [profileLoading, setProfileLoading] = useState(!onboarding);
  const [personalForm, setPersonalForm] = useState({
    preferred_name: '',
    phone: '',
    address: '',
    emergency_contact_name: '',
    emergency_contact_phone: '',
    bio: '',
  });
  const [personalBusy, setPersonalBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState('');
  const [confirmPhotoRemove, setConfirmPhotoRemove] = useState(false);
  const [paymentFocusTrigger, setPaymentFocusTrigger] = useState(0);
  const [focusFieldKey, setFocusFieldKey] = useState('');
  const [expandedReader, setExpandedReader] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const [records, setRecords] = useState<Contract[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [required, setRequired] = useState(false),
    [published, setPublished] = useState(false),
    [consentText, setConsentText] = useState('');
  const [openPreviewId, setOpenPreviewId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Contract | null>(null),
    [address, setAddress] = useState(''),
    [method, setMethod] = useState('typed'),
    [signature, setSignature] = useState(''),
    [agreed, setAgreed] = useState(false),
    [password, setPassword] = useState(''),
    [preview, setPreview] = useState(''),
    [reviewed, setReviewed] = useState(false);
  const [template, setTemplate] = useState<File | null>(null),
    [allConfirmed, setAllConfirmed] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null),
    drawing = useRef(false),
    ink = useRef(false);
  const isAdmin = user.role === 'ADMIN';

  const persistOnboardingDraft = useCallback(
    (nextAddress: string, nextMethod: string, nextPhase: AgreementPhase) => {
      if (!onboarding || nextPhase === 'complete') return;
      if (nextAddress.trim().length > 0) {
        setOnboardingDraft(user.id, {
          address: nextAddress,
          method: nextMethod === 'drawn' || nextMethod === 'uploaded' ? nextMethod : 'typed',
          lastPhase: nextPhase,
          savedAt: Date.now(),
        });
        setDraftSaved(true);
      } else {
        clearOnboardingDraft(user.id);
        setDraftSaved(false);
      }
    },
    [onboarding, user.id],
  );

  useEffect(() => {
    if (!onboarding) return;
    const raf = requestAnimationFrame(() => {
      const saved = getOnboardingDraft(user.id);
      if (saved && saved.address.trim().length >= 8) {
        setAddress(saved.address);
        setMethod(saved.method);
        setDraftRestored(true);
        setDraftSaved(true);
      } else if (saved && saved.address.trim().length > 0) {
        setAddress(saved.address);
        setMethod(saved.method);
        setDraftSaved(true);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [onboarding, user.id]);

  const loadProfile = useCallback(async () => {
    if (onboarding) return;
    setProfileLoading(true);
    try {
      const r = await fetch('/api/profile', { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not load profile.');
      const next = d as ProfilePayload;
      setProfile(next);
      setPersonalForm({
        preferred_name: next.personal.preferred_name ?? '',
        phone: next.personal.phone ?? '',
        address: next.personal.address ?? '',
        emergency_contact_name: next.personal.emergency_contact_name ?? '',
        emergency_contact_phone: next.personal.emergency_contact_phone ?? '',
        bio: next.personal.bio ?? '',
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProfileLoading(false);
    }
  }, [onboarding]);

  const loadContracts = useCallback(async () => {
    setLoading(true);
    if (onboarding) setError('');
    try {
      const d = await (await request('contracts')).json();
      if (onboarding) {
        const pending = d.contracts.filter((c: Contract) => c.user_id === user.id && c.signed_at == null);
        if (!d.consent || d.requires_password_change)
          throw new Error('Refresh your onboarding status to continue.');
        setSelected(pending[0] ?? null);
        setRecords(pending);
      } else {
        setRecords(d.contracts);
      }
      setRequired(d.requires_password_change);
      setPublished(d.template_published);
      setConsentText(d.consent);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onboarding, user.id]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void loadContracts();
        void loadProfile();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadContracts, loadProfile]);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  const scrollToPayment = useCallback((fieldKey?: string) => {
    const el = document.getElementById('payment-details-section');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setFocusFieldKey(fieldKey ?? '');
    setPaymentFocusTrigger((v) => v + 1);
  }, []);

  useEffect(() => {
    if (onboarding || profileLoading) return;
    if (focusSection === 'payment') {
      const timer = window.setTimeout(() => {
        scrollToPayment();
        onClearFocus?.();
      }, 60);
      return () => window.clearTimeout(timer);
    }
    if (focusSection === 'contracts') {
      const timer = window.setTimeout(() => {
        const el = document.getElementById('contracts-section');
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        el?.querySelector<HTMLElement>('h2')?.focus?.();
        onClearFocus?.();
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [focusSection, onboarding, profileLoading, scrollToPayment, onClearFocus]);

  function selectPhotoFile(file?: File) {
    setError('');
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Choose a PNG, JPEG, or WebP profile picture.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Choose an image of 2 MB or less.');
      return;
    }
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPendingPhoto(file);
    setPhotoPreviewUrl(URL.createObjectURL(file));
    setConfirmPhotoRemove(false);
  }

  function clearPendingPhoto() {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPendingPhoto(null);
    setPhotoPreviewUrl('');
    if (photoInputRef.current) photoInputRef.current.value = '';
  }

  async function savePhoto() {
    if (!pendingPhoto || readOnly || photoBusy) return;
    setPhotoBusy(true);
    setError('');
    setNotice('');
    try {
      const form = new FormData();
      form.set('photo', pendingPhoto);
      const r = await fetch('/api/profile/photo', { method: 'POST', body: form });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not upload profile picture.');
      clearPendingPhoto();
      setNotice('Profile picture updated.');
      await Promise.all([loadProfile(), onReload()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPhotoBusy(false);
    }
  }

  async function removePhoto() {
    if (readOnly || photoBusy) return;
    setPhotoBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await fetch('/api/profile/photo/remove', { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not remove profile picture.');
      clearPendingPhoto();
      setConfirmPhotoRemove(false);
      setNotice('Profile picture removed.');
      await Promise.all([loadProfile(), onReload()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPhotoBusy(false);
    }
  }

  async function savePersonal(e: FormEvent) {
    e.preventDefault();
    if (readOnly || personalBusy) return;
    setPersonalBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(personalForm),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not save personal details.');
      setNotice('Personal information saved.');
      await loadProfile();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPersonalBusy(false);
    }
  }

  function resetReview() {
    setReviewed(false);
    setPreview('');
    setAgreed(false);
  }
  function start(c: Contract) {
    resetReview();
    setOpenPreviewId(null);
    setSelected(c);
    setAddress('');
    setMethod('typed');
    setSignature('');
    setPassword('');
    setAgreed(false);
    setError('');
    setNotice('');
    ink.current = false;
  }
  function clear() {
    canvas.current?.getContext('2d')?.clearRect(0, 0, canvas.current.width, canvas.current.height);
    setSignature('');
    ink.current = false;
  }
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) * e.currentTarget.width) / r.width, ((e.clientY - r.top) * e.currentTarget.height) / r.height];
  };
  async function previewContract() {
    if (busy || !selected || address.trim().length < 8) return;
    guide?.setSaving(true);
    setBusy(true);
    setError('');
    try {
      persistOnboardingDraft(address, method, 'review');
      const r = await request('contracts/preview', { assignment_id: selected.id, address });
      const pdf = await r.blob();
      if (pdf.type !== 'application/pdf' || (await pdf.slice(0, 5).text()) !== '%PDF-') {
        throw new Error('The agreement could not be opened. Please try again.');
      }
      setPreview(URL.createObjectURL(pdf));
      setReviewed(true);
      guide?.go('review');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      guide?.setSaving(false);
    }
  }
  async function sign(event: React.FormEvent) {
    event.preventDefault();
    if (
      busy ||
      !selected ||
      !reviewed ||
      !preview ||
      !agreed ||
      !password ||
      (method !== 'typed' && !signature)
    )
      return;
    if (guide && (guide.phase !== 'signature' || selected.user_id !== user.id || selected.signed_at != null))
      return;
    guide?.setSaving(true);
    setBusy(true);
    setError('');
    try {
      const response = await request('contracts/sign', {
        assignment_id: selected.id,
        address,
        method,
        ...(method === 'typed' ? {} : { signature_png: signature }),
        consent: agreed,
        template_sha256: selected.sha256,
        password,
      });
      if (guide) {
        if (!(await response.json()).signed)
          throw new Error('Check your signing status before trying again.');
        clearOnboardingDraft(user.id);
        guide.signed(records.length > 1);
        return;
      }
      resetReview();
      setSelected(null);
      setPreview('');
      setNotice('Your contract is signed. You can download your signed copy from Profile.');
      await Promise.all([loadContracts(), loadProfile()]);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setPassword('');
      setBusy(false);
      guide?.setSaving(false);
    }
  }
  async function uploadSignature(file?: File) {
    if (!file) return;
    setBusy(true);
    guide?.setSaving(true);
    setSignature('');
    setError('');
    if (file.size > 2_000_000 || !['image/png', 'image/jpeg'].includes(file.type)) {
      setBusy(false);
      guide?.setSaving(false);
      setError('Choose a PNG or JPEG signature under 2 MB.');
      return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      const c = document.createElement('canvas');
      c.width = 600;
      c.height = 160;
      const ctx = c.getContext('2d')!;
      const scale = Math.min(600 / bitmap.width, 160 / bitmap.height);
      ctx.drawImage(bitmap, 0, 0, bitmap.width * scale, bitmap.height * scale);
      bitmap.close();
      setSignature(c.toDataURL('image/png').split(',')[1]);
    } catch {
      setError('This image could not be read. Choose a PNG or JPEG.');
    } finally {
      setBusy(false);
      guide?.setSaving(false);
    }
  }
  async function publish(e: React.FormEvent) {
    e.preventDefault();
    if (!template) return;
    setBusy(true);
    setError('');
    try {
      if (template.size > 1_100_000) throw new Error('Upload the prepared agreement PDF under 1.1 MB.');
      await request('contracts/templates', {
        pdf_base64: await b64(template),
        confirm_all_employees: allConfirmed,
      });
      setNotice('The agreement is now assigned to every employee account, including future employees.');
      setTemplate(null);
      setAllConfirmed(false);
      await loadContracts();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const methodLabel =
    method === 'typed' ? 'Typed name' : method === 'drawn' ? 'Drawn signature' : 'Uploaded signature';
  const effectiveDateLabel = formatManilaDate(day());

  const signatureConfirmBox = selected && (
    <div
      className="signature-confirm-box"
      role="region"
      aria-label="Signature confirmation summary"
    >
      <strong>Signature confirmation summary</strong>
      <dl>
        <div>
          <dt>Signer</dt>
          <dd>{user.name}</dd>
        </div>
        <div>
          <dt>Address</dt>
          <dd>{address.trim() || '—'}</dd>
        </div>
        <div>
          <dt>Method</dt>
          <dd>{methodLabel}</dd>
        </div>
        <div>
          <dt>Effective date (Manila)</dt>
          <dd>{effectiveDateLabel}</dd>
        </div>
      </dl>
      <small>
        Your signed copy is permanently locked and cannot be edited after submission.
      </small>
    </div>
  );

  const signatureFields = (
    <>
      <fieldset className="signature-methods" disabled={busy}>
        <legend>Choose your electronic signature</legend>
        {[
          ['typed', guide ? 'Use my name' : 'Type my name'],
          ['drawn', 'Draw signature'],
          ['uploaded', 'Upload signature'],
        ].map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name="signature-method"
              checked={method === value}
              onChange={() => {
                setMethod(value);
                setError('');
                setSignature('');
                ink.current = false;
                persistOnboardingDraft(address, value, guide?.phase ?? 'signature');
              }}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {method === 'typed' ? (
        <div className="typed-signature" aria-label="Typed signature preview">
          {user.name}
        </div>
      ) : method === 'drawn' ? (
        <>
          <canvas
            ref={canvas}
            width={600}
            height={guide ? 230 : 160}
            className="signature-canvas"
            aria-label="Draw your signature using a mouse, pen, or touch"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drawing.current = true;
              const ctx = e.currentTarget.getContext('2d')!;
              const [x, y] = point(e);
              ctx.beginPath();
              ctx.moveTo(x, y);
              ctx.lineWidth = 2;
              ctx.strokeStyle = '#152747';
              ctx.lineCap = 'round';
            }}
            onPointerMove={(e) => {
              if (!drawing.current) return;
              const [x, y] = point(e);
              const ctx = e.currentTarget.getContext('2d')!;
              ctx.lineTo(x, y);
              ctx.stroke();
              ink.current = true;
            }}
            onPointerUp={() => {
              drawing.current = false;
              if (ink.current && canvas.current)
                setSignature(canvas.current.toDataURL('image/png').split(',')[1]);
            }}
            onPointerCancel={() => {
              drawing.current = false;
            }}
          />
          <button className="button" type="button" onClick={clear}>
            Clear signature
          </button>
          <small>You can also use your name or upload a signature.</small>
        </>
      ) : (
        <label className="field">
          Signature image · PNG or JPEG
          <input
            type="file"
            accept="image/png,image/jpeg"
            disabled={busy}
            onChange={(e) => void uploadSignature(e.target.files?.[0])}
          />
        </label>
      )}
      {method === 'uploaded' && signature && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          className="signature-image"
          src={'data:image/png;base64,' + signature}
          alt="Uploaded signature preview"
        />
      )}
    </>
  );

  if (guide) {
    const alert = error && (
      <div role="alert" className="auth-alert is-error">
        {error}
      </div>
    );
    if (loading) return <div role="status">Loading your agreement…</div>;
    if (!selected || required || !consentText) {
      return (
        <section className="setup-flow">
          {alert || <p role="status">No unsigned agreements found. Refresh your status to continue.</p>}
          {error && (
            <button className="button primary" onClick={loadContracts}>
              Try again
            </button>
          )}
          <button
            className="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onReload();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Refresh onboarding status
          </button>
        </section>
      );
    }
    if (guide.phase === 'address' || !preview) {
      const valid = address.trim().length >= 8;
      return (
        <form
          className="setup-flow"
          onSubmit={(event) => {
            event.preventDefault();
            void previewContract();
          }}
        >
          <div className="onboarding-form-head">
            <strong>{selected.title}</strong>
            {draftSaved && (
              <span className="onboarding-autosave-badge" role="status">
                <CheckCircle2 size={13} aria-hidden="true" /> Saved automatically
              </span>
            )}
          </div>
          {draftRestored && (
            <div className="auth-alert is-info" role="status">
              <CheckCircle2 size={15} aria-hidden="true" />
              <span>Progress saved automatically — resumed from your last session.</span>
            </div>
          )}
          <label className="field auth-field">
            Full name
            <input readOnly value={user.name} />
          </label>
          <label className="field auth-field">
            Residential address
            <textarea
              rows={3}
              autoComplete="street-address"
              required
              maxLength={180}
              disabled={busy}
              value={address}
              onChange={(e) => {
                const next = e.target.value;
                setAddress(next);
                setError('');
                persistOnboardingDraft(next, method, 'address');
              }}
              placeholder="House number, street, city, province and postal code"
              aria-describedby="address-help"
            />
          </label>
          <p id="address-help" aria-live="polite">
            {valid
              ? 'Continue to open your personalized agreement.'
              : 'Enter your complete residential address (at least 8 characters).'}
          </p>
          {alert}
          <button className="button primary" disabled={busy || !valid} aria-busy={busy}>
            {busy ? 'Preparing your agreement…' : error ? 'Try again' : 'Continue to agreement'}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </form>
      );
    }
    if (guide.phase === 'review') {
      const canEmbed = typeof navigator === 'undefined' ? true : navigator.pdfViewerEnabled !== false;
      return (
        <section className="setup-flow">
          <div className={`agreement-reader${expandedReader ? ' is-expanded' : ''}`}>
            <div className="agreement-reader-head">
              <div>
                <strong>{selected.title}</strong>
                <small>23 pages incl. annexes</small>
              </div>
              <div className="setup-links">
                <a className="button" target="_blank" rel="noopener noreferrer" href={preview}>
                  <Eye size={16} aria-hidden="true" /> Open full PDF
                </a>
                <a className="button" href={preview} download="My-agreement.pdf">
                  <Download size={16} aria-hidden="true" /> Download PDF
                </a>
                {canEmbed && (
                  <button
                    type="button"
                    className="button"
                    onClick={() => setExpandedReader((v) => !v)}
                  >
                    {expandedReader ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
                    {expandedReader ? 'Standard height' : 'Expand reader'}
                  </button>
                )}
              </div>
            </div>
            {canEmbed ? (
              <>
                <iframe className="contract-preview" title="Your personalized agreement" src={preview} />
                <p className="agreement-reader-note">
                  If the preview is incomplete on mobile, open the full PDF or download it to read every page.
                </p>
              </>
            ) : (
              <p className="agreement-reader-fallback">
                Open or download the PDF above to read your agreement. Return here to confirm and sign.
              </p>
            )}
          </div>
          <label className="contract-consent">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>{consentText}</span>
          </label>
          {!agreed && <p>Check the box after reviewing the agreement to continue.</p>}
          <button
            className="button primary"
            disabled={!agreed}
            onClick={() => {
              persistOnboardingDraft(address, method, 'signature');
              guide.go('signature');
            }}
          >
            Continue to signature <ArrowRight size={16} />
          </button>
          <button
            className="button"
            onClick={() => {
              resetReview();
              persistOnboardingDraft(address, method, 'address');
              guide.go('address');
            }}
          >
            Edit address
          </button>
        </section>
      );
    }
    const missingSignature = method !== 'typed' && !signature;
    return (
      <form className="setup-flow" onSubmit={sign}>
        <strong>{selected.title}</strong>
        {signatureFields}
        {signatureConfirmBox}
        <PasswordInput
          label="Confirm your Workzone password"
          name="contract_password"
          value={password}
          onChange={setPassword}
          required
          autoComplete="current-password"
          placeholder="Personal password"
          disabled={busy}
        />
        <p>
          Signing records your name, account, address, signature, agreement version and signing time. Your
          signed copy cannot be edited. This signs only your contractor section.
        </p>
        {alert}
        <div aria-live="polite">
          {missingSignature
            ? 'Draw or upload your signature to continue.'
            : !password
              ? 'Enter your password to sign.'
              : ''}
        </div>
        <button
          type="submit"
          className="button primary"
          disabled={busy || !agreed || !password || missingSignature}
        >
          {busy
            ? 'Signing…'
            : records.length > 1
              ? 'Sign and review next agreement'
              : 'Sign agreement & finish onboarding'}
        </button>
        <button
          className="button"
          disabled={busy}
          type="button"
          onClick={() => {
            setPassword('');
            setSignature('');
            setMethod('typed');
            setError('');
            ink.current = false;
            persistOnboardingDraft(address, 'typed', 'review');
            guide.go('review');
          }}
        >
          Back to agreement
        </button>
      </form>
    );
  }

  const completion = profile?.completion;
  const activePhoto = profile?.user.photo ?? user.photo;
  const assignedProjects = profile?.assigned_projects ?? [];
  const contractSummary = profile?.contracts_summary ?? {
    total: records.length,
    signed: records.filter((r) => r.signed_at).length,
    pending: records.filter((r) => !r.signed_at).length,
  };

  return (
    <div className="profile-contracts">
      {!onboarding && (
        <section className="card contract-card profile-hero-card">
          <div className="profile-hero-top">
            <div className="profile-hero-identity">
              <div className="profile-avatar-editor">
                <ProfileAvatar
                  name={profile?.user.name ?? user.name}
                  photoUrl={activePhoto}
                  previewUrl={photoPreviewUrl}
                />
                {!readOnly && (
                  <button
                    type="button"
                    className="profile-avatar-cam"
                    aria-label="Choose profile picture"
                    disabled={photoBusy}
                    onClick={() => photoInputRef.current?.click()}
                  >
                    <Camera size={14} />
                  </button>
                )}
              </div>
              <div className="profile-hero-text">
                <span className="eyebrow">EMPLOYEE PROFILE &amp; CONTRACTS</span>
                <h2>{profile?.user.name ?? user.name}</h2>
                <p>{profile?.user.email ?? user.email}</p>
                <div className="profile-hero-badges">
                  <span className="account-tag">
                    {user.role === 'ADMIN' ? 'Administrator' : 'Employee'}
                  </span>
                  <span className={`badge ${profile?.user.active === false ? 'inactive' : 'active'}`}>
                    <span />
                    {profile?.user.active === false ? 'Inactive' : 'Active'}
                  </span>
                  {completion && (
                    <span className={`badge ${completion.complete ? 'active' : 'pending'}`}>
                      <span />
                      {completion.complete ? 'Profile Complete' : 'Profile Incomplete'}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="profile-hero-actions">
              {!readOnly && (
                <button className="button" type="button" onClick={onPasswordChange}>
                  <LockKeyhole size={15} /> Change password
                </button>
              )}
            </div>
          </div>

          {!readOnly && (
            <div className="profile-photo-toolbar">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only-input"
                aria-label="Profile picture file"
                disabled={photoBusy}
                onChange={(e) => selectPhotoFile(e.target.files?.[0])}
              />
              <button
                type="button"
                className="button row-action"
                disabled={photoBusy}
                onClick={() => photoInputRef.current?.click()}
              >
                <Upload size={14} />
                {activePhoto ? 'Replace photo' : 'Upload photo'}
              </button>
              {pendingPhoto && (
                <>
                  <button
                    type="button"
                    className="button primary row-action"
                    disabled={photoBusy}
                    onClick={() => void savePhoto()}
                  >
                    {photoBusy ? 'Uploading…' : 'Save photo'}
                  </button>
                  <button
                    type="button"
                    className="button row-action"
                    disabled={photoBusy}
                    onClick={clearPendingPhoto}
                  >
                    Cancel
                  </button>
                </>
              )}
              {activePhoto && !pendingPhoto && !confirmPhotoRemove && (
                <button
                  type="button"
                  className="button row-action danger-button"
                  disabled={photoBusy}
                  onClick={() => setConfirmPhotoRemove(true)}
                >
                  <Trash2 size={14} /> Remove photo
                </button>
              )}
              {confirmPhotoRemove && (
                <div className="inline-confirm-chip">
                  <span>Remove profile photo for {profile?.user.name ?? user.name}?</span>
                  <button
                    type="button"
                    className="button row-action danger-button"
                    disabled={photoBusy}
                    onClick={() => void removePhoto()}
                  >
                    {photoBusy ? 'Removing…' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    className="button row-action"
                    disabled={photoBusy}
                    onClick={() => setConfirmPhotoRemove(false)}
                  >
                    Keep
                  </button>
                </div>
              )}
              <small className="cell-sub">PNG, JPEG, or WebP · max 2 MB</small>
            </div>
          )}

          {completion && (
            <div
              className={`profile-completion-card ${completion.complete ? 'is-complete' : 'is-incomplete'}`}
              role="region"
              aria-label="Profile completion checklist"
            >
              <div className="profile-completion-head">
                <div>
                  <h3>
                    {completion.complete ? (
                      <>
                        <CheckCircle2 size={16} /> Profile Complete
                      </>
                    ) : (
                      <>
                        <AlertCircle size={16} /> Profile Incomplete ({completion.completedCount}/
                        {completion.requiredCount} payment fields saved)
                      </>
                    )}
                  </h3>
                  <p>
                    {completion.complete
                      ? 'All required payout details are on file for administrator verification and payroll.'
                      : 'Add the missing payment details below so administrators can process your payouts smoothly. You still have full access to your assigned projects.'}
                  </p>
                </div>
                {!completion.complete && (
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => {
                      const firstMissing = completion.checklist.find((item) => !item.complete);
                      scrollToPayment(firstMissing?.key);
                    }}
                  >
                    Complete Payment Details
                  </button>
                )}
              </div>
              <div
                className="profile-progress-bar"
                role="progressbar"
                aria-label="Payment profile completion"
                aria-valuemin={0}
                aria-valuemax={completion.requiredCount}
                aria-valuenow={completion.completedCount}
              >
                <span
                  style={{
                    width: `${
                      completion.requiredCount > 0
                        ? Math.round((completion.completedCount / completion.requiredCount) * 100)
                        : 100
                    }%`,
                  }}
                />
              </div>
              <ul className="profile-checklist">
                {completion.checklist.map((item) => (
                  <li key={item.key} className={item.complete ? 'is-done' : 'is-missing'}>
                    {item.complete ? <CheckCircle2 size={15} /> : <Circle size={15} />}
                    <span>{item.label}</span>
                    {!item.complete && (
                      <button
                        type="button"
                        className="profile-checklist-link"
                        onClick={() => scrollToPayment(item.key)}
                      >
                        Complete {item.label}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {required && (
            <p className="notice">
              Choose a personal password before signing your contract. Your other sessions will be signed out.
            </p>
          )}
        </section>
      )}

      {!onboarding && (
        <nav className="profile-section-nav" aria-label="Profile sections">
          <button
            type="button"
            onClick={() => document.getElementById('personal-info-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          >
            Personal details
          </button>
          <button
            type="button"
            onClick={() => scrollToPayment()}
          >
            Payment details
            {completion && (
              <span className={`profile-nav-pill ${completion.complete ? 'is-done' : 'is-warn'}`}>
                {completion.completedCount}/{completion.requiredCount} saved
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => document.getElementById('contracts-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          >
            Contracts &amp; agreements
            <span className={`profile-nav-pill ${contractSummary.pending > 0 ? 'is-warn' : 'is-done'}`}>
              {contractSummary.pending > 0
                ? `${contractSummary.pending} pending`
                : `${contractSummary.signed} signed`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => document.getElementById('assigned-projects-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          >
            Assigned projects
            <span className="profile-nav-pill">{assignedProjects.length}</span>
          </button>
        </nav>
      )}

      {error && (
        <div className="error-inline" role="alert">
          <AlertCircle size={15} /> {error}
        </div>
      )}
      {notice && (
        <div className="notice success" role="status">
          <CheckCircle2 size={15} /> {notice}
        </div>
      )}

      {!onboarding && (
        <section id="personal-info-section" className="card contract-card" aria-labelledby="personal-info-heading">
          <div className="profile-section-head">
            <div className="contract-heading">
              <UserCheck />
              <div>
                <h2 id="personal-info-heading">Personal Information</h2>
                <p>Update your personal contact details. Administrator-controlled employment fields are read-only.</p>
              </div>
            </div>
          </div>

          <div className="profile-admin-readonly">
            <div className="profile-readonly-label">
              <LockKeyhole size={13} /> Managed by administrator
            </div>
            <dl className="profile-readonly-grid">
              <div>
                <dt>Full name</dt>
                <dd>{profile?.user.name ?? user.name}</dd>
              </div>
              <div>
                <dt>Work email</dt>
                <dd>{profile?.user.email ?? user.email}</dd>
              </div>
              <div>
                <dt>Workspace role</dt>
                <dd>{user.role === 'ADMIN' ? 'Administrator' : 'Employee'}</dd>
              </div>
              <div>
                <dt>Employee ID</dt>
                <dd>{profile?.staff.code || '—'}</dd>
              </div>
              <div>
                <dt>Department</dt>
                <dd>{profile?.staff.department || '—'}</dd>
              </div>
              <div>
                <dt>Position</dt>
                <dd>{profile?.staff.position || '—'}</dd>
              </div>
              <div>
                <dt>Employment type</dt>
                <dd>{profile?.staff.employment || '—'}</dd>
              </div>
              <div>
                <dt>Start date</dt>
                <dd>{profile?.staff.start || '—'}</dd>
              </div>
            </dl>
          </div>

          <form className="profile-personal-form" onSubmit={(e) => void savePersonal(e)}>
            <div className="form-grid">
              <label className="field">
                Preferred name
                <input
                  maxLength={100}
                  value={personalForm.preferred_name}
                  disabled={personalBusy || readOnly || profileLoading}
                  placeholder="How you'd like to be addressed"
                  onChange={(e) => setPersonalForm((p) => ({ ...p, preferred_name: e.target.value }))}
                />
              </label>
              <label className="field">
                Phone number
                <input
                  maxLength={40}
                  value={personalForm.phone}
                  disabled={personalBusy || readOnly || profileLoading}
                  placeholder="+63 9XX XXX XXXX"
                  onChange={(e) => setPersonalForm((p) => ({ ...p, phone: e.target.value }))}
                />
              </label>
              <label className="field">
                Emergency contact name
                <input
                  maxLength={120}
                  value={personalForm.emergency_contact_name}
                  disabled={personalBusy || readOnly || profileLoading}
                  placeholder="Full name"
                  onChange={(e) =>
                    setPersonalForm((p) => ({ ...p, emergency_contact_name: e.target.value }))
                  }
                />
              </label>
              <label className="field">
                Emergency contact phone
                <input
                  maxLength={40}
                  value={personalForm.emergency_contact_phone}
                  disabled={personalBusy || readOnly || profileLoading}
                  placeholder="+63 9XX XXX XXXX"
                  onChange={(e) =>
                    setPersonalForm((p) => ({ ...p, emergency_contact_phone: e.target.value }))
                  }
                />
              </label>
            </div>
            <label className="field">
              Residential address
              <textarea
                rows={2}
                maxLength={300}
                value={personalForm.address}
                disabled={personalBusy || readOnly || profileLoading}
                placeholder="Street, city, province"
                onChange={(e) => setPersonalForm((p) => ({ ...p, address: e.target.value }))}
              />
            </label>
            <label className="field">
              Short bio
              <textarea
                rows={2}
                maxLength={500}
                value={personalForm.bio}
                disabled={personalBusy || readOnly || profileLoading}
                placeholder="Languages, specialties, or working-hour notes"
                onChange={(e) => setPersonalForm((p) => ({ ...p, bio: e.target.value }))}
              />
            </label>
            {!readOnly && (
              <button className="button primary" type="submit" disabled={personalBusy || profileLoading}>
                {personalBusy ? 'Saving…' : 'Save personal information'}
              </button>
            )}
          </form>
        </section>
      )}

      {!onboarding && (
        <PayoutProfile
          key={user.id}
          readOnly={readOnly}
          completion={completion}
          focusTrigger={paymentFocusTrigger}
          focusFieldKey={focusFieldKey}
          onSaved={() => {
            void loadProfile();
            void onReload();
          }}
        />
      )}

      <section id="contracts-section" className="card contract-card" aria-labelledby="contracts-heading">
        <div className="profile-section-head">
          <div className="contract-heading">
            <FileText />
            <div>
              <h2 id="contracts-heading" tabIndex={-1}>
                {isAdmin ? 'Contracts & Agreements (Team)' : 'Contracts & Agreements'}
              </h2>
              <p>
                {isAdmin
                  ? 'Track pending and signed agreements across the team.'
                  : 'Review your agreement, sign electronically, and download your signed copy.'}
              </p>
            </div>
          </div>
          {records.length > 0 && (
            <div className="profile-contract-pills">
              <span className="badge active">
                <span />
                {contractSummary.signed} signed
              </span>
              {contractSummary.pending > 0 && (
                <span className="badge pending">
                  <span />
                  {contractSummary.pending} pending
                </span>
              )}
            </div>
          )}
        </div>
        {loading ? (
          <WorkspaceSkeleton variant="cards" label="Loading contracts…" rows={2} />
        ) : !records.length ? (
          <p>No contract has been assigned yet.</p>
        ) : (
          <div className="contract-list">
            {records.map((c) => {
              const documentUrl =
                '/api/contracts/document?id=' +
                encodeURIComponent(c.id) +
                (c.signed_at ? '&signed=1' : '');
              const previewOpen = openPreviewId === c.id;
              return (
                <article className="contract-item" key={c.id}>
                  <div>
                    <h3>{c.title}</h3>
                    {isAdmin && (
                      <p>
                        {c.name}
                        <br />
                        <small>{c.email}</small>
                      </p>
                    )}
                    <p className={c.signed_at ? 'contract-signed' : 'contract-pending'}>
                      {c.signed_at ? (
                        <>
                          <CheckCircle2 size={15} /> Signed ·{' '}
                          {new Date(c.signed_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })} PHT
                        </>
                      ) : (
                        'Awaiting signature'
                      )}
                    </p>
                  </div>
                  <div className="contract-actions">
                    <button
                      className="button"
                      type="button"
                      aria-expanded={previewOpen}
                      aria-controls={'contract-pdf-' + c.id}
                      onClick={() => setOpenPreviewId(previewOpen ? null : c.id)}
                    >
                      <Eye size={15} />
                      {previewOpen ? 'Hide preview' : 'Preview PDF'}
                    </button>
                    <a className="button" href={documentUrl + '&download=1'}>
                      <Download size={15} />
                      {c.signed_at ? 'Download signed copy' : 'Download agreement'}
                    </a>
                    {!c.signed_at && c.user_id === user.id && !readOnly && (
                      <button
                        className="button primary"
                        disabled={busy || required}
                        onClick={() => start(c)}
                      >
                        <PenLine size={15} />
                        Review &amp; sign
                      </button>
                    )}
                  </div>
                  <div className="contract-item-preview" id={'contract-pdf-' + c.id} hidden={!previewOpen}>
                    {previewOpen && (
                      <ContractPdf
                        src={documentUrl}
                        title={c.signed_at ? 'Signed agreement PDF' : 'Agreement PDF preview'}
                      />
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {selected && (
        <section className="card contract-card" aria-label="Sign your contract">
          <h2>Review &amp; sign</h2>
          <p>
            Only sign for yourself. The agency representative, witness, and notary sections are not
            signed by this process.
          </p>
          <label className="field">
            Contractor name
            <input readOnly value={user.name} />
          </label>
          <label className="field">
            Residential address
            <textarea
              rows={2}
              maxLength={180}
              disabled={busy}
              autoFocus
              value={address}
              onChange={(e) => {
                resetReview();
                setAddress(e.target.value);
              }}
              placeholder="Enter your complete residential address"
            />
          </label>
          <button
            className="button"
            disabled={busy || address.trim().length < 8}
            onClick={() => void previewContract()}
          >
            Prepare contract for review
          </button>
          {preview && (
            <>
              <ContractPdf src={preview} title="Your personalized agreement preview" />
              <p>
                Review all 23 pages, including the annexes. The effective date will be the date you sign in
                Asia/Manila.
              </p>
            </>
          )}
          <form onSubmit={sign}>
            {signatureFields}
            {signatureConfirmBox}
            <label className="contract-consent">
              <input
                type="checkbox"
                checked={agreed}
                required
                disabled={!reviewed}
                onChange={(e) => setAgreed(e.target.checked)}
              />
              <span>{consentText}</span>
            </label>
            <label className="field">
              Confirm your personal password
              <input
                type="password"
                value={password}
                required
                autoComplete="current-password"
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <p>
              Signing records your name, account, address, signature, document version, and signing time.
              Your signed copy cannot be edited.
            </p>
            <div className="contract-actions">
              <button
                className="button primary"
                disabled={busy || !reviewed || !agreed || !password || (method !== 'typed' && !signature)}
                type="submit"
              >
                {busy ? 'Saving…' : 'Sign agreement'}
              </button>
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={() => {
                  resetReview();
                  setSelected(null);
                  setPassword('');
                  setPreview('');
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {!onboarding && (
        <section id="assigned-projects-section" className="card contract-card" aria-labelledby="assigned-projects-heading">
          <div className="contract-heading">
            <FolderKanban />
            <div>
              <h2 id="assigned-projects-heading">Assigned Projects</h2>
              <p>Active and archived projects you currently have access to, along with your role and assigned accounts.</p>
            </div>
          </div>
          {profileLoading ? (
            <WorkspaceSkeleton variant="cards" label="Loading assigned projects…" rows={2} />
          ) : !assignedProjects.length ? (
            <p>No projects are currently assigned to your account.</p>
          ) : (
            <div className="profile-projects-grid">
              {assignedProjects.map((proj) => (
                <article key={proj.id} className="profile-project-card">
                  <div className="profile-project-top">
                    <span
                      className="profile-project-dot"
                      style={{ background: proj.color || '#2563eb' }}
                    />
                    <div className="profile-project-title">
                      <h3>{proj.name}</h3>
                      <div className="profile-hero-badges">
                        <span className="account-tag">{proj.project_role}</span>
                        <span className={`badge ${proj.status === 'active' ? 'active' : 'inactive'}`}>
                          <span />
                          {proj.status === 'active' ? 'Active access' : 'Archived'}
                        </span>
                        <span className={`badge ${proj.is_leads_linked ? 'pending' : 'paid'}`}>
                          <span />
                          {proj.is_leads_linked ? 'Leads-linked' : 'Direct Workzone'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <p className="profile-project-rate">
                    {PAY_BASES[proj.pay_basis as keyof typeof PAY_BASES] ?? proj.pay_basis} ·{' '}
                    <b>{money(proj.rate_cents)}</b>
                  </p>
                  {proj.accounts.length > 0 && (
                    <div className="profile-project-accounts">
                      <small>Work accounts:</small>
                      <div>
                        {proj.accounts.map((a) => (
                          <span key={a.id} className="account-tag">
                            {a.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {proj.status === 'active' && renderProjectActions?.(proj.id)}
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {isAdmin && !readOnly && (
        <>
          <section className="card contract-card">
            <h2>Employee invitations</h2>
            <Link className="button" href="/work/Bulk">
              Open Bulk Accounts
            </Link>
          </section>
          {!published && (
            <section className="card contract-card">
              <h2>Assign the contractor agreement</h2>
              <p>
                Upload the prepared ACES agreement containing the approved agency address and
                representative. Each contractor’s signing date becomes their effective date.
              </p>
              <form onSubmit={publish}>
                <label className="field">
                  Prepared agreement PDF
                  <input
                    type="file"
                    accept="application/pdf"
                    required
                    onChange={(e) => setTemplate(e.target.files?.[0] ?? null)}
                  />
                </label>
                <label className="contract-consent">
                  <input
                    type="checkbox"
                    checked={allConfirmed}
                    onChange={(e) => setAllConfirmed(e.target.checked)}
                    required
                  />
                  Assign to every employee account, including future employees.
                </label>
                <button
                  className="button primary"
                  type="submit"
                  disabled={busy || !template || !allConfirmed}
                >
                  <Upload size={16} />
                  Publish agreement
                </button>
              </form>
            </section>
          )}
        </>
      )}
    </div>
  );
}
