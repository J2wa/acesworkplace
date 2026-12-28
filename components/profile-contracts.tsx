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
  PenLine,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import {
  AuthOnboardingSteps,
  AuthShell,
  PasswordInput,
  PasswordStrength,
} from './auth-shell';
import { PAY_BASES } from '@/lib/core.mjs';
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

type Props = {
  user: ContractUser;
  onPasswordChange?: () => void;
  renderProjectActions?: (projectId: string) => React.ReactNode;
  onReload: () => Promise<unknown>;
  onboarding?: boolean;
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
  return (
    <div className="contract-pdf">
      <a className="text-button" href={src} target="_blank" rel="noopener noreferrer">
        Open PDF in a new tab
      </a>
      <iframe className="contract-preview" title={title} src={src} />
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
  const subtitle =
    needsPassword && needsSignature
      ? 'Update your password, then review and sign your agreement to open Workplace.'
      : needsPassword
        ? 'Choose a personal password to open Workplace.'
        : needsSignature
          ? 'Review and sign your agreement to open Workplace.'
          : 'Your verification and agreements are complete. Awaiting final administrator activation.';

  return (
    <AuthShell
      wide
      brandTitle="Welcome to ACES Workzone"
      brandSubtitle="Finish these quick steps to unlock your workspace."
      brandBody={
        <AuthOnboardingSteps
          needsPassword={needsPassword}
          passwordSaved={passwordSaved}
          needsSignature={needsSignature}
        />
      }
      eyebrow="EMPLOYEE ONBOARDING"
      title={
        recruitmentPending && !needsPassword && !needsSignature
          ? 'Awaiting final activation'
          : 'Complete your employee onboarding'
      }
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
        {recruitmentPending && !needsPassword && !needsSignature && (
          <section className="auth-onboarding-section">
            <div className="auth-alert is-success" role="status">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>
                Verification and agreements complete — awaiting final administrator activation before
                workspace and project access are unlocked.
              </span>
            </div>
            <div style={{ marginTop: 12 }}>
              <button className="button primary" type="button" onClick={() => void onReload()}>
                Check activation status
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            </div>
          </section>
        )}
        {needsPassword && (
          <section className="auth-onboarding-section">
            <h2>Update your password</h2>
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
                    placeholder="Enter your temporary password"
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
                    placeholder="Re-enter your new password"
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
                    Update password
                    <ArrowRight size={16} aria-hidden="true" />
                  </>
                )}
              </button>
            </form>
          </section>
        )}
        {needsSignature && (
          <ProfileContracts key={String(needsPassword)} user={user} onReload={onReload} onboarding />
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
  onboarding = false,
  readOnly = false,
  focusSection,
  onClearFocus,
}: Props) {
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
    try {
      const d = await (await request('contracts')).json();
      setRecords(d.contracts);
      setRequired(d.requires_password_change);
      setPublished(d.template_published);
      setConsentText(d.consent);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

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

  const scrollToPayment = useCallback(() => {
    const el = document.getElementById('payment-details-section');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setPaymentFocusTrigger((v) => v + 1);
  }, []);

  useEffect(() => {
    if (focusSection === 'payment' && !onboarding && !profileLoading) {
      window.setTimeout(() => {
        scrollToPayment();
        onClearFocus?.();
      }, 60);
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
    canvas.current?.getContext('2d')?.clearRect(0, 0, 600, 160);
    setSignature('');
    ink.current = false;
  }
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) * 600) / r.width, ((e.clientY - r.top) * 160) / r.height];
  };
  async function previewContract() {
    setBusy(true);
    setError('');
    try {
      const r = await request('contracts/preview', { assignment_id: selected!.id, address });
      setPreview(URL.createObjectURL(await r.blob()));
      setReviewed(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function sign(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      await request('contracts/sign', {
        assignment_id: selected.id,
        address,
        method,
        ...(method === 'typed' ? {} : { signature_png: signature }),
        consent: agreed,
        template_sha256: selected.sha256,
        password,
      });
      resetReview();
      setSelected(null);
      setPreview('');
      setNotice('Your contract is signed. You can download your signed copy from Profile.');
      await Promise.all([loadContracts(), loadProfile()]);
      if (onboarding) {
        try {
          await onReload();
        } catch {
          setError('Your agreement was signed. Workplace will retry opening your workspace.');
        }
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setPassword('');
      setBusy(false);
    }
  }
  async function uploadSignature(file?: File) {
    if (!file) return;
    setError('');
    if (file.size > 2_000_000 || !['image/png', 'image/jpeg'].includes(file.type)) {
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
                  <span>Remove photo?</span>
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
                  <button type="button" className="button primary" onClick={scrollToPayment}>
                    Complete Payment Details
                  </button>
                )}
              </div>
              <ul className="profile-checklist">
                {completion.checklist.map((item) => (
                  <li key={item.key} className={item.complete ? 'is-done' : 'is-missing'}>
                    {item.complete ? <CheckCircle2 size={15} /> : <Circle size={15} />}
                    <span>{item.label}</span>
                    {!item.complete && <em className="required-tag">Required</em>}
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
        <section className="card contract-card" aria-labelledby="personal-info-heading">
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
          onSaved={() => {
            void loadProfile();
            void onReload();
          }}
        />
      )}

      <section className="card contract-card" aria-labelledby="contracts-heading">
        <div className="profile-section-head">
          <div className="contract-heading">
            <FileText />
            <div>
              <h2 id="contracts-heading">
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
          <p role="status">Loading contracts…</p>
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
            <fieldset className="signature-methods">
              <legend>Choose your electronic signature</legend>
              {[
                ['typed', 'Type my name'],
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
                      setSignature('');
                      ink.current = false;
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
                  height={160}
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
                <small>Keyboard users can use Type my name or Upload signature.</small>
              </>
            ) : (
              <label className="field">
                Signature image · PNG or JPEG
                <input
                  type="file"
                  accept="image/png,image/jpeg"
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
        <section className="card contract-card" aria-labelledby="assigned-projects-heading">
          <div className="contract-heading">
            <FolderKanban />
            <div>
              <h2 id="assigned-projects-heading">Assigned Projects</h2>
              <p>Active and archived projects you currently have access to, along with your role and assigned accounts.</p>
            </div>
          </div>
          {profileLoading ? (
            <p role="status">Loading assigned projects…</p>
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
