'use client';
import {useEffect,useRef} from 'react';
import {X} from 'lucide-react';
export default function TaskDeleteDialog({tasks,busy,error,onCancel,onConfirm}:{tasks:{id:string;video_id:string}[];busy:boolean;error:string;onCancel:()=>void;onConfirm:()=>void}) {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(()=>{dialog.current?.showModal();},[]);
    function handleBackdropMouseDown(e: React.MouseEvent<HTMLDialogElement>) {
        if (busy) return;
        const el = dialog.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const inside = e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
        if (!inside) onCancel();
    }
    return <dialog ref={dialog} className="modal task-delete-dialog" aria-labelledby="delete-title" onMouseDown={handleBackdropMouseDown} onCancel={e=>{e.preventDefault();if(!busy)onCancel();}}>
        <div className="modal-heading"><div><span className="eyebrow">DELETE TASKS</span><h2 id="delete-title">Delete {tasks.length} task{tasks.length===1?'':'s'}?</h2></div><button type="button" className="icon-button" aria-label="Close dialog" disabled={busy} onClick={onCancel}><X size={20} aria-hidden="true"/></button></div>
        <div className="modal-body"><p>Associated unpaid working-time records will also be removed. This cannot be undone.</p>
        <ul className="task-bulk-list" aria-label="Selected tasks">{tasks.map(t=><li key={t.id}><b>{t.video_id}</b></li>)}</ul>
        <p>If any selected task is no longer eligible, none will be deleted.</p>
        {error && <p role="alert" className="notice">{error}</p>}
        </div><div className="modal-footer"><button type="button" className="button" autoFocus disabled={busy} onClick={onCancel}>Cancel</button><button type="button" className="button danger-button" disabled={busy} onClick={onConfirm}>{busy?'Deleting…':`Delete ${tasks.length} task${tasks.length===1?'':'s'}`}</button></div>
    </dialog>;
}
