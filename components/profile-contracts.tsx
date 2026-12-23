'use client';
import Link from 'next/link';
import { PayoutProfile } from './payment-details';
import {useCallback,useEffect,useRef,useState} from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  LogOut,
  PenLine,
  Upload,
} from 'lucide-react';
import {
  AuthOnboardingSteps,
  AuthShell,
  PasswordInput,
  PasswordStrength,
} from './auth-shell';
import type { OnboardingRequirements } from '@/lib/contracts';
type Contract={id:string;user_id:string;name:string;email:string;title:string;sha256:string;signed_at:number|null;method:string|null;document_sha256:string|null};
type ContractUser = { id: string; name: string; email: string; role: string };
type Props = { user: ContractUser; onPasswordChange?: () => void; onReload: () => Promise<unknown>; onboarding?: boolean };
async function request(path:string,body?:unknown){const r=await fetch('/api/'+path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});if(!r.ok){let msg='Request failed. Please retry.';try{msg=(await r.json()).error??msg;}catch{}throw new Error(msg);}return r;}
const b64=(file:Blob)=>new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(new Error('Unable to read the file.'));reader.readAsDataURL(file);});
function ContractPdf({ src, title }: { src: string; title: string }) {
 return <div className="contract-pdf">
  <a className="text-button" href={src} target="_blank" rel="noopener noreferrer">Open PDF in a new tab</a>
  <iframe className="contract-preview" title={title} src={src}/>
 </div>;
}

type OnboardingProps = {
 user: ContractUser;
 requirements: OnboardingRequirements;
 onReload: Props['onReload'];
 onSignOut: () => Promise<void>;
 signOutError: string;
};

export function EmployeeOnboarding({ user, requirements, onReload, onSignOut, signOutError }: OnboardingProps) {
 const [saving, setSaving] = useState(false);
 const [passwordSaved, setPasswordSaved] = useState(false);
 const [currentPassword, setCurrentPassword] = useState('');
 const [newPassword, setNewPassword] = useState('');
 const [confirmPassword, setConfirmPassword] = useState('');
 const [error, setError] = useState('');
 const { requires_password_change: needsPassword, requires_contract_signature: needsSignature } = requirements;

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
 const subtitle = needsPassword && needsSignature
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
   title={recruitmentPending && !needsPassword && !needsSignature ? 'Awaiting final activation' : 'Complete your employee onboarding'}
   subtitle={subtitle}
   footer={
    <div className="auth-onboarding-footer">
     {signOutError ? (
      <div className="auth-alert is-error" role="alert">
       <AlertCircle size={16} aria-hidden="true" />
       <span>{signOutError}</span>
      </div>
     ) : (
      <span className="auth-footer-note">Signed in as <b>{user.email}</b></span>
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
       <span>Verification and agreements complete — awaiting final administrator activation before workspace and project access are unlocked.</span>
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
        {saving ? 'Saving…' : passwordSaved ? 'Refresh onboarding status' : <>Update password<ArrowRight size={16} aria-hidden="true" /></>}
       </button>
      </form>
     </section>
    )}
    {needsSignature && <ProfileContracts key={String(needsPassword)} user={user} onReload={onReload} onboarding/>}
   </div>
  </AuthShell>
 );
}

export default function ProfileContracts({user,onPasswordChange,onReload,onboarding=false}:Props){
 const [records,setRecords]=useState<Contract[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[required,setRequired]=useState(false),[published,setPublished]=useState(false),[consentText,setConsentText]=useState('');
 const [openPreviewId, setOpenPreviewId] = useState<string | null>(null);
 const [selected,setSelected]=useState<Contract|null>(null),[address,setAddress]=useState(''),[method,setMethod]=useState('typed'),[signature,setSignature]=useState(''),[agreed,setAgreed]=useState(false),[password,setPassword]=useState(''),[preview,setPreview]=useState(''),[reviewed,setReviewed]=useState(false);
 const [template,setTemplate]=useState<File|null>(null),[allConfirmed,setAllConfirmed]=useState(false);
 const canvas=useRef<HTMLCanvasElement>(null),drawing=useRef(false),ink=useRef(false);const isAdmin=user.role==='ADMIN';
 const load=useCallback(async()=>{setLoading(true);try{const d=await(await request('contracts')).json();setRecords(d.contracts);setRequired(d.requires_password_change);setPublished(d.template_published);setConsentText(d.consent);}catch(e){setError((e as Error).message);}finally{setLoading(false);}},[]);
 useEffect(()=>{let cancelled=false;queueMicrotask(()=>{if(!cancelled)void load()});return()=>{cancelled=true}},[load]);
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview);},[preview]);
 function resetReview(){setReviewed(false);setPreview('');setAgreed(false)}
 function start(c:Contract){resetReview();setOpenPreviewId(null);setSelected(c);setAddress('');setMethod('typed');setSignature('');setPassword('');setAgreed(false);setError('');setNotice('');ink.current=false;}
 function clear(){canvas.current?.getContext('2d')?.clearRect(0,0,600,160);setSignature('');ink.current=false;}
 const point=(e:React.PointerEvent<HTMLCanvasElement>)=>{const r=e.currentTarget.getBoundingClientRect();return[(e.clientX-r.left)*600/r.width,(e.clientY-r.top)*160/r.height];};
 async function previewContract(){setBusy(true);setError('');try{const r=await request('contracts/preview',{assignment_id:selected!.id,address});setPreview(URL.createObjectURL(await r.blob()));setReviewed(true);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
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
   resetReview();setSelected(null);
   setPreview('');
   setNotice('Your contract is signed. You can download your signed copy from Profile.');
   await load();
   if (onboarding) {
    try { await onReload(); }
    catch { setError('Your agreement was signed. Workplace will retry opening your workspace.'); }
   }
  } catch (failure) {
   setError((failure as Error).message);
  } finally {
   setPassword('');
   setBusy(false);
  }
 }
 async function uploadSignature(file?:File){if(!file)return;setError('');if(file.size>2_000_000||!['image/png','image/jpeg'].includes(file.type)){setError('Choose a PNG or JPEG signature under 2 MB.');return;}try{const bitmap=await createImageBitmap(file);const c=document.createElement('canvas');c.width=600;c.height=160;const ctx=c.getContext('2d')!;const scale=Math.min(600/bitmap.width,160/bitmap.height);ctx.drawImage(bitmap,0,0,bitmap.width*scale,bitmap.height*scale);bitmap.close();setSignature(c.toDataURL('image/png').split(',')[1]);}catch{setError('This image could not be read. Choose a PNG or JPEG.');}}
 async function publish(e:React.FormEvent){e.preventDefault();if(!template)return;setBusy(true);setError('');try{if(template.size>1_100_000)throw new Error('Upload the prepared agreement PDF under 1.1 MB.');await request('contracts/templates',{pdf_base64:await b64(template),confirm_all_employees:allConfirmed});setNotice('The agreement is now assigned to every employee account, including future employees.');setTemplate(null);setAllConfirmed(false);await load();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <div className="profile-contracts">{!onboarding&&<section className="card contract-card"><span className="eyebrow">YOUR PROFILE</span><h2>{user.name}</h2><p>{user.email}</p><button className="button" onClick={onPasswordChange}>Change password</button>{required&&<p className="notice">Choose a personal password before signing your contract. Your other sessions will be signed out.</p>}</section>}
 {!onboarding && <PayoutProfile key={user.id}/>}
 {error&&<div className="error-inline" role="alert">{error}</div>}{notice&&<div className="notice" role="status">{notice}</div>}
 <section className="card contract-card">
  <div className="contract-heading"><FileText/><div><h2>{isAdmin?'Employee contracts':'Your contracts'}</h2><p>{isAdmin?'Track pending and signed agreements across the team.':'Review your agreement, sign electronically, and keep a copy.'}</p></div></div>
  {loading ? <p role="status">Loading contracts…</p> : !records.length ? <p>No contract has been assigned yet.</p> : <div className="contract-list">{records.map(c => {
   const documentUrl = '/api/contracts/document?id=' + encodeURIComponent(c.id) + (c.signed_at ? '&signed=1' : '');
   const previewOpen = openPreviewId === c.id;
   return <article className="contract-item" key={c.id}>
    <div><h3>{c.title}</h3>{isAdmin&&<p>{c.name}<br/><small>{c.email}</small></p>}<p className={c.signed_at?'contract-signed':'contract-pending'}>{c.signed_at?<><CheckCircle2 size={15}/> Signed · {new Date(c.signed_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})} PHT</>:'Awaiting signature'}</p></div>
    <div className="contract-actions">
     <button className="button" type="button" aria-expanded={previewOpen} aria-controls={'contract-pdf-'+c.id} onClick={() => setOpenPreviewId(previewOpen ? null : c.id)}><Eye size={15}/>{previewOpen ? 'Hide preview' : 'Preview PDF'}</button>
     <a className="button" href={documentUrl+'&download=1'}><Download size={15}/>{c.signed_at?'Download signed copy':'Download agreement'}</a>
     {!c.signed_at&&c.user_id===user.id&&<button className="button primary" disabled={busy||required} onClick={()=>start(c)}><PenLine size={15}/>Review & sign</button>}
    </div>
    <div className="contract-item-preview" id={'contract-pdf-'+c.id} hidden={!previewOpen}>
     {previewOpen && <ContractPdf src={documentUrl} title={c.signed_at ? 'Signed agreement PDF' : 'Agreement PDF preview'}/>}
    </div>
   </article>;
  })}</div>}
 </section>
 {selected&&<section className="card contract-card" aria-label="Sign your contract"><h2>Review & sign</h2><p>Only sign for yourself. The agency representative, witness, and notary sections are not signed by this process.</p><label className="field">Contractor name<input readOnly value={user.name}/></label><label className="field">Residential address<textarea rows={2} maxLength={180} disabled={busy} autoFocus value={address} onChange={e=>{resetReview();setAddress(e.target.value)}} placeholder="Enter your complete residential address"/></label><button className="button" disabled={busy||address.trim().length<8} onClick={()=>void previewContract()}>Prepare contract for review</button>{preview&&<><ContractPdf src={preview} title="Your personalized agreement preview"/><p>Review all 23 pages, including the annexes. The effective date will be the date you sign in Asia/Manila.</p></>}
 <form onSubmit={sign}><fieldset className="signature-methods"><legend>Choose your electronic signature</legend>{[['typed','Type my name'],['drawn','Draw signature'],['uploaded','Upload signature']].map(([value,label])=><label key={value}><input type="radio" name="signature-method" checked={method===value} onChange={()=>{setMethod(value);setSignature('');ink.current=false;}}/>{label}</label>)}</fieldset>
 {method==='typed'?<div className="typed-signature" aria-label="Typed signature preview">{user.name}</div>:method==='drawn'?<><canvas ref={canvas} width={600} height={160} className="signature-canvas" aria-label="Draw your signature using a mouse, pen, or touch" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drawing.current=true;const ctx=e.currentTarget.getContext('2d')!;const [x,y]=point(e);ctx.beginPath();ctx.moveTo(x,y);ctx.lineWidth=2;ctx.strokeStyle='#152747';ctx.lineCap='round';}} onPointerMove={e=>{if(!drawing.current)return;const [x,y]=point(e);const ctx=e.currentTarget.getContext('2d')!;ctx.lineTo(x,y);ctx.stroke();ink.current=true;}} onPointerUp={e=>{drawing.current=false;if(ink.current)setSignature(e.currentTarget.toDataURL('image/png').split(',')[1]);}} onPointerCancel={()=>{drawing.current=false;}}/><button className="button" type="button" onClick={clear}>Clear signature</button><small>Keyboard users can use Type my name or Upload signature.</small></>:<label className="field">Signature image · PNG or JPEG<input type="file" accept="image/png,image/jpeg" onChange={e=>void uploadSignature(e.target.files?.[0])}/></label>}
 {/* eslint-disable-next-line @next/next/no-img-element */}
 {method==='uploaded'&&signature&&<img className="signature-image" src={'data:image/png;base64,'+signature} alt="Uploaded signature preview"/>}
 <label className="contract-consent"><input type="checkbox" checked={agreed} required disabled={!reviewed} onChange={e=>setAgreed(e.target.checked)}/><span>{consentText}</span></label><label className="field">Confirm your personal password<input type="password" value={password} required autoComplete="current-password" onChange={e=>setPassword(e.target.value)}/></label><p>Signing records your name, account, address, signature, document version, and signing time. Your signed copy cannot be edited.</p><div className="contract-actions"><button className="button primary" disabled={busy||!reviewed||!agreed||!password||(method!=='typed'&&!signature)} type="submit">{busy?'Saving…':'Sign agreement'}</button><button className="button" type="button" disabled={busy} onClick={()=>{resetReview();setSelected(null);setPassword('');setPreview('');}}>Cancel</button></div></form></section>}
 {isAdmin&&<><section className="card contract-card"><h2>Employee invitations</h2><Link className="button" href="/work/Bulk">Open Bulk Accounts</Link></section>
 {!published&&<section className="card contract-card"><h2>Assign the contractor agreement</h2><p>Upload the prepared ACES agreement containing the approved agency address and representative. Each contractor’s signing date becomes their effective date.</p><form onSubmit={publish}><label className="field">Prepared agreement PDF<input type="file" accept="application/pdf" required onChange={e=>setTemplate(e.target.files?.[0]??null)}/></label><label className="contract-consent"><input type="checkbox" checked={allConfirmed} onChange={e=>setAllConfirmed(e.target.checked)} required/>Assign to every employee account, including future employees.</label><button className="button primary" type="submit" disabled={busy||!template||!allConfirmed}><Upload size={16}/>Publish agreement</button></form></section>}</>}
 </div>;
}
