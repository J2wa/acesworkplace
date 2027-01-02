'use client';
import '@/app/auth.css';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Finder, zonePages, locationPage, CompanyNotice, MobileBottomNav, clearZoneCache } from '@/components/zone/shell';
import {fieldNames} from '@/lib/wz-common';
import {jump,path} from '@/components/zone/shared';
import {Home,Bell,Library,Building2,Contact,Upload,ChartColumn,Star,Receipt,KeyRound,Megaphone} from 'lucide-react';
import {
    NAV_PREFS_EVENT,
    DEFAULT_TASK_TABLE_PREFS,
    getSidebarOpen,
    setSidebarOpen,
    getCollapsedGroups,
    setCollapsedGroups,
    getFavoriteProjects,
    toggleFavoriteProject,
    getRecentProjects,
    recordRecentProject,
    getSelectedAccount,
    setSelectedAccount,
    getLastLoggedProject,
    setLastLoggedProject,
    getSavedTaskFilters,
    saveTaskFilter,
    deleteTaskFilter,
    getTaskTablePrefs,
    setTaskTablePrefs,
    getTaskDraft,
    setTaskDraft,
    clearTaskDraft,
    getListViewState,
    setListViewState,
    type SavedTaskFilter,
    type TaskTablePrefs,
    type TaskDraft,
} from '@/lib/nav-preferences';
import { formatManilaDate, formatTaskPaymentStatus, formatTaskQaStatus, formatTimesheetStatus } from '@/lib/status-labels';
import StatusBadge from '@/components/status-badge';
import TaskTableControls from '@/components/task-table-controls';
import FloatingTimer from '@/components/floating-timer';
import { getBlockedActionMessage, getProjectCategoryKind } from '@/lib/project-display';
import ProjectActions from '@/components/project-actions';
import { ClaimBadge } from '@/components/claim-badge';
import { taskMutationReason } from '@/lib/task-eligibility.mjs';
import ActionDialog from '@/components/action-dialog';
import WorkspaceSkeleton from '@/components/workspace-skeleton';
import UserPresence, {PresenceHeartbeat} from '@/components/user-presence';
import { createWorkspaceRefresh, startWorkspaceUpdates } from '@/lib/workspace-updates.mjs';
import LoadingStatus from '@/components/loading-status';
import { downloadFile } from '@/lib/download-file';
import { datePreset } from '@/lib/date-presets.mjs';
import { Fragment, useEffect, useState, useMemo, useRef } from 'react';
import { FileText, LayoutDashboard, ListChecks, Clock3, FolderKanban, Users, Wallet, Settings, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, Plus, Search, Download, Play, Square, Check, CheckCheck, X, Sun, Moon, ArrowRight, LogOut, FileSpreadsheet, History, SlidersHorizontal, CalendarDays, HelpCircle, Timer, PanelLeftClose, Menu, ShieldCheck, AlertCircle, RefreshCw, ArrowDownUp, Video, Trash2, Archive, Database, Ban, RotateCcw, UserPlus, WifiOff, Headphones, Image as ImageIcon } from 'lucide-react';
import { day, midnight, weekStart, addDays, duration, parseDuration, payrollRows, PAY_BASES, allocateTaskTime, hours, STATUSES, splitDays, duplicateEntry, overlaps } from '@/lib/core.mjs';
import { restoreWorkspace } from '@/lib/workspace-session.mjs';
import { futureOnly, needsPreview, pricingRequest, validPreview, type PricingChoice } from '@/lib/project-pricing-utils';
import { InviteSignInNotice, PendingInvite } from '@/components/invite-notices';
import { classifyAccountStatus } from '@/lib/account-status';
import type { PresenceEntry } from '@/components/admin-directory';
import { Briefcase, Eye } from 'lucide-react';
import { AuthShell, AuthSignInFeatures, PasswordInput } from '@/components/auth-shell';
import type {Row} from '@/lib/workspace-row';

const PageFallback = () => <WorkspaceSkeleton variant="page" rows={4} />;
const PanelFallback = () => <WorkspaceSkeleton variant="cards" rows={3} />;
const Zone = dynamic(() => import('@/components/zone'), { loading: PageFallback });
const OverviewBento = dynamic(() => import('@/components/overview-bento'), { loading: PageFallback });
const TimesheetsPanel = dynamic(() => import('@/components/timesheets-panel'), { loading: PageFallback });
const PayrollPanel = dynamic(() => import('@/components/payroll-panel'), { loading: PageFallback });
const CompanyProfit = dynamic(() => import('@/components/company-profit'), { loading: PageFallback });
const ProfileContracts = dynamic(() => import('@/components/profile-contracts'), { loading: PageFallback });
const EmployeeOnboarding = dynamic(() => import('@/components/profile-contracts').then(m => m.EmployeeOnboarding), { loading: PageFallback });
const RecruitmentPanel = dynamic(() => import('@/components/recruitment-panel'), { loading: PanelFallback });
const AdminDirectoryPanel = dynamic(() => import('@/components/admin-directory'), { loading: PanelFallback });
const AdminAccountInventory = dynamic(() => import('@/components/admin-account-inventory'), { loading: PanelFallback });
const ProjectAccounts = dynamic(() => import('@/components/project-accounts'), { loading: PanelFallback });
const MyWorkAccounts = dynamic(() => import('@/components/my-work-accounts'), { loading: PanelFallback });
const AccountCredentials = dynamic(() => import('@/components/account-credentials'), { loading: () => null });
const TaskClaims = dynamic(() => import('@/components/task-claims'), { loading: PanelFallback });
const BulkTaskEntry = dynamic(() => import('@/components/bulk-task-entry'), { loading: () => null });
const DirectAssignmentModal = dynamic(() => import('@/components/direct-assignment-modal'), { loading: () => null });
const ProjectTeamTab = dynamic(() => import('@/components/project-team-tab'), { loading: PanelFallback });
const ProjectInvites = dynamic(() => import('@/components/project-invites'), { loading: PanelFallback });
const ProjectPricing = dynamic(() => import('@/components/project-pricing'), { loading: () => null });
const AvailableProjectsView = dynamic(() => import('@/components/marketplace-panel').then(m => m.AvailableProjectsView), { loading: PageFallback });
const ProjectMarketplaceAdmin = dynamic(() => import('@/components/marketplace-panel').then(m => m.ProjectMarketplaceAdmin), { loading: PanelFallback });
const EmployeeTaskArchive = dynamic(() => import('@/components/employee-task-archive'), { loading: PageFallback });
const DatabaseHealth = dynamic(() => import('@/components/database-health'), { loading: PageFallback });
const TaskDeleteDialog = dynamic(() => import('@/components/task-delete-dialog'), { loading: () => null });
const TaskBulkActionDialog = dynamic(() => import('@/components/task-bulk-action-dialog'), { loading: () => null });
const ArchiveAction = dynamic(() => import('@/components/archive-action'), { loading: () => null });
const nav = [
    ['Overview', LayoutDashboard], ['Super Admin', ShieldCheck], ['Task log', ListChecks], ['Timesheets', Clock3],
    ['Projects', FolderKanban], ['Available projects', Briefcase], ['Calendar', CalendarDays], ['Payroll', Wallet], ['Home', Home],
    ['Directory', Contact], ['Notifications', Bell], ['Resources', Library],
    ['Project management', Building2], ['Team', Users], ['Bulk', Upload],
    ['Executive', ChartColumn], ['Company profit', Wallet], ['Database health', Database], ['Profile', FileText],
] as const;
const money = (n: number) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 2 }).format(n);
const newId = () => typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16))).map(x => x.toString(16).padStart(2, '0')).join('');
const initials = (s: string) => s.split(' ').map(x => x[0]).slice(0, 2).join('');
const shortDate = (d: string) => new Date(d + 'T00:00:00+08:00').toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' });
const localInput = (n: number) => new Date(n + 28800000).toISOString().slice(0, 16);
const fromInput = (s: string) => Date.parse(s + ':00+08:00');
function Badge({ status }: {
    status: string;
}) { return <span className={'badge ' + (status?.split(' ')[0].toLowerCase() ?? 'draft')}><span />{status === 'SKIPPED (NO CHANGES)' ? 'Skipped' : status?.slice(0, 1) + status?.slice(1).toLowerCase()}</span>; }
function Avatar({ name, photo, small = false }: {
    name: string;
    photo?: string | null;
    small?: boolean;
}) {
    const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
    const hues = [217, 199, 162, 232, 32, 345];
    let hash = 0;
    for (const ch of name) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
    if (photo && failedPhoto !== photo) {
        /* eslint-disable-next-line @next/next/no-img-element */
        return <img className={'avatar avatar-img ' + (small ? 'small' : '')} src={photo} alt={name} onError={() => setFailedPhoto(photo)} />;
    }
    return <span className={'avatar ' + (small ? 'small' : '')} style={{ '--avatar-hue': hues[hash % hues.length] } as React.CSSProperties}>{initials(name)}</span>;
}
export default function Workhub() {
    const [zoneProjects, setZoneProjects] = useState<Row[]>([]);
    const [zonePosts, setZonePosts] = useState<Row[]>([]);
    const [route,setRoute]=useState({p:'',tab:'overview'}),[unread,setUnread]=useState(0);
    const [financeSection, setFinanceSection] = useState<'earnings' | 'invoices' | 'history'>('earnings');
    const [managementSection, setManagementSection] = useState<'projects' | 'accounts'>('projects');
    const [collapsedGroups, setCollapsedGroupsState] = useState<Record<string, boolean>>({});
    const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
    const [recentIds, setRecentIds] = useState<string[]>([]);
    const [savedTaskFilters, setSavedTaskFilters] = useState<SavedTaskFilter[]>([]);
    const [taskTablePrefs, setTaskTablePrefsState] = useState<TaskTablePrefs>(DEFAULT_TASK_TABLE_PREFS);
    const [taskDraftBanner, setTaskDraftBanner] = useState<TaskDraft | null>(null);
    const [waitingDraft, setWaitingDraft] = useState<TaskDraft | null>(null);
    const [taskFieldErrors, setTaskFieldErrors] = useState<Record<string, string>>({});
    const [quickLogSavedMsg, setQuickLogSavedMsg] = useState('');
    const [focusVideoIdTick, setFocusVideoIdTick] = useState(0);
    const [tsAddTrigger, setTsAddTrigger] = useState(0);
    const saveAndLogAnotherRef = useRef(false);
    useEffect(() => {
        const syncPrefs = () => {
            setFavoriteIds(getFavoriteProjects());
            setRecentIds(getRecentProjects());
            setSavedTaskFilters(getSavedTaskFilters());
            setTaskTablePrefsState(getTaskTablePrefs());
        };
        setCollapsedGroupsState(getCollapsedGroups());
        syncPrefs();
        window.addEventListener(NAV_PREFS_EVENT, syncPrefs);
        window.addEventListener('storage', syncPrefs);
        return () => {
            window.removeEventListener(NAV_PREFS_EVENT, syncPrefs);
            window.removeEventListener('storage', syncPrefs);
        };
    }, []);
    function toggleNavGroup(groupId: string) {
        setCollapsedGroupsState(prev => {
            const next = { ...prev, [groupId]: !prev[groupId] };
            setCollapsedGroups(next);
            return next;
        });
    }
    useEffect(()=>{function sync(){const r=locationPage();if(r.p)setRecentIds(recordRecentProject(r.p));setPage(r.page);setRoute(r);setMobile(false)}sync();window.addEventListener('popstate',sync);return()=>window.removeEventListener('popstate',sync)},[]);
    const [data, setData] = useState<Row | null>(null), [mode, setMode] = useState('loading'), [auth, setAuth] = useState<Row>({}), [page, setPage] = useState('Overview'), [modal, setModal] = useState<Row | null>(null), [form, setForm] = useState<Row>({}), [toast, setToast] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [dark, setDark] = useState(false), [mobile, setMobile] = useState(false), [now, setNow] = useState(Date.now()), [search, setSearch] = useState(''), [tablePage, setTablePage] = useState(0), [groupBy, setGroupBy] = useState('employee'), [sort, setSort] = useState('date'), [reverse, setReverse] = useState(true), [week, setWeek] = useState(weekStart()), [timeUser, setTimeUser] = useState(''), [daily, setDaily] = useState(false), [selectedDay, setSelectedDay] = useState(day()), [auditRows, setAuditRows] = useState<Row[]>([]), [filters, setFilters] = useState<Row>({ from: weekStart(), to: day(), project: '', employee: '', account: '', status: '' });
    const [taskResult,setTaskResult] = useState<Row>({tasks:[],times:[],summaries:{},total:0});
    const [financeRange,setFinanceRange]=useState({from:addDays(day(),-29),to:day()});
    const lightTaskPage = ['Projects','Calendar','Resources','Bulk','Notifications','Directory','Task log','Task archive','Database health'].includes(page);
    const workspaceUrl = lightTaskPage ? '/api/workspace?view=tasks' : '/api/workspace?' + new URLSearchParams({scope:['Home','Executive','Overview','Timesheets'].includes(page)?'1':'0',from:page==='Executive'?financeRange.from:filters.from,to:page==='Executive'?financeRange.to:filters.to,week}).toString();
    const workspaceUrlRef = useRef(workspaceUrl);
    workspaceUrlRef.current = workspaceUrl;
    const lastRestoredUrlRef = useRef<string | null>(null);
    const [updateMessage, setUpdateMessage] = useState('');
    const [isOffline, setIsOffline] = useState(false);
    const [timeDeleteTarget, setTimeDeleteTarget] = useState<Row | null>(null);
    const [updating, setUpdating] = useState(false), [downloading, setDownloading] = useState(false), [auditLoading, setAuditLoading] = useState(false);
    useEffect(() => {
        const raf = requestAnimationFrame(() => setIsOffline(typeof navigator !== 'undefined' && navigator.onLine === false));
        const onOffline = () => setIsOffline(true);
        const onOnline = () => setIsOffline(false);
        window.addEventListener('offline', onOffline);
        window.addEventListener('online', onOnline);
        return () => {
            cancelAnimationFrame(raf);
            window.removeEventListener('offline', onOffline);
            window.removeEventListener('online', onOnline);
        };
    }, []);
    const workspaceRefresh = useMemo(() => createWorkspaceRefresh({
        getUrl: () => workspaceUrlRef.current,
        onLoading: setUpdating,
        onData: (workspace: Row) => setData(workspace),
        onExpired: () => { setData(null); setAuth(previous => ({ ...previous, user: null })); setModal(null); setMode('demo'); },
    }), []);
    useEffect(() => {
        if (mode !== 'live') return;
        const updates = startWorkspaceUpdates({
            refresh: () => workspaceRefresh.refresh(true),
            visible: () => document.visibilityState === 'visible',
            report: setUpdateMessage,
            initialDelay: 20000,
            intervalMs: 20000,
            maxDelayMs: 60000,
            hiddenDelayMs: 60000,
        });
        const resume = () => { void updates.retry(); };
        window.addEventListener('focus', resume);
        window.addEventListener('online', resume);
        document.addEventListener('visibilitychange', resume);
        return () => { updates.stop(); workspaceRefresh.invalidate(); window.removeEventListener('focus', resume); window.removeEventListener('online', resume); document.removeEventListener('visibilitychange', resume); };
    }, [mode, data?.user?.id, workspaceRefresh]);
    useEffect(() => {
        if (mode !== 'live') return;
        if (lastRestoredUrlRef.current === workspaceUrl) {
            lastRestoredUrlRef.current = null;
            return;
        }
        void workspaceRefresh.refresh().catch(error => setError(error.message));
    }, [workspaceUrl, mode, workspaceRefresh]);
    const [period, setPeriod] = useState('week');
    function applyPeriod(value:string) { setPeriod(value); if(value!=='custom') setFilters(previous=>({...previous,...datePreset(value)})); }
    const [compactNavigation, setCompactNavigation] = useState(false);
    const [hideTimer, setHideTimer] = useState(false);
    const [archiveView, setArchiveView] = useState(false);
    useEffect(() => { try { setHideTimer(localStorage.getItem('aces-hide-timer') === 'true'); } catch {} }, []);
    function toggleTimer(hidden: boolean) { setHideTimer(hidden); try { localStorage.setItem('aces-hide-timer', String(hidden)); } catch {} }
    const [sidebarHidden, setSidebarHidden] = useState(false);
    useEffect(() => {
        setSidebarHidden(!getSidebarOpen());
    }, []);
    function toggleSidebar() {
        if (compactNavigation) { setMobile(true); return; }
        const nextHidden = !sidebarHidden;
        setSidebarOpen(!nextHidden);
        setSidebarHidden(nextHidden);
        setHeaderMenu(null);
    }
    const [headerMenu, setHeaderMenu] = useState<'account' | null>(null);
    const navigationRef = useRef<HTMLElement>(null);
    const headerRef = useRef<HTMLElement>(null);
    const navigationOpen = compactNavigation ? mobile : !sidebarHidden;
    useEffect(() => {
        if (!headerMenu) return;
        const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setHeaderMenu(null); };
        const onClick = (event: MouseEvent) => { if (!headerRef.current?.contains(event.target as Node)) setHeaderMenu(null); };
        document.addEventListener('keydown', onKey);
        document.addEventListener('mousedown', onClick);
        return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onClick); };
    }, [headerMenu]);
    useEffect(() => {
        const media = window.matchMedia('(max-width: 1024px)');
        const resize = () => { setCompactNavigation(media.matches); setMobile(false); setHeaderMenu(null); };
        resize(); media.addEventListener('change', resize);
        return () => media.removeEventListener('change', resize);
    }, []);
    useEffect(() => {
        if (!compactNavigation || !mobile) return;
        const previous = document.activeElement as HTMLElement | null;
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        navigationRef.current?.querySelector<HTMLButtonElement>('.sidebar-close')?.focus();
        const keyboard = (event: KeyboardEvent) => {
            if (event.key === 'Escape') { event.preventDefault(); setMobile(false); }
            if (event.key !== 'Tab') return;
            const controls = Array.from(navigationRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled)') ?? []);
            const first = controls[0], last = controls.at(-1);
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        };
        document.addEventListener('keydown', keyboard);
        return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', keyboard); if (previous?.isConnected) previous.focus(); };
    }, [compactNavigation, mobile]);
    function closeNavigation() {
        setMobile(false);
        if (!compactNavigation) { setSidebarOpen(false); setSidebarHidden(true); }
        requestAnimationFrame(() => document.getElementById('navigation-toggle')?.focus());
    }
    const [showDeletedAccounts,setShowDeletedAccounts] = useState(false);
    const [showDeleted, setShowDeleted] = useState(false);
    const [deleteTargets, setDeleteTargets] = useState<Row[] | null>(null);
    const [deleteError, setDeleteError] = useState('');
    const [bulkAction, setBulkAction] = useState<{ kind: 'fail' | 'return'; tasks: Row[] } | null>(null);
    const [bulkActionError, setBulkActionError] = useState('');
    const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
    const [hoursApprovalProgress, setHoursApprovalProgress] = useState('');
    useEffect(() => { setSelectedTaskIds([]); }, [filters, search, sort, reverse, tablePage, page, mode]);
    const [restoreAttempt, setRestoreAttempt] = useState(0), [sessionError, setSessionError] = useState('');
    useEffect(() => {
        let cancelled = false;
        setMode('loading');
        setSessionError('');
        const targetUrl = workspaceUrlRef.current;
        restoreWorkspace(fetch, targetUrl).then(({ auth: restoredAuth, data: workspace }) => {
            if (cancelled) return;
            setAuth(restoredAuth);
            setData(workspace);
            lastRestoredUrlRef.current = workspace ? targetUrl : null;
            setMode(workspace ? 'live' : 'demo');
        }).catch((cause: unknown) => {
            if (cancelled) return;
            setSessionError(cause instanceof Error ? cause.message : 'Unable to restore your workspace. Please try again.');
            setMode('unavailable');
        });
        return () => { cancelled = true; };
    }, [restoreAttempt]);
    useEffect(() => {
        try {
            const saved = localStorage.getItem('aces-theme');
            const initialDark = saved === 'dark' ? true : saved === 'light' ? false : (document.documentElement.dataset.theme === 'dark' || window.matchMedia('(prefers-color-scheme: dark)').matches);
            setDark(initialDark);
            document.documentElement.dataset.theme = initialDark ? 'dark' : 'light';
        } catch { }
    }, []);
    const hasActiveTimer = mode === 'live' && Boolean(data?.times?.some((t: Row) => t.user_id === data?.user?.id && !t.end_ms));
    useEffect(() => {
        if (mode !== 'live') return;
        const tick = setInterval(() => setNow(Date.now()), hasActiveTimer ? 1000 : 30000);
        return () => clearInterval(tick);
    }, [mode, hasActiveTimer]);
    function toggleTheme() {
        const next = !dark;
        setDark(next);
        document.documentElement.dataset.theme = next ? 'dark' : 'light';
        try { localStorage.setItem('aces-theme', next ? 'dark' : 'light'); } catch { }
    }
    useEffect(() => {
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
        const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
        if (icon) icon.href = '/favicon.svg?v=3';
    }, [dark]);
    useEffect(() => { if (!toast)
        return; const t = setTimeout(() => setToast(''), 6500); return () => clearTimeout(t); }, [toast]);
    useEffect(() => { if (!modal)
        return; const handler = (e: KeyboardEvent) => { if (e.key === 'Escape' && modal.type !== 'bulk-task' && !busy)
        setModal(null); if (e.key === 'Tab') {
        const els = Array.from(document.querySelectorAll<HTMLElement>('.modal button,.modal input,.modal select,.modal textarea,.modal a[href]')).filter(e => !e.matches(':disabled'));
        const first = els[0], last = els.at(-1);
        if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last?.focus();
        }
        else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first?.focus();
        }
    } }; document.addEventListener('keydown', handler); return () => document.removeEventListener('keydown', handler); }, [modal, busy]);
    useEffect(() => { if (!modal) return; const t = setTimeout(() => document.querySelector<HTMLElement>('.modal input, .modal select, .modal button')?.focus(), 0); return () => clearTimeout(t); }, [modal]);
    useEffect(() => { setTablePage(0); }, [filters, search, sort, reverse]);
    const user = data?.user ?? {}, isAdmin = user.role === 'ADMIN', users = data?.users ?? [], projects = data?.projects ?? [], accounts = data?.accounts ?? [], rawTasks = mode === 'live' && page === 'Task log' ? taskResult.tasks : data?.tasks ?? [];
    const rawTimes: Row[] = useMemo(()=>mode === 'live' && page === 'Task log' ? [...new Map([...(data?.times??[]),...(taskResult.times??[])].map(t=>[t.id,t])).values()] : data?.times??[],[data?.times,taskResult.times,page,mode]);
    const [tasksLoading,setTasksLoading] = useState(false);
    const onboarding = data?.onboarding;
    const onboardingPending = Boolean(onboarding);
    const taskQuery = '/api/tasks?' + new URLSearchParams({...filters,search,sort,reverse:String(reverse),page:String(tablePage),limit:'25',background:'1'});
    const taskQueryRef = useRef(taskQuery);
    const prevTaskSearchRef = useRef(search);
    const taskRequestScheduled = useRef(false);
    const taskLastQueryTimeRef = useRef(0);
    taskQueryRef.current = taskQuery;
    const taskRefresh = useMemo(() => createWorkspaceRefresh({
        getUrl: () => taskQueryRef.current,
        isValidData: (result: Row) => Array.isArray(result?.tasks) && Number.isFinite(result?.total),
        onLoading: (loading: boolean, background: boolean) => { if (!background) setTasksLoading(loading); },
        onData: (result: Row) => {
            if(result.page>0 && result.page*result.limit>=result.total) setTablePage(Math.max(0,Math.ceil(result.total/result.limit)-1));
            else setTaskResult(result);
        },
        onExpired: () => { setData(null); setAuth(previous => ({...previous,user:null})); setModal(null); setMode('demo'); },
    }), []);
    useEffect(() => {
        if(mode !== 'live' || page !== 'Task log' || onboardingPending) return;
        const searchChanged = prevTaskSearchRef.current !== search;
        prevTaskSearchRef.current = search;
        const run = () => {
            taskRequestScheduled.current = false;
            taskLastQueryTimeRef.current = Date.now();
            void taskRefresh.refresh().catch(error => setError(error.message));
        };
        if (searchChanged) {
            taskRequestScheduled.current = true;
            const timer = setTimeout(run, 150);
            return () => { clearTimeout(timer); taskRequestScheduled.current = false; taskRefresh.invalidate(); };
        }
        run();
        return () => { taskRequestScheduled.current = false; taskRefresh.invalidate(); };
    },[mode,page,onboardingPending,taskQuery,taskRefresh,search]);
    // A workspace poll can request fresh rows, but must never cancel an in-flight
    // task page or immediately duplicate the navigation fetch.
    useEffect(() => {
        if(mode === 'live' && page === 'Task log' && !onboardingPending && !taskRequestScheduled.current && Date.now() - taskLastQueryTimeRef.current > 2000) void taskRefresh.refresh(true).catch(error => setError(error.message));
    },[data,mode,page,onboardingPending,taskRefresh]);
    const spentByTask = useMemo(()=>{
        const totals = new Map<string,number>();
        for(const time of rawTimes) if(time.end_ms) totals.set(time.task_id,(totals.get(time.task_id)??0)+(time.end_ms-time.start_ms)/1000);
        return totals;
    },[rawTimes]);
    const person = (id: string) => users.find((x: Row) => x.id === id)?.name ?? 'Unknown', personPhoto = (id: string) => (users.find((x: Row) => x.id === id)?.photo as string | null | undefined) ?? null, project = (id: string) => projects.find((x: Row) => x.id === id), account = (id: string) => accounts.find((x: Row) => x.id === id);
    const taskBasis = form.id ? (form.pay_basis ?? 'WORKING_HOUR') : (project(form.project_id)?.pay_basis ?? 'WORKING_HOUR');
    const mineTasks = isAdmin ? rawTasks : rawTasks.filter((t: Row) => t.user_id === user.id), mineTimes = isAdmin ? rawTimes : rawTimes.filter((t: Row) => t.user_id === user.id);
    const tasks = mineTasks.filter((t: Row) => (!filters.from || t.date >= filters.from) && (!filters.to || t.date <= filters.to) && (!filters.project || t.project_id === filters.project) && (!filters.employee || t.user_id === filters.employee) && (!filters.account || t.account_id === filters.account) && (!filters.status || t.status === filters.status) && [t.video_id, t.notes, person(t.user_id), account(t.account_id)?.name].join(' ').toLowerCase().includes(search.toLowerCase())).map((t: Row) => ({ ...t, spent_seconds: (spentByTask.get(t.id) ?? 0) })).sort((a: Row, b: Row) => { const av = sort === 'annotator' ? person(a.user_id) : a[sort], bv = sort === 'annotator' ? person(b.user_id) : b[sort]; return (typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv))) * (reverse ? -1 : 1); });
    const taskTotal = mode === 'live' && page === 'Task log' ? taskResult.total : tasks.length;
    const visibleTasks = mode === 'live' && page === 'Task log' ? taskResult.tasks : tasks.slice(page === 'Overview' ? 0 : tablePage * 25, page === 'Overview' ? 5 : (tablePage + 1) * 25);
    const employeeCanApproveTask = (t: Row) => t.user_id === user.id && t.pay_basis === 'TASK' && project(t.project_id)?.pay_basis === 'TASK' && project(t.project_id)?.employee_approval_enabled === 1 && project(t.project_id)?.status === 'active' && !project(t.project_id)?.deleted_at && data?.assignments.some((a: Row) => a.project_id === t.project_id && a.user_id === user.id) && data?.account_assignments.some((a: Row) => a.account_id === t.account_id && a.user_id === user.id) && account(t.account_id)?.active === 1 && !account(t.account_id)?.deleted_at;
    const canApproveTask = (t: Row) => (isAdmin || employeeCanApproveTask(t)) && !t.paid_invoice_id && ['PENDING', 'RETURNED'].includes(t.status) && !data?.sheets.some((sheet: Row) => sheet.user_id === t.user_id && ['SUBMITTED', 'APPROVED'].includes(sheet.status) && t.date >= sheet.week_start && t.date < addDays(sheet.week_start, 7));
    const mutationReason = (t: Row, deleting = true) => taskMutationReason(t,user,rawTimes,data?.sheets ?? [],deleting,now);
    const canApproveHours = (t: Row) => !t.paid_invoice_id && t.spent_seconds > 0 && ['PENDING', 'RETURNED'].includes(t.hours_status);
    const canFailTask = (t: Row) => isAdmin && !mutationReason(t, false);
    const canReturnTask = (t: Row) => isAdmin && t.status !== 'FAILED' && !t.paid_invoice_id && !t.invoice_locked && !rawTimes.some((x: Row) => x.task_id === t.id && (x.paid_invoice_id || x.end_ms === null)) && !data?.sheets.some((s: Row) => s.user_id === t.user_id && ['SUBMITTED', 'APPROVED'].includes(s.status) && ((s.start_ms < midnight(t.date) + 1 && s.end_ms > midnight(t.date)) || rawTimes.some((x: Row) => x.task_id === t.id && x.end_ms && s.start_ms < x.end_ms && s.end_ms > x.start_ms)));
    const canSelectTask = (t: Row) => !mutationReason(t) || canApproveTask(t) || (isAdmin && (canApproveHours(t) || canFailTask(t) || canReturnTask(t)));
    const selectableTasks = visibleTasks.filter(canSelectTask);
    const selectedTasks = visibleTasks.filter((t: Row) => selectedTaskIds.includes(t.id));
    const selectedSelectableTasks = selectableTasks.filter((t: Row) => selectedTaskIds.includes(t.id));
    const approvalSelected = selectedTasks.filter(canApproveTask);
    const hoursSelected = selectedTasks.filter(canApproveHours);
    const deleteSelected = selectedTasks.filter((t: Row) => !mutationReason(t));
    const returnSelected = selectedTasks.filter(canReturnTask);
    const failSelected = selectedTasks.filter(canFailTask);
    function confirmTaskDeletion(targets: Row[]) { setDeleteError(''); setDeleteTargets(targets.map(t=>({...t}))); }
    async function deleteSelectedTasks() {
        if (!deleteTargets || busy) return;
        setBusy(true); setDeleteError('');
        try {
            const result = await mutate('tasks/bulk-delete',{tasks:deleteTargets.map(t=>({id:t.id,version:t.version}))});
            setSelectedTaskIds([]); setDeleteTargets(null); setModal(null);
            setToast(result.message ?? `Deleted ${deleteTargets.length} tasks.`);
        } catch(error) { setDeleteError((error as Error).message); }
        finally {setBusy(false);}
    }
    function confirmTaskBulkAction(kind: 'fail' | 'return', targets: Row[]) {
        if (!targets.length) return;
        setBulkActionError('');
        setBulkAction({ kind, tasks: targets.map(t => ({ ...t })) });
    }
    async function executeTaskBulkAction(reason: string) {
        if (!bulkAction || busy) return;
        setBusy(true); setBulkActionError('');
        try {
            const endpoint = bulkAction.kind === 'fail' ? 'tasks/bulk-fail' : 'tasks/bulk-return';
            const result = await mutate(endpoint, {
                tasks: bulkAction.tasks.map(t => ({ id: t.id, version: t.version })),
                reason,
            });
            setSelectedTaskIds([]); setBulkAction(null); setModal(null);
            setToast(result.message ?? (bulkAction.kind === 'fail' ? `Failed ${bulkAction.tasks.length} tasks.` : `Returned ${bulkAction.tasks.length} tasks.`));
        } catch (failure) {
            setBulkActionError((failure as Error).message);
        } finally {
            setBusy(false);
        }
    }
    async function approveSelectedHours() {
        if (!isAdmin || busy || !hoursSelected.length) return;
        const targets = hoursSelected.map((task: Row) => ({ task_id: task.id, signature: task.hours_signature }));
        let confirmed = 0;
        setBusy(true); setError('');
        try {
            for (let offset = 0; offset < targets.length; offset += 100) {
                setHoursApprovalProgress(`Approving ${confirmed}/${targets.length}…`);
                const response = await fetch('/api/task-hours/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tasks: targets.slice(offset, offset + 100) }) });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error ?? 'Unable to approve hours.');
                confirmed += result.approved + result.already_approved;
            }
            setToast(`Hours approved for ${confirmed} task${confirmed === 1 ? '' : 's'}.`);
        } catch (cause) { const e=cause as Error & {duplicate?:boolean;existing_id?:string;existing?:Row};
            setError(`${confirmed ? `Hours approval confirmed for ${confirmed} tasks. ` : ''}${e.message ?? 'Could not confirm the remaining approvals.'} Refresh the list before trying again.`);
        } finally {
            try { await reload(); } catch { setError(previous => `${previous ? previous + ' ' : ''}The list could not refresh. Reload Workzone to see the latest approvals.`); }
            setHoursApprovalProgress(''); setBusy(false);
        }
    }
    async function approveTasks(rows: Row[]) {
        if (busy || !rows.length || !rows.every(canApproveTask)) return;
        setBusy(true); setError('');
        try {
            const r = await fetch('/api/task-status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tasks: rows.map(t => ({ id: t.id, version: t.version })) }) });
            const result = await r.json();
            if (!r.ok) throw new Error(result.error ?? 'Unable to approve tasks.');
            setToast(result.message);
            await reload();
        } catch (cause) { const e=cause as Error & {duplicate?:boolean;existing_id?:string;existing?:Row}; setError(e.message); }
        finally { setBusy(false); }
    }
    const times = mineTimes.filter((t: Row) => (!filters.project || t.project_id === filters.project) && (!filters.employee || t.user_id === filters.employee) && (!filters.account || rawTasks.some((r: Row) => r.id === t.task_id && r.account_id === filters.account)) && (!filters.status || rawTasks.some((r: Row) => r.id === t.task_id && r.status === filters.status)));
    const filteredTime = times.flatMap((t: Row) => splitDays(t.start_ms, t.end_ms ?? now).filter((d: Row) => (!filters.from || d.date >= filters.from) && (!filters.to || d.date <= filters.to)).map((d: Row) => ({ ...t, ...d })));
    const totalSeconds = filteredTime.reduce((a: number, t: Row) => a + t.seconds, 0), pending = tasks.filter((t: Row) => t.status === 'PENDING').length;
    const payRows = payrollRows({ tasks: rawTasks, times: rawTimes, sheets: data?.sheets ?? [] }, filters);
    const active = rawTimes.find((t: Row) => t.user_id === user.id && !t.end_ms), allowedProjects = projects.filter((p: Row) => p.status === 'active' && (isAdmin || data?.assignments.some((a: Row) => a.user_id === user.id && a.project_id === p.id)));
    const timerProjects = allowedProjects.filter((p: Row) => p.time_tracking_enabled === 1);
    function go(p: string,project='',tab='overview') {
        if (project) setRecentIds(recordRecentProject(project));
        const LIST_PAGES = ['Task log', 'Projects', 'Team'];
        if (user?.id && LIST_PAGES.includes(page)) {
            setListViewState(`list:${String(user.id)}:${page}`, {
                filters: page === 'Task log' ? { search } : undefined,
                scrollY: window.scrollY,
            });
        }
        history.pushState(null,'',project?path(project,tab):jump(p));
        setRoute({p:project,tab});
        setPage(p); setMobile(false); setHeaderMenu(null);
        if (user?.id && LIST_PAGES.includes(p)) {
            const saved = getListViewState<{ search?: string }>(`list:${String(user.id)}:${p}`);
            setSearch(p === 'Task log' ? (saved?.filters?.search ?? '') : '');
            const y = typeof saved?.scrollY === 'number' ? saved.scrollY : 0;
            requestAnimationFrame(() => window.scrollTo(0, y));
        } else {
            window.scrollTo(0,0);
            setSearch('');
        }
    }
    useEffect(() => {
        if (error && modal) document.querySelector('.modal .error-inline')?.scrollIntoView({block:'nearest'});
    }, [error, modal]);
    function delegateTask() { open('task'); setForm(previous => ({ ...previous, user_id: '' })); }
    const [projectModalTab, setProjectModalTab] = useState<'settings' | 'team'>('settings');
    const [projectTeamCount, setProjectTeamCount] = useState<number | null>(null);
    const [profileFocus, setProfileFocus] = useState<string>('');
    function eligibleAccountsFor(projectId: string): Row[] {
        if (!projectId) return [];
        return accounts.filter(
            (a: Row) =>
                a.project_id === projectId &&
                a.active &&
                !a.deleted_at &&
                (isAdmin || (data?.account_assignments ?? []).some((x: Row) => x.account_id === a.id && x.user_id === user.id)),
        );
    }
    function preferredAccountId(projectId: string, overrideId?: string): string {
        if (!projectId) return '';
        const eligible = eligibleAccountsFor(projectId);
        if (overrideId && eligible.some((a: Row) => a.id === overrideId)) return overrideId;
        if (eligible.length === 1) return String(eligible[0].id);
        const saved = getSelectedAccount(projectId);
        if (saved && eligible.some((a: Row) => a.id === saved)) return saved;
        return '';
    }
    useEffect(() => {
        if (!user?.id) { setWaitingDraft(null); return; }
        const syncDraft = () => setWaitingDraft(getTaskDraft(String(user.id)));
        syncDraft();
        window.addEventListener(NAV_PREFS_EVENT, syncDraft);
        window.addEventListener('storage', syncDraft);
        return () => {
            window.removeEventListener(NAV_PREFS_EVENT, syncDraft);
            window.removeEventListener('storage', syncDraft);
        };
    }, [user?.id]);
    useEffect(() => {
        if (!focusVideoIdTick) return;
        const t = setTimeout(() => {
            document.getElementById('task-video-id-input')?.focus();
        }, 40);
        return () => clearTimeout(t);
    }, [focusVideoIdTick]);
    const draftPreviewActive = Boolean(data?.employee_preview?.active);
    useEffect(() => {
        if (modal?.type !== 'task' || form.id || draftPreviewActive || !user?.id) return;
        const customMap = (form.customFields && typeof form.customFields === 'object' ? form.customFields : {}) as Record<string, string>;
        const hasCustom = Object.values(customMap).some(v => String(v ?? '').trim().length > 0);
        const isDirty = Boolean(
            String(form.video_id ?? '').trim() ||
            String(form.notes ?? '').trim() ||
            Number(form.minutes ?? 0) > 0 ||
            (form.duration && form.duration !== '0:00:00') ||
            hasCustom,
        );
        if (!isDirty) return;
        const draftPayload: TaskDraft = {
            project_id: String(form.project_id ?? ''),
            account_id: String(form.account_id ?? ''),
            user_id: form.user_id ? String(form.user_id) : undefined,
            date: String(form.date ?? day()),
            video_id: String(form.video_id ?? ''),
            duration: String(form.duration ?? '0:00:00'),
            status: String(form.status ?? 'PENDING'),
            minutes: Number(form.minutes ?? 0) || 0,
            notes: String(form.notes ?? ''),
            customFields: customMap,
            savedAt: Date.now(),
        };
        setTaskDraft(String(user.id), draftPayload);
    }, [modal?.type, form.id, form.project_id, form.account_id, form.user_id, form.date, form.video_id, form.duration, form.status, form.minutes, form.notes, form.customFields, draftPreviewActive, user?.id]);
    function open(type: string, row?: Row, initialTab: 'settings' | 'team' = 'settings', opts?: { projectId?: string; accountId?: string }) { if (type === 'task' && row?.paid_invoice_id) { setError('This task has been paid and is locked.'); return; } setError(''); setTaskFieldErrors({}); setQuickLogSavedMsg(''); setModal({ type, row }); if (type === 'task') {
        const lastLogged = getLastLoggedProject();
        const routeAllowed = route.p && allowedProjects.some((p: Row) => p.id === route.p) ? route.p : '';
        const optAllowed = opts?.projectId && allowedProjects.some((p: Row) => p.id === opts.projectId) ? opts.projectId : '';
        const lastAllowed = lastLogged && allowedProjects.some((p: Row) => p.id === lastLogged) ? lastLogged : '';
        const defaultProjectId = optAllowed || routeAllowed || lastAllowed || (allowedProjects[0]?.id ?? '');
        if (!row && user?.id) {
            setTaskDraftBanner(getTaskDraft(String(user.id)));
        } else {
            setTaskDraftBanner(null);
        }
        setForm(row ? { ...row, status: isAdmin ? row.status : (row.status === 'SKIPPED (NO CHANGES)' ? row.status : 'PENDING'), duration: duration(row.duration_seconds), minutes: 0, customFields: {} } : { user_id: user.id, date: day(), project_id: defaultProjectId, account_id: preferredAccountId(defaultProjectId, opts?.accountId), video_id: '', duration: '0:00:00', status: 'PENDING', minutes: 0, notes: '', customFields: {} });
    }
    else if (type === 'time')
        setForm(row ? { ...row, start: localInput(row.start_ms), end: localInput(row.end_ms) } : { project_id: allowedProjects[0]?.id ?? '', task_id: '', start: localInput(now - 3600000), end: localInput(now), notes: '' });
    else if (type === 'timer')
        setForm({ project_id: (route.p && timerProjects.some((p: Row) => p.id === route.p) ? route.p : timerProjects[0]?.id ?? ''), task_id: '' });
    else if (type === 'project') {
        setProjectModalTab(row ? initialTab : 'settings');
        setProjectTeamCount(row ? users.filter((u: Row) => !u.deleted_at && data?.assignments.some((a: Row) => a.project_id === row.id && a.user_id === u.id)).length : 0);
        const initialProject = row ? { ...row, employee_approval_enabled:row.employee_approval_enabled??0, work_enabled:row.work_enabled??0,work_url:row.work_url??'',assistant_enabled:row.assistant_enabled??0,assistant_url:row.assistant_url??'', claiming_enabled:row.claiming_enabled??0,claim_deadline_hours:row.claim_deadline_hours??24,claim_max_active:row.claim_max_active??1,time_tracking_enabled: row.time_tracking_enabled ?? 0, employee_ids: data?.assignments.filter((a: Row) => a.project_id === row.id).map((a: Row) => a.user_id), pay_basis: row.pay_basis ?? 'WORKING_HOUR', rate: row.rate_cents / 100, client_rate: row.client_rate_cents == null ? '' : row.client_rate_cents / 100 } : { employee_approval_enabled:0, work_enabled:0,work_url:'',assistant_enabled:0,assistant_url:'',claiming_enabled:0,claim_deadline_hours:24,claim_max_active:1,time_tracking_enabled: 0, pay_basis: 'WORKING_HOUR', name: '', description: '', status: 'active', hourly_target: 40, rate: 150, client_rate: '', color: '#2563eb', employee_ids: [] };
        originalProject.current=initialProject;
        setForm(initialProject);
        setPricing(futureOnly);
    }
    else if (type === 'account')
        setForm(row ? { ...row, employee_ids: data?.account_assignments.filter((a: Row) => a.account_id === row.id).map((a: Row) => a.user_id) } : { project_id: projects[0]?.id ?? '', name: '', active: 1, employee_ids: [] });
    else if (type === 'user')
        setForm(row ? { ...row, password: '' } : { name: '', email: '', role: 'EMPLOYEE', active: 1, password: '' });
    else
        setForm({}); }
    async function reload() { await workspaceRefresh.refresh(); }
    async function mutate(path: string, body: Row): Promise<Row> { if (String(mode) === 'demo')
        return demoMutate(path, body); const r = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), j = await r.json(); if (!r.ok) {
        if (r.status === 401) {
            setAuth({ ...auth, user: null });
        }
        throw Object.assign(new Error(j.error), j);
    } await reload(); return j; }
    function demoMutate(path: string, b: Row) {
        if (path.startsWith('claims/')) throw new Error('Task claiming is available in the live workspace. Sign in to your employee account to claim tasks.');
        if (path === 'tasks/bulk-fail' || path === 'tasks/bulk-return') throw new Error('Bulk fail/return is available in the live workspace.');
        const d = structuredClone(data!), id = b.id ?? newId(), stamp = Date.now();
        let warning = null;
        const put = (key: string, row: Row) => { d[key] = [row, ...d[key].filter((r: Row) => r.id !== row.id)]; };
        const lock = (start: number, end: number, who = user.id) => { if (d.sheets.some((s: Row) => s.user_id === who && ['SUBMITTED', 'APPROVED'].includes(s.status) && midnight(s.week_start) < end && midnight(addDays(s.week_start, 7)) > start))
            throw new Error('This week is locked. Return the timesheet before editing.'); };
        const checkTime = (start: number, end: number, except?: string) => { if (end <= start || end > stamp + 60000 || end - start > 86400000)
            throw new Error('Use a positive duration of up to 24 hours, ending no later than now.'); lock(start, end); if (d.times.some((t: Row) => t.user_id === user.id && t.id !== except && overlaps({ start_ms: start, end_ms: end }, t)))
            throw new Error('This time overlaps another entry or running timer.'); };
        if (path === 'tasks/bulk-delete') {
            for (const selected of b.tasks) {
                const task = d.tasks.find((t:Row)=>t.id===selected.id);
                if (!task || task.version !== selected.version) throw new Error('This task changed; refresh and retry.');
                const reason = taskMutationReason(task,user,d.times,d.sheets);
                if (reason) throw new Error(reason);
            }
            const ids = new Set(b.tasks.map((t:Row)=>t.id));
            d.tasks = d.tasks.filter((t:Row)=>!ids.has(t.id));
            d.times = d.times.filter((t:Row)=>!ids.has(t.task_id));
            setData(d);
            return {saved:true,message:`Deleted ${ids.size} tasks and linked unpaid working time.`};
        }
        if (path === 'tasks') {
            const dup = duplicateEntry(d.tasks, b.project_id, b.account_id, b.video_id, b.id);
            if (dup)
                throw Object.assign(new Error('This video ID already exists in this project and account.'), { existing_id: isAdmin || dup.user_id === user.id ? dup.id : null, duplicate: true });
            if (!b.account_id)
                throw new Error('Choose an account.');
            const seconds = parseDuration(b.duration), old = d.tasks.find((t: Row) => t.id === b.id);
            if (old && old.user_id !== user.id && !isAdmin)
                throw new Error('You can only edit your own tasks.');
            if (!isAdmin && !['PENDING', 'SKIPPED (NO CHANGES)'].includes(b.status))
                throw new Error('Only admins can approve or return tasks.');
            lock(midnight(b.date), midnight(b.date) + 1, old?.user_id ?? user.id);
            if (b.minutes > 0) {
                if (old) throw new Error('Edit working time in Timesheets to avoid double counting.');
                const slots = allocateTaskTime(b.date, b.minutes, d.times.filter((t: Row) => t.user_id === user.id), stamp);
                for (const slot of slots) {
                    checkTime(slot.start_ms, slot.end_ms);
                    d.times.push({ id: newId(), user_id: user.id, project_id: b.project_id, task_id: id, ...slot, rate_cents: project(b.project_id)?.rate_cents ?? 0, source: 'task', notes: 'Task minutes: automatically allocated; not exact clock times.' });
                }
            }
            put('tasks', { ...old, ...b, id, duration_seconds: seconds, version: (old?.version ?? 0) + 1, user_id: old?.user_id ?? user.id, created_at: old?.created_at ?? stamp, updated_at: stamp });
        }
        else if (path === 'time') {
            checkTime(b.start_ms, b.end_ms, b.id);
            put('times', { ...b, id, user_id: user.id, source: 'manual', rate_cents: d.times.find((t: Row) => t.id === b.id)?.rate_cents ?? project(b.project_id)?.rate_cents ?? 0 });
        }
        else if (path === 'timer') {
            if (b.action === 'start') {
                if (project(b.project_id)?.time_tracking_enabled !== 1) throw new Error('Time tracking is disabled for this project.');
                if (active)
                    throw new Error('A timer is already running.');
                lock(stamp, stamp + 1);
                if (d.times.some((t: Row) => t.user_id === user.id && overlaps({ start_ms: stamp, end_ms: null }, t)))
                    throw new Error('This timer overlaps existing time.');
                d.times.push({ id, user_id: user.id, project_id: b.project_id, task_id: b.task_id || null, start_ms: stamp, end_ms: null, rate_cents: project(b.project_id)?.rate_cents ?? 0, source: 'timer' });
            }
            else {
                if (!active)
                    throw new Error('No timer is running.');
                lock(active.start_ms, stamp);
                d.times = d.times.map((t: Row) => t.id === active.id ? { ...t, end_ms: stamp } : t);
            }
        }
        else if (path === 'timesheets') {
            const who = b.action === 'submit' ? user.id : b.user_id, old = d.sheets.find((s: Row) => s.user_id === who && s.week_start === b.week_start);
            if (b.action === 'submit' && active)
                throw new Error('Stop the timer before submitting.');
            if (b.action === 'submit' && !d.times.some((t: Row) => t.user_id === who && t.end_ms && t.start_ms < midnight(addDays(b.week_start, 7)) && t.end_ms > midnight(b.week_start)))
                throw new Error('Log some working time before submitting.');
            if (b.action === 'return' && !b.comment)
                throw new Error('Add a return comment.');
            if (b.action !== 'submit' && !isAdmin)
                throw new Error('Admin access required.');
            put('sheets', { id: old?.id ?? id, user_id: who, week_start: b.week_start, status: b.action === 'submit' ? 'SUBMITTED' : b.action === 'approve' ? 'APPROVED' : 'RETURNED', comment: b.comment ?? '' });
        }
        else if (['projects', 'accounts', 'users'].includes(path)) {
            if (!isAdmin)
                throw new Error('Admin access required.');
            if (path === 'users') {
                if (!b.name || !b.email)
                    throw new Error('Name and email are required.');
                if (d.users.some((u: Row) => u.id !== id && u.email === b.email))
                    throw new Error('This email already exists.');
                const { password: _, ...safe } = b;
                put(path, { ...safe, id });
            }
            else {
                put(path, { ...b, id });
                const key = path === 'projects' ? 'assignments' : 'account_assignments', field = path === 'projects' ? 'project_id' : 'account_id';
                d[key] = [...d[key].filter((a: Row) => a[field] !== id), ...b.employee_ids.map((who: string) => ({ [field]: id, user_id: who }))];
            }
        }
        else if (path === 'auth/password')
            return { message: 'Passwords are managed in the live workspace.' };
        d.audit = [{ id: newId(), actor: user.name, entity: path, entity_id: id, action: b.id ? 'updated' : 'created', after_json: JSON.stringify({ ...b, password: undefined }), created_at: stamp }, ...(d.audit ?? [])];
        if (['time', 'tasks', 'timer'].includes(path)) {
            const dailyTotal = d.times.filter((t: Row) => t.user_id === user.id && t.end_ms).flatMap((t: Row) => splitDays(t.start_ms, t.end_ms));
            if (dailyTotal.filter((t: Row) => t.date === day()).reduce((a: number, t: Row) => a + t.seconds, 0) > 43200)
                warning = 'More than 12 hours logged today. Please review.';
        }
        setData(d);
        return { saved: true, warning };
    }
    const [previewModal, setPreviewModal] = useState(false);
    const [previewEmployees, setPreviewEmployees] = useState<Row[]>([]);
    const [previewTargetId, setPreviewTargetId] = useState('');
    const [previewBusy, setPreviewBusy] = useState(false);
    const [pricing,setPricing] = useState<PricingChoice>(futureOnly);
    const originalProject = useRef<Row | null>(null);
    const [bulkAssignProject, setBulkAssignProject] = useState<Row | null>(null);
    const [bulkAssignPickerOpen, setBulkAssignPickerOpen] = useState(false);
    const [accountInventoryFilter, setAccountInventoryFilter] = useState('');
    const [teamPresenceMap, setTeamPresenceMap] = useState<Map<string, PresenceEntry> | undefined>(undefined);
    const previewReturnPageRef = useRef('Overview');
    const assignAfterSaveRef = useRef(false);
    useEffect(() => {
        if (!previewModal) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !previewBusy) {
                e.preventDefault();
                setPreviewModal(false);
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [previewModal, previewBusy]);
    useEffect(() => {
        if (!bulkAssignPickerOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                setBulkAssignPickerOpen(false);
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [bulkAssignPickerOpen]);
    const inPreview = Boolean(data?.employee_preview?.active);
    useEffect(() => {
        if (page !== 'Team' || !isAdmin || mode !== 'live' || inPreview) return;
        let stopped = false;
        let running = false;
        const controller = new AbortController();
        async function loadPresence() {
            if (stopped || running || document.visibilityState !== 'visible') return;
            running = true;
            try {
                const res = await fetch('/api/admin/presence', { cache: 'no-store', signal: controller.signal });
                if (!res.ok) return;
                const j = await res.json();
                if (!stopped && Array.isArray(j.users)) {
                    const next = new Map<string, PresenceEntry>();
                    for (const u of j.users as PresenceEntry[]) next.set(String(u.id), u);
                    setTeamPresenceMap(next);
                }
            } catch {
                /* Non-blocking live presence refresh. */
            } finally {
                running = false;
            }
        }
        void loadPresence();
        const timer = window.setInterval(() => void loadPresence(), 30000);
        const onVis = () => void loadPresence();
        document.addEventListener('visibilitychange', onVis);
        return () => {
            stopped = true;
            controller.abort();
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', onVis);
        };
    }, [page, isAdmin, mode, inPreview]);
    function openBulkAssignFlow() {
        const directActive = projects.filter((p: Row) => p.status === 'active' && !p.deleted_at && !p.is_leads_linked);
        if (directActive.length === 1) {
            setBulkAssignProject(directActive[0]);
            return;
        }
        if (directActive.length > 1) {
            setBulkAssignPickerOpen(true);
            return;
        }
        setToast('Create or activate a direct Workzone project first.');
    }
    const assignedProjects = new Map<string, Row>();
    if (!isAdmin) {
        for (const p of allowedProjects) if (!p.deleted_at) assignedProjects.set(p.id, p);
    }
    function renderProjectActions(projectId: string) {
        const assigned = assignedProjects.get(projectId);
        if (!assigned) return null;
        const basis = assigned.pay_basis ?? 'WORKING_HOUR';
        const canTimer = basis !== 'TASK' && timerProjects.some((tp: Row) => tp.id === projectId);
        const isTracking = active?.project_id === projectId;
        const otherTimerRunning = !!active && !isTracking;
        const activeTimerProjectName = active ? String(project(active.project_id)?.name ?? '').split(' – ')[0] : '';
        const activeTimerProjectId = active ? String(active.project_id) : undefined;
        const activeTimerElapsed = active ? duration((now - Number(active.start_ms)) / 1000) : undefined;
        const isFavorite = favoriteIds.includes(projectId);
        return (
            <ProjectActions
                project={assigned}
                reload={reload}
                preview={inPreview}
                canTimer={canTimer}
                isTracking={isTracking}
                otherTimerRunning={otherTimerRunning}
                activeTimerProjectName={activeTimerProjectName}
                activeTimerProjectId={activeTimerProjectId}
                activeTimerElapsed={activeTimerElapsed}
                busy={busy}
                isFavorite={isFavorite}
                blockedHint={getBlockedActionMessage(assigned.work_action_reason)}
                onToggleFavorite={() => setFavoriteIds(toggleFavoriteProject(projectId))}
                onStartTimer={() => {
                    open('timer');
                    setForm(prev => ({ ...prev, project_id: projectId }));
                }}
                onStopTimer={() => {
                    void act('timer', { action: 'stop' }, false);
                }}
                onOpenActiveTimerProject={(pid) => go('Projects', pid)}
                onOpenAccounts={() => go('Projects', projectId, 'accounts')}
                onOpenGuidelines={() => go('Projects', projectId, 'guidelines')}
                onLogTask={() => open('task', undefined, 'settings', { projectId })}
            />
        );
    }
    async function openEmployeePreviewModal() {
        setHeaderMenu(null);
        setPreviewModal(true);
        setError('');
        try {
            const r = await fetch('/api/preview/employees', { cache: 'no-store' });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j.error || 'Could not load employees.');
            setPreviewEmployees(Array.isArray(j.employees) ? j.employees : []);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Unable to load preview employees.');
        }
    }
    async function enterEmployeePreview(modeChoice: 'generic' | 'employee', targetUserId?: string) {
        if (!inPreview) previewReturnPageRef.current = page;
        setPreviewBusy(true);
        setError('');
        try {
            const r = await fetch('/api/preview/enter', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mode: modeChoice, ...(modeChoice === 'employee' ? { targetUserId } : {}) }),
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j.error || 'Could not enter Employee Preview.');
            clearZoneCache();
            setPreviewModal(false);
            history.pushState(null, '', jump('Overview'));
            setPage('Overview');
            setRoute({ p: '', tab: 'overview' });
            await reload();
            setToast('Entered read-only Employee Preview.');
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to enter preview.');
        } finally {
            setPreviewBusy(false);
        }
    }
    async function exitEmployeePreview() {
        const returnPage = previewReturnPageRef.current || 'Overview';
        setPreviewBusy(true);
        setError('');
        try {
            const r = await fetch('/api/preview/exit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}',
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(j.error || 'Could not exit Employee Preview.');
            clearZoneCache();
            history.pushState(null, '', jump(returnPage));
            setPage(returnPage);
            setRoute({ p: '', tab: 'overview' });
            await reload();
            setToast('Returned to Super Admin view.');
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to exit preview.');
        } finally {
            setPreviewBusy(false);
        }
    }
    async function act(path: string, body: Row, close = true): Promise<Row | null> { if (inPreview) { setError('Employee Preview is read-only. Exit preview to make changes.'); return null; } setBusy(true); setError(''); try {
        const result = await mutate(path, body);
        if (path === 'tasks/fail') {
            setTaskResult(previous => ({...previous,tasks:previous.tasks.filter((task: Row) => task.id !== body.id)}));
            if (page === 'Task log') void taskRefresh.refresh(true).catch(error => setError(error.message));
        }
        setToast(result.warning ? 'Saved. ' + result.warning : result.message ?? 'Saved');
        if (close)
            setModal(null);
        return result;
    }
    catch (cause) { const e=cause as Error & {duplicate?:boolean;existing_id?:string;existing?:Row};
        setError(e.message);
        if (path === 'tasks') {
            const msg = String(e.message ?? '').toLowerCase();
            if (e.duplicate || msg.includes('task id') || msg.includes('video id')) setTaskFieldErrors(prev => ({ ...prev, video_id: e.message }));
            else if (msg.includes('account')) setTaskFieldErrors(prev => ({ ...prev, account_id: e.message }));
            else if (msg.includes('minute') || msg.includes('unlogged time')) setTaskFieldErrors(prev => ({ ...prev, minutes: e.message }));
            else if (msg.includes('h:mm:ss') || msg.includes('duration')) setTaskFieldErrors(prev => ({ ...prev, duration: e.message }));
            else if (msg.includes('date') || msg.includes('week is locked')) setTaskFieldErrors(prev => ({ ...prev, date: e.message }));
        }
        if (e.duplicate)
            setModal(m => ({ ...m, duplicate: e.existing_id ?? true, existing: e.existing }));
        return null;
    }
    finally {
        setBusy(false);
    } }
    const duplicateTask = modal?.type==='task' ? (rawTasks.find((t:Row)=>t.id!==form.id && t.project_id===form.project_id && t.account_id===form.account_id && t.video_id===form.video_id) ?? (modal.existing?.video_id===form.video_id && modal.existing?.project_id===form.project_id && modal.existing?.account_id===form.account_id ? modal.existing : null)) : null;
    function reviewDuplicate() {
        if(!duplicateTask || duplicateTask.paid_invoice_id)return;
        const draft={...form}, existing=duplicateTask;
        open('task',existing);
        setForm(f=>({...f,date:draft.date,duration:draft.duration,status:draft.status,notes:draft.notes,minutes:0}));
        setToast('Review the existing entry, then Save changes to confirm. Linked working time is unchanged.');
    }
    async function submit(e: React.FormEvent) { e.preventDefault(); if (!modal)
        return; const t = modal.type; if (t === 'task') {
        const shouldContinue = saveAndLogAnotherRef.current && !form.id;
        saveAndLogAnotherRef.current = false;
        const errs: Record<string, string> = {};
        if (!form.date) errs.date = 'Choose a task date (PHT).';
        if (isAdmin && !form.id && !form.user_id) errs.user_id = 'Select an annotator.';
        if (!form.project_id) errs.project_id = 'Select a project.';
        if (!form.account_id) {
            const eligCount = eligibleAccountsFor(String(form.project_id ?? '')).length;
            errs.account_id = eligCount > 1 ? `Choose one of the ${eligCount} eligible work accounts.` : 'Select a work account.';
        }
        if (!String(form.video_id ?? '').trim()) errs.video_id = 'Enter the Task ID.';
        if (duplicateTask) errs.video_id = 'Duplicate Task ID in this project and account.';
        if (taskBasis === 'VIDEO_HOUR') {
            try { parseDuration(String(form.duration ?? '')); }
            catch (err) { errs.duration = err instanceof Error ? err.message : 'Use h:mm:ss format.'; }
        }
        if (taskBasis !== 'TASK') {
            const mins = Number(form.minutes ?? 0);
            if (!Number.isInteger(mins) || mins < 0 || mins > 1440) {
                errs.minutes = 'Enter whole minutes between 0 and 1440.';
            } else if (!form.id && taskBasis === 'WORKING_HOUR' && (form.minutes === '' || form.minutes == null || mins <= 0)) {
                errs.minutes = 'Enter working minutes (1–1440) for this project.';
            }
        }
        if (Object.keys(errs).length > 0) {
            setTaskFieldErrors(errs);
            setError('Please fix the highlighted task fields before saving.');
            return null;
        }
        setTaskFieldErrors({});
        const customMap = (form.customFields && typeof form.customFields === 'object' ? form.customFields : {}) as Record<string, string>;
        const detailsPayload = form.id
            ? undefined
            : fieldNames(projects.find((x: Row) => x.id === form.project_id)?.task_fields)
                  .map((name) => ({ name, value: String(customMap[name] ?? '').trim() }))
                  .filter(d => d.value);
        const submittedVideoId = String(form.video_id ?? '').trim();
        const submittedProjectId = String(form.project_id ?? '');
        const res = await act('tasks', { ...form, video_id: submittedVideoId, details: detailsPayload, duration: taskBasis === 'VIDEO_HOUR' ? form.duration : '0:00:00', notes: taskBasis === 'WORKING_HOUR' && !form.id ? '' : form.notes, minutes: taskBasis === 'TASK' ? 0 : Number(form.minutes) || 0 }, !shouldContinue);
        if (res) {
            if (!form.id && submittedProjectId) setLastLoggedProject(submittedProjectId);
            if (!form.id && user?.id) {
                clearTaskDraft(String(user.id));
                setTaskDraftBanner(null);
            }
            if (shouldContinue) {
                setForm(prev => ({
                    ...prev,
                    video_id: '',
                    duration: '0:00:00',
                    minutes: 0,
                    notes: '',
                    status: 'PENDING',
                    customFields: {},
                }));
                setQuickLogSavedMsg(`Saved "${submittedVideoId}" — ready for the next task.`);
                setFocusVideoIdTick(n => n + 1);
            }
        }
        return res;
    } if (t === 'time')
        return act('time', { ...form, start_ms: fromInput(form.start), end_ms: fromInput(form.end), task_id: form.task_id || null }); if (t === 'timer')
        return act('timer', { ...form, action: 'start', task_id: form.task_id || null }); if (t === 'project') {
        if (form.id && projectModalTab === 'team') return;
        const shouldAssign = assignAfterSaveRef.current;
        assignAfterSaveRef.current = false;
        const isExisting = Boolean(form.id);
        const keepModalOpenForTeam = shouldAssign && !isExisting && form.status === 'active' && mode === 'live';
        let confirmation;
        if (isExisting && needsPreview(pricing)) {
            const preview = validPreview(form, pricing);
            if (!preview) { setError('Preview the rate changes before saving.'); return null; }
            const request = pricingRequest(form, pricing);
            confirmation = {scope:request.scope,employeeScope:request.employeeScope,revision:preview.revision};
            if (form === originalProject.current)
                return act('projects/pricing', {action:'apply',...request,revision:preview.revision});
        }
        const saved = await act('projects', { ...form, pricing:confirmation, employee_ids: (isExisting && mode === 'live') || data?.capabilities?.workforceManagedProjects ? undefined : form.employee_ids, claim_deadline_hours:Number(form.claim_deadline_hours??24),claim_max_active:Number(form.claim_max_active??1), rate_cents: Math.round(Number(form.rate) * 100), client_rate_cents: form.client_rate === '' ? null : Math.round(Number(form.client_rate) * 100), hourly_target: form.hourly_target == null || form.hourly_target === '' ? null : Number(form.hourly_target), task_target: form.pay_basis === 'TASK' ? (form.task_target ? Number(form.task_target) : null) : undefined }, !keepModalOpenForTeam);
        if (keepModalOpenForTeam && saved?.id) {
            setForm(f => ({ ...f, id: String(saved.id) }));
            setProjectTeamCount(0);
            setProjectModalTab('team');
        }
        return saved;
    } if (t === 'account') {
        // Read optional credentials from the create form only, never workspace state.
        const fd=new FormData(e.currentTarget as HTMLFormElement);
        const username=String(fd.get('external_work_username')??''),password=String(fd.get('external_work_password')??'');
        if (!form.id && (username || password)) {
            if (!username || !password) {setError('Provide both external website credentials or leave both empty.');return null;}
            if (mode!=='live'||auth.preview) {setError('External credentials can only be stored in production.');return null;}
            return act('accounts',{...form,external_credentials:{username,password}});
        }
        return act('accounts',form);
    } if (t === 'user')
        return act('users', { ...form, password: form.password || undefined }); if (t === 'review')
        return act('timesheets', { ...modal.row, action: form.action ?? 'return', comment: form.comment ?? '' }); if (t === 'fail-task')
        return act('tasks/fail', {id:modal.row.id,version:modal.row.version,reason:form.reason ?? ''}); if (t === 'password')
        return act('auth/password', form); if (t === 'login' || t === 'setup') {
        setBusy(true);
        try {
            const r = await fetch('/api/auth/' + t, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) }), j = await r.json();
            if (!r.ok)
                throw new Error(j.error);
            await reload();
            setMode('live');
            setAuth({ ...auth, user: j.user, setup: false });
            setModal(null);
            setToast('Welcome to your workspace');
        }
        catch (cause) { const e=cause as Error & {duplicate?:boolean;existing_id?:string;existing?:Row};
            setError(e.message);
        }
        finally {
            setBusy(false);
        }
    } }
    function update(k: string, v: unknown) {
        if (modal?.type === 'task' && taskFieldErrors[k]) {
            setTaskFieldErrors(prev => ({ ...prev, [k]: '' }));
        }
        if (k === 'account_id' && modal?.type === 'task' && !modal.row && form.project_id) {
            setSelectedAccount(String(form.project_id), String(v || ''));
        }
        setForm(f => ({
            ...f,
            [k]: v,
            ...(k === 'project_id' && ['timer', 'time'].includes(modal?.type ?? '') ? { task_id: '' } : {}),
            ...(k === 'project_id' && modal?.type === 'task'
                ? { account_id: preferredAccountId(String(v || '')), duration: '0:00:00', minutes: 0, customFields: {} }
                : {}),
        }));
    }
    async function deleteLog(kind: 'tasks' | 'time', row: Row) {
        if (kind === 'tasks') { confirmTaskDeletion([row]); return; }
        setTimeDeleteTarget(row);
    }
    async function exportFile(kind = 'tasks', format = 'xlsx', allTime = false) { const q = new URLSearchParams({ ...(allTime ? { all_time: '1' } : { ...filters, search }), kind, format }); if (mode === 'live') {
        if (downloading) return; setDownloading(true); setError('');
        try { await downloadFile('/api/export?' + q, `aces-${kind}.${format}`); setToast('Download ready.'); } catch (failure) { setError((failure as Error).message); } finally { setDownloading(false); }
        return;
    } if (format === 'pdf' || ['profit', 'roster', 'workzone', 'all'].includes(kind)) { setError('Templated PDF and full workspace exports are available in the live workspace.'); return; } let rows: unknown[][]; if (kind === 'tasks')
        rows = [['DATE', 'VIDEO ID', 'DURATION (h:mm:ss)', 'STATUS', 'ANNOTATOR', 'PROJECT', 'ACCOUNT', 'TIME SPENT (h:mm:ss)', 'NOTES'], ...tasks.map((t: Row) => [t.date, t.video_id, duration(t.duration_seconds), t.status, person(t.user_id), project(t.project_id)?.name, account(t.account_id)?.name, duration(t.spent_seconds), t.notes])];
    else if(kind === 'payroll')
        rows = [['DATE','EMPLOYEE','PROJECT','PAY BASIS','UNITS','RATE (PHP)','ESTIMATED PAY (PHP)','APPROVED PAY (PHP)'], ...payRows.map((r:Row)=>[r.date,person(r.user_id),project(r.project_id)?.name,r.pay_basis,r.units,r.rate_cents/100,r.cents/100,r.approved_cents/100])];
    else
        rows = [['DATE', 'ANNOTATOR', 'PROJECT', 'HOURS', 'HOURLY RATE (PHP)', 'GROSS PAY (PHP)', 'TIMESHEET STATUS'], ...filteredTime.filter((t: Row) => t.end_ms).map((t: Row) => [t.date, person(t.user_id), project(t.project_id)?.name, Number(hours(t.seconds)), t.rate_cents / 100, Number((t.seconds / 3600 * t.rate_cents / 100).toFixed(2)), data?.sheets.find((s: Row) => s.user_id === t.user_id && s.week_start === weekStart(t.date))?.status ?? 'DRAFT'])]; const summary = [['STATUS', 'TASK COUNT'], ...STATUSES.map(s => [s, tasks.filter((t: Row) => t.status === s).length])]; const { csv, xlsx } = await import('@/lib/core.mjs'); const blob = new Blob([format === 'csv' ? csv(rows) : xlsx([{ name: 'Entries', rows }, ...(kind === 'tasks' ? [{ name: 'Summary', rows: summary }] : [])])], { type: format === 'csv' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = `aces-${kind}-demo.${format}`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); setToast('Exported'); }
    async function showAudit(task?: Row) { setError(''); setModal({ type: 'audit' }); if (String(mode) === 'demo') {
        setAuditRows((data?.audit ?? []).filter((a: Row) => !task || a.entity_id === task.id));
        return;
    } try {
        setAuditLoading(true); const r = await fetch('/api/audit' + (task ? '?task=' + task.id : ''));
        const j = await r.json();
        if (!r.ok)
            throw new Error(j.error);
        setAuditRows(j);
    }
    catch (cause) { const e=cause as Error & {duplicate?:boolean;existing_id?:string;existing?:Row};
        setError(e.message);
    } finally { setAuditLoading(false); } }
    const field = (label: string, key: string, type = 'text', props: Row = {}) => {
        const errText = modal?.type === 'task' ? taskFieldErrors[key] : '';
        const errId = errText ? `task-err-${key}` : undefined;
        return <div className={'field-slot' + (errText ? ' has-error' : '')}><label className={'field' + (errText ? ' has-error' : '')}>{label}<input type={type} value={form[key] ?? ''} aria-invalid={errText ? true : undefined} aria-describedby={errId} onChange={e => update(key, e.target.value)} {...props}/></label>{errText && <span id={errId} className="field-error" role="alert">{errText}</span>}</div>;
    };
    const select = (label: string, key: string, options: Row[], props: Row = {}) => {
        const errText = modal?.type === 'task' ? taskFieldErrors[key] : '';
        const errId = errText ? `task-err-${key}` : undefined;
        return <div className={'field-slot' + (errText ? ' has-error' : '')}><label className={'field' + (errText ? ' has-error' : '')}>{label}<select value={form[key] ?? ''} aria-invalid={errText ? true : undefined} aria-describedby={errId} onChange={e => { update(key, key === 'active' ? Number(e.target.value) : e.target.value); }} {...props}>{options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>{errText && <span id={errId} className="field-error" role="alert">{errText}</span>}</div>;
    };
    const employeeChecks = (list = users.filter((u: Row) => u.active)) => <fieldset className="assignment"><legend>Assigned employees</legend>{list.map((u: Row) => <label key={u.id}><input type="checkbox" checked={form.employee_ids?.includes(u.id) ?? false} onChange={e => update('employee_ids', e.target.checked ? [...(form.employee_ids ?? []), u.id] : (form.employee_ids ?? []).filter((id: string) => id !== u.id))}/><Avatar name={u.name} photo={u.photo} small/>{u.name}</label>)}</fieldset>;
    async function signOut() { setBusy(true); try { const r = await fetch('/api/auth/logout', {method:'POST'}); if (!r.ok) throw new Error('Sign out failed. Please try again.'); clearZoneCache(); setMode('demo'); setData(null);go('Overview'); setAuth({...auth,user:null}); setModal(null); setForm({}); setError(''); } catch (cause) { const e=cause as Error & {duplicate?:boolean;existing_id?:string;existing?:Row};setError(e.message);} finally {setBusy(false);} }
    if (mode === 'loading') return <main className="loading auth-loading" role="status"><aces-logo className="aces-logo" size="128" theme={dark ? 'dark' : 'light'} loading="" data-animate="none"/><LoadingStatus>Opening Workzone…</LoadingStatus></main>;
    if (mode === 'unavailable') return <AuthShell dark={dark} onToggleTheme={toggleTheme} brandTitle="Work thoughtfully. Build intelligently." brandSubtitle="One unified workspace for tasks, projects, and Asia/Manila working time." brandBody={<AuthSignInFeatures />} eyebrow="ACES INTELLIGENCE" title="Unable to open Workzone"><div className="auth-alert is-error" role="alert"><AlertCircle size={16} aria-hidden="true"/><span>{sessionError}</span></div><button className="button primary auth-submit" onClick={() => setRestoreAttempt(attempt => attempt + 1)}>Try again<RefreshCw size={16}/></button></AuthShell>;
    if (mode !== 'live') return <AuthShell dark={dark} onToggleTheme={toggleTheme} brandTitle="Work thoughtfully. Build intelligently." brandSubtitle="One unified workspace for tasks, projects, and Asia/Manila working time." brandBody={<AuthSignInFeatures />} eyebrow="ACES INTELLIGENCE" title="Welcome to Workzone" subtitle="Sign in to manage your tasks, projects, and working hours." notice={auth.preview ? 'Isolated review · Use test data only. Changes reset when the server restarts.' : undefined} footer={<p className="auth-footer-note">Access is managed by your administrator.<br/>All working time uses Asia/Manila (UTC+08).</p>}><form className="auth-form" onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(form)});const j =await r.json();if(!r.ok)throw new Error(j.error);await reload();lastRestoredUrlRef.current=workspaceUrlRef.current;setAuth({...auth,user:j.user});setMode('live');setForm({});}catch (cause) { const e=cause as Error & {duplicate?:boolean;existing_id?:string;existing?:Row};setError(e.message);}finally{setBusy(false);}}}><InviteSignInNotice/><label className="field auth-field">Email address<input type="email" required autoComplete="username" placeholder="name@company.com" value={form.email ?? ''} onChange={e => update('email', e.target.value)}/></label><PasswordInput label="Password" required autoComplete="current-password" placeholder="Enter your password" value={form.password ?? ''} onChange={v => update('password', v)} disabled={busy}/><a href="/reset-password" className="auth-forgot-link">Forgot password?</a><button className="button primary auth-submit" disabled={busy} type="submit">{busy?<LoadingStatus>Signing in…</LoadingStatus>:<>Sign in<ArrowRight size={16}/></>}</button>{error&&<div role="alert" className="auth-alert is-error"><AlertCircle size={16} aria-hidden="true"/><span>{error}</span></div>}</form></AuthShell>;
    if (!data)
        return <div className="loading" style={{ maxWidth: 1120, margin: '0 auto', padding: '32px 20px' }}><WorkspaceSkeleton variant="page" label="Loading Workzone…" rows={4}/></div>;
    if (onboarding) return <EmployeeOnboarding key={user.id} user={data.user} requirements={onboarding} onReload={reload} onSignOut={signOut} signOutError={error}/>;
    const weekEnd = addDays(week, 6), selectedUser = timeUser || user.id, weekTimes = mineTimes.filter((t: Row) => t.user_id === selectedUser).flatMap((t: Row) => splitDays(t.start_ms, t.end_ms ?? now).filter((d: Row) => d.date >= week && d.date <= weekEnd).map((d: Row) => ({ ...t, ...d }))), weekSheet = data.sheets.find((s: Row) => s.user_id === selectedUser && s.week_start === week), locked = weekSheet && ['SUBMITTED', 'APPROVED'].includes(weekSheet.status);
    const title: Row = { Overview: isAdmin ? 'A clear view of your team.' : 'Make every hour count.', 'Task log': 'Good work, all in one place.', 'Task archive': 'Review your failed task submissions.', 'Available projects': 'Browse open internal projects and track your applications.', 'Database health': 'Monitor database capacity and hosted function usage.', Timesheets: 'Your time, accounted for.', Projects: 'Keep every project moving.', 'Project management': isAdmin ? 'Configure projects, direct employee assignments, and work accounts.' : 'Review your assigned projects and work accounts.', Team: 'The people behind the work.', Payroll: 'Your earnings, payments, and invoices.', 'Company profit': 'Client revenue, employee pay, and gross profit by project.', Profile: 'Your account and agreements.', Settings: 'Manage your Workzone preferences.' };
    const canManageWorkspace = isAdmin && !!data.super_admin && !inPreview;
    const roleNav = nav.filter(([n]) => (n !== 'Super Admin' || canManageWorkspace) && (isAdmin || !['Team','Company profit','Database health','Executive','Bulk'].includes(n)) && (n !== 'Available projects' || Boolean(data.capabilities?.projectMarketplace)));
    const label = (n:string) => ({
        Home: 'Company',
        Projects: 'My Projects',
        'Available projects': 'Available Projects',
        'Task log': 'Task Log',
        Bulk: 'Bulk Accounts',
        Executive: 'Executive Dashboard',
        'Company profit': 'Company Profit',
        'Database health': 'System Health',
        'Project management': isAdmin ? 'Project Management' : 'Work Accounts',
    }[n] ?? n);
    const adminOnlyRoutes = new Set(['Team', 'Company profit', 'Database health', 'Executive', 'Bulk']);
    const accessDenied = (adminOnlyRoutes.has(page) && !isAdmin) || (page === 'Available projects' && !data.capabilities?.projectMarketplace);
    const accessibleProjects = projects.filter((p: Row) => !p.deleted_at && (isAdmin || data.assignments.some((a: Row) => a.project_id === p.id && a.user_id === user.id)));
    const favoriteProjects = favoriteIds.map(id => accessibleProjects.find((p: Row) => p.id === id)).filter(Boolean) as Row[];
    const recentProjects = recentIds.filter(id => !favoriteIds.includes(id)).map(id => accessibleProjects.find((p: Row) => p.id === id)).filter(Boolean) as Row[];
    function openFinance(section: 'earnings' | 'invoices' | 'history') {
        setFinanceSection(section);
        go('Payroll');
        setTimeout(() => {
            const targetId = section === 'invoices' ? 'payroll-invoices' : section === 'history' ? 'payroll-history' : 'payroll-earnings';
            document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
    }
    function openManagement(section: 'projects' | 'accounts') {
        setManagementSection(section);
        go('Project management');
        if (section === 'accounts') {
            setTimeout(() => {
                document.getElementById('work-accounts-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 80);
        }
    }
    type NavItem = { key: string; label: string; icon: React.ComponentType<{ size?: number }>; active: boolean; badge?: number; onClick: () => void };
    const sidebarGroups: Array<{ id: string; title: string; items: NavItem[] }> = [
        {
            id: 'workspace',
            title: 'Workspace',
            items: [
                { key: 'Overview', label: 'Overview', icon: LayoutDashboard, active: page === 'Overview' || (page === 'Super Admin' && !canManageWorkspace), onClick: () => go('Overview') },
                { key: 'Projects', label: 'My Projects', icon: FolderKanban, active: page === 'Projects', onClick: () => go('Projects') },
                ...(data.capabilities?.projectMarketplace ? [{ key: 'Available projects', label: 'Available Projects', icon: Briefcase, active: page === 'Available projects', onClick: () => go('Available projects') }] : []),
            ],
        },
        {
            id: 'my-work',
            title: 'My Work',
            items: [
                { key: 'Task log', label: 'Task Log', icon: ListChecks, active: page === 'Task log' && !(isAdmin && filters.status === 'PENDING'), badge: pending, onClick: () => { if (isAdmin && filters.status === 'PENDING') setFilters(prev => ({ ...prev, status: '' })); go('Task log'); } },
                { key: 'Timesheets', label: 'Timesheets', icon: Clock3, active: page === 'Timesheets', onClick: () => go('Timesheets') },
                ...(!isAdmin ? [{ key: 'Work accounts', label: 'Work Accounts', icon: KeyRound, active: page === 'Project management', onClick: () => go('Project management') }] : []),
            ],
        },
        {
            id: 'communication',
            title: 'Communication',
            items: [
                { key: 'Home', label: 'Company', icon: Megaphone, active: page === 'Home', onClick: () => go('Home') },
                { key: 'Notifications', label: 'Notifications', icon: Bell, active: page === 'Notifications', badge: unread, onClick: () => go('Notifications') },
                { key: 'Calendar', label: 'Calendar', icon: CalendarDays, active: page === 'Calendar', onClick: () => go('Calendar') },
                { key: 'Resources', label: 'Resources', icon: Library, active: page === 'Resources', onClick: () => go('Resources') },
                { key: 'Directory', label: 'Directory', icon: Contact, active: page === 'Directory', onClick: () => go('Directory') },
            ],
        },
        {
            id: 'finance',
            title: 'Finance',
            items: [
                { key: 'Payroll-earnings', label: 'Earnings', icon: Wallet, active: page === 'Payroll' && financeSection === 'earnings', onClick: () => openFinance('earnings') },
                { key: 'Payroll-invoices', label: 'Invoices', icon: Receipt, active: page === 'Payroll' && financeSection === 'invoices', onClick: () => openFinance('invoices') },
                { key: 'Payroll-history', label: 'Payment History', icon: History, active: page === 'Payroll' && financeSection === 'history', onClick: () => openFinance('history') },
            ],
        },
        ...(isAdmin ? [
            {
                id: 'management',
                title: 'Management',
                items: [
                    { key: 'Project management', label: 'Project Management', icon: Building2, active: page === 'Project management' && managementSection === 'projects', onClick: () => openManagement('projects') },
                    { key: 'Team', label: 'Team', icon: Users, active: page === 'Team', onClick: () => go('Team') },
                    { key: 'Account management', label: 'Account Management', icon: KeyRound, active: page === 'Project management' && managementSection === 'accounts', onClick: () => openManagement('accounts') },
                    { key: 'Bulk', label: 'Bulk Accounts', icon: Upload, active: page === 'Bulk', onClick: () => go('Bulk') },
                    { key: 'QA reviews', label: 'QA Reviews', icon: CheckCheck, active: page === 'Task log' && filters.status === 'PENDING', onClick: () => { setFilters(prev => ({ ...prev, status: 'PENDING' })); go('Task log'); } },
                ],
            },
            {
                id: 'administration',
                title: 'Administration',
                items: [
                    ...(canManageWorkspace ? [{ key: 'Super Admin', label: 'Super Admin', icon: ShieldCheck, active: page === 'Super Admin', onClick: () => go('Super Admin') }] : []),
                    { key: 'Executive', label: 'Executive Dashboard', icon: ChartColumn, active: page === 'Executive', onClick: () => go('Executive') },
                    { key: 'Company profit', label: 'Company Profit', icon: Wallet, active: page === 'Company profit', onClick: () => go('Company profit') },
                    { key: 'Database health', label: 'System Health', icon: Database, active: page === 'Database health', onClick: () => go('Database health') },
                ],
            },
        ] : []),
        {
            id: 'personal',
            title: 'Personal',
            items: [
                { key: 'Profile', label: 'Profile', icon: FileText, active: page === 'Profile' && profileFocus !== 'contracts', onClick: () => { setProfileFocus(''); go('Profile'); } },
                { key: 'Contracts', label: 'Contracts', icon: ShieldCheck, active: page === 'Profile' && profileFocus === 'contracts', onClick: () => { setProfileFocus('contracts'); go('Profile'); } },
                { key: 'Settings', label: 'Settings', icon: Settings, active: page === 'Settings', onClick: () => go('Settings') },
                { key: 'Help', label: 'Help', icon: HelpCircle, active: false, onClick: () => { setMobile(false); open('help'); } },
            ],
        },
    ];
    const activeProject = route.p ? projects.find((x: Row) => x.id === route.p) : null;
    const breadcrumbLabel = page === 'Super Admin' && !canManageWorkspace ? 'Overview' : label(page);
    const floatingTimerVisible = !inPreview && (Boolean(active) || (!hideTimer && timerProjects.length > 0));
    const currentWeekSheet = data.sheets.find((s: Row) => s.user_id === user.id && s.week_start === weekStart());
    const currentWeekStatusInfo = formatTimesheetStatus(currentWeekSheet?.status ?? 'DRAFT');
    return <div className={'app-shell topnav-shell ' + (sidebarHidden?'z-closed ':'z-open ') + (isAdmin ? 'is-admin-shell' : 'is-employee-shell') + (inPreview ? ' is-preview-mode' : '') + (floatingTimerVisible ? ' has-floating-timer' : '')}><a href="#main-content" className="skip-link">Skip to main content</a>{!inPreview && <PresenceHeartbeat userId={mode==='live'?user.id:undefined}/>}{compactNavigation && mobile && <button type="button" className="sidebar-backdrop" aria-label="Close navigation" tabIndex={-1} onClick={() => setMobile(false)}/>}<aside id="workspace-navigation" ref={navigationRef} className={'sidebar mobile-drawer ' + (mobile ? 'mobile-open' : '')} inert={!navigationOpen} role={compactNavigation ? 'dialog' : undefined} aria-modal={compactNavigation && mobile ? true : undefined} aria-label={compactNavigation ? 'Navigation drawer' : undefined}><button type="button" className="sidebar-close" onClick={closeNavigation}><PanelLeftClose size={18} aria-hidden="true"/><span>Close menu</span><X size={16} aria-hidden="true"/></button><Link className="brand" href="/" aria-label="ACES Workzone overview" onClick={e => { e.preventDefault(); go('Overview'); }}><aces-logo className="aces-logo" size="84" theme={dark ? 'dark' : 'light'} wordmark="show" track="off" data-animate="none"/></Link><nav aria-label="Workspace navigation">{sidebarGroups.map((group, idx) => {
        const isCollapsed = Boolean(collapsedGroups[group.id]);
        return <Fragment key={group.id}>
            <div className="sidebar-nav-group">
                <button type="button" className="sidebar-nav-group__toggle" aria-expanded={!isCollapsed} onClick={() => toggleNavGroup(group.id)}>
                    <span>{group.title}</span>
                    <ChevronDown size={14} aria-hidden="true"/>
                </button>
                {!isCollapsed && <div className="sidebar-nav-group__items">{group.items.map(item => {
                    const Icon = item.icon;
                    return <button key={item.key} type="button" aria-current={item.active ? 'page' : undefined} className={'sidebar-nav-item' + (item.active ? ' active' : '')} onClick={item.onClick}><Icon size={18}/><span>{item.label}</span>{!!item.badge && item.badge > 0 && <small className="tabular">{item.badge > 99 ? '99+' : item.badge}</small>}</button>;
                })}</div>}
            </div>
            {idx === 0 && (favoriteProjects.length > 0 || recentProjects.length > 0) && <div className="sidebar-shortcuts">
                {favoriteProjects.length > 0 && <>
                    <div className="sidebar-shortcuts__label"><Star size={11} aria-hidden="true"/>Favorites</div>
                    {favoriteProjects.map((fp: Row) => <div key={'fav-' + fp.id} className="sidebar-shortcut-row">
                        <button type="button" className={'sidebar-nav-item' + (route.p === fp.id ? ' active' : '')} onClick={() => go('Projects', fp.id)}><FolderKanban size={15}/><span>{fp.name}</span></button>
                        <button type="button" className="sidebar-shortcut-star is-active" aria-label={`Remove ${fp.name} from favorites`} onClick={() => setFavoriteIds(toggleFavoriteProject(fp.id))}><Star size={13} fill="currentColor"/></button>
                    </div>)}
                </>}
                {recentProjects.length > 0 && <>
                    <div className="sidebar-shortcuts__label"><Clock3 size={11} aria-hidden="true"/>Recent</div>
                    {recentProjects.map((rp: Row) => <div key={'rec-' + rp.id} className="sidebar-shortcut-row">
                        <button type="button" className={'sidebar-nav-item' + (route.p === rp.id ? ' active' : '')} onClick={() => go('Projects', rp.id)}><FolderKanban size={15}/><span>{rp.name}</span></button>
                        <button type="button" className="sidebar-shortcut-star" aria-label={`Add ${rp.name} to favorites`} onClick={() => setFavoriteIds(toggleFavoriteProject(rp.id))}><Star size={13}/></button>
                    </div>)}
                </>}
            </div>}
        </Fragment>;
    })}</nav><div className="sidebar-bottom">{inPreview && <button type="button" className="button primary sidebar-preview-exit" disabled={previewBusy} onClick={() => void exitEmployeePreview()}><Eye size={15}/>{previewBusy ? 'Returning…' : 'Return to Admin'}</button>}<label className="timer-preference"><input type="checkbox" checked={hideTimer} onChange={e => toggleTimer(e.target.checked)}/>Hide floating timer</label>{hideTimer && <div className="sidebar-timer"><small className="sidebar-timer-status">{active ? `Running · ${duration((now - active.start_ms) / 1000)}` : "Timer controls"}</small><button className="button primary sidebar-timer-button" disabled={inPreview || busy || (!active && !timerProjects.length)} title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined} onClick={() => { setMobile(false); if (active) { void act("timer", {action:"stop"}, false); } else { open("timer"); } }}>{active ? <Square size={15}/> : <Play size={15}/>} {active ? "Stop timer" : "Start timer"}</button><small className="sidebar-timer-hint">{active ? "Keeps running while hidden." : "Choose a project to track time."}</small></div>}<div className="user-footer"><Avatar name={user.name} photo={user.photo}/><div><b>{user.name}</b><small>{data.super_admin?'Super administrator':isAdmin ? 'Workspace admin' : 'Employee'}</small></div><button className="icon-button" title="Sign out" aria-label="Sign out" onClick={signOut}><LogOut size={16}/></button></div></div></aside>
 <div className="main-shell" inert={compactNavigation && mobile}><header className="topbar app-header" ref={headerRef}><div className="app-header__inner"><div className="app-header__left"><button id="navigation-toggle" type="button" className="icon-button navigation-toggle" onClick={toggleSidebar} title={navigationOpen?'Hide navigation':'Show navigation'} aria-label={navigationOpen?'Hide navigation':'Open navigation'} aria-controls="workspace-navigation" aria-expanded={navigationOpen}><Menu size={20}/><span className="menu-label">Menu</span></button><Link className="brand-header" href="/" aria-label="ACES Workzone overview" onClick={e => { e.preventDefault(); go('Overview'); }}><aces-logo className="aces-logo" size="64" theme={dark ? 'dark' : 'light'} wordmark="show" track="off" data-animate="none"/></Link><nav className="header-breadcrumb" aria-label="Breadcrumb"><Link href="/" className="header-breadcrumb__root" onClick={e => { e.preventDefault(); go('Overview'); }}>Workzone</Link><ChevronRight size={14} aria-hidden="true"/>{activeProject ? <><Link href="/projects" className="header-breadcrumb__link" onClick={e => { e.preventDefault(); go('Projects'); }}>My Projects</Link><ChevronRight size={14} aria-hidden="true"/><b>{activeProject.name}</b></> : <b>{breadcrumbLabel}</b>}</nav></div><div className="app-header__right"><Finder data={data} go={go} pages={[...roleNav.map(([n])=>n),"Settings"]} unread={unread} onUnread={setUnread} labelMap={label}/><div className="header-utilities"><span className={'header-role-chip ' + (isAdmin ? 'is-admin' : 'is-employee')}>{isAdmin ? <ShieldCheck size={13}/> : <Users size={13}/>}<span>{data.super_admin?'Super admin':isAdmin ? 'Admin' : 'Employee'}</span></span><button type="button" className="icon-button header-icon-btn" title={dark ? 'Light mode' : 'Dark mode'} aria-label="Toggle color theme" onClick={toggleTheme}>{dark ? <Sun size={18}/> : <Moon size={18}/>}</button><div className="header-menu-wrap"><button type="button" className="account-trigger" aria-haspopup="menu" aria-expanded={headerMenu === 'account'} aria-label="Account menu" onClick={() => setHeaderMenu(m => m === 'account' ? null : 'account')}><Avatar name={user.name} photo={user.photo} small/><ChevronDown size={14}/></button>{headerMenu === 'account' && <div className="header-popover account-popover" role="menu"><div className="account-popover__head"><Avatar name={user.name} photo={user.photo}/><div><b>{user.name}</b><small>{user.email}</small></div></div><div className="account-popover__status"><span className="online-dot"/><span>{updating ? 'Updating…' : updateMessage ? 'Reconnecting…' : 'Live'} · Manila (UTC+08)</span></div><div className="popover-divider"/><button type="button" role="menuitem" className={page === 'Profile' ? 'active' : ''} onClick={() => { setProfileFocus(''); go('Profile'); }}><FileText size={15}/><span>Profile &amp; contracts</span></button><button type="button" role="menuitem" className={page === 'Settings' ? 'active' : ''} onClick={() => go('Settings')}><Settings size={15}/><span>Settings</span></button>{data.super_admin && data.capabilities?.employeePreview && !inPreview && <button type="button" role="menuitem" onClick={() => void openEmployeePreviewModal()}><Eye size={15}/><span>View as Employee</span></button>}{inPreview && <button type="button" role="menuitem" disabled={previewBusy} onClick={() => { setHeaderMenu(null); void exitEmployeePreview(); }}><Eye size={15}/><span>Return to Admin</span></button>}<button type="button" role="menuitem" onClick={() => { setHeaderMenu(null); open('help'); }}><HelpCircle size={15}/><span>Help &amp; quick guide</span></button><button type="button" role="menuitemcheckbox" aria-checked={hideTimer} className="popover-check" onClick={() => toggleTimer(!hideTimer)}><span aria-hidden="true" style={{ width: 16, height: 16, display: 'inline-grid', placeItems: 'center', borderRadius: 4, border: hideTimer ? '1px solid var(--primary-bg, #2563eb)' : '1px solid var(--line-strong, #94a3b8)', background: hideTimer ? 'var(--primary-bg, #2563eb)' : 'transparent', color: '#fff', flexShrink: 0 }}>{hideTimer && <Check size={12} />}</span><span>Hide floating timer</span></button>{hideTimer && <button type="button" role="menuitem" disabled={inPreview || busy || (!active && !timerProjects.length)} title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined} onClick={() => { setHeaderMenu(null); if (active) { void act('timer', { action: 'stop' }, false); } else { open('timer'); } }}>{active ? <Square size={14}/> : <Play size={14}/>}<span>{active ? `Stop timer (${duration((now - active.start_ms) / 1000)})` : 'Start timer'}</span></button>}<div className="popover-divider"/><button type="button" role="menuitem" className="danger-item" disabled={busy} onClick={() => { setHeaderMenu(null); void signOut(); }}><LogOut size={15}/><span>Sign out</span></button></div>}</div></div></div></div></header>
 {inPreview && <div role="region" aria-label="Employee preview banner" className="employee-preview-banner"><div className="employee-preview-banner__info"><span className="employee-preview-banner__badge">READ-ONLY</span><Eye size={16} aria-hidden="true"/><strong>Viewing as {data.employee_preview?.targetUser?.name}</strong><span>({data.employee_preview?.mode === 'generic' ? 'Synthetic generic employee' : data.employee_preview?.targetUser?.email})</span><span className="employee-preview-banner__meta">Admin session: {data.employee_preview?.realAdmin?.email}</span></div><div className="employee-preview-banner__actions"><button type="button" className="button employee-preview-banner__switch" disabled={previewBusy} onClick={() => void openEmployeePreviewModal()}>Switch preview</button><button type="button" className="button employee-preview-banner__btn" aria-label="Exit preview and return to admin" disabled={previewBusy} onClick={() => void exitEmployeePreview()}>{previewBusy ? 'Returning…' : 'Return to Admin'}</button></div></div>}
 {String(mode) === 'demo' && <div className="demo-bar"><span><span className="demo-dot"/>Demo workspace <span className="demo-detail">· Sample data. Changes stay in this browser.</span></span><button onClick={() => open(auth.setup ? 'setup' : 'login')}>Open live workspace<ArrowRight size={14}/></button></div>}
 <main id="main-content" tabIndex={-1}>{!isAdmin && !inPreview && <PendingInvite/>}{inPreview && data.onboarding_preview && <div className="notice" role="status"><AlertCircle size={16}/><span>This employee currently has pending onboarding requirements (password change: {data.onboarding_preview.requires_password_change ? 'Yes' : 'No'}, unsigned contract: {data.onboarding_preview.requires_contract_signature ? 'Yes' : 'No'}).</span></div>}{auth.preview&&<div className="notice">Isolated preview · Use test data only. Records reset on server restart.</div>}{(busy || downloading) && <div className="request-progress"><LoadingStatus>{downloading ? 'Preparing your download…' : hoursApprovalProgress || 'Working on your request…'}</LoadingStatus></div>}{isOffline ? <div className="connection-banner is-offline" role="alert"><span className="connection-banner__copy"><WifiOff size={16} aria-hidden="true"/><span>You’re offline — unsaved drafts stay in this browser. Submissions require a connection.</span></span><button type="button" className="button" onClick={() => { if (typeof navigator !== 'undefined' && navigator.onLine !== false) setIsOffline(false); void workspaceRefresh.refresh(true); }}><RefreshCw size={14} aria-hidden="true"/>Retry connection</button></div> : updateMessage ? <div className="connection-banner" role="status"><span className="connection-banner__copy"><RefreshCw size={15} aria-hidden="true"/><span>{updateMessage}</span></span><button type="button" className="button" onClick={() => void workspaceRefresh.refresh(true)}>Retry</button></div> : null}
 {accessDenied ? (
  <section className="card access-restricted-card" role="alert">
   <ShieldCheck size={28} aria-hidden="true"/>
   <h2>Access restricted</h2>
   <p className="muted">You do not have permission to view this page with your current role.</p>
   <button type="button" className="button primary" onClick={() => go('Overview')}>Back to Overview</button>
  </section>
  ) : zonePages.includes(page)?<Zone renderProjectActions={renderProjectActions} mutate={mutate} onDelegate={delegateTask} key={[user.id,page,route.p,route.tab].join('/')} page={page} data={data} p={route.p} tab={route.tab} go={go} reload={reload} onUnread={setUnread} onFinance={setFinanceRange} finance={financeRange} now={now} onEditTask={(task:Row)=>open('task',task)} onExportProject={(projectId:string)=>{setFilters(f=>({...f,project:projectId}));open('export');}} open={(type,label)=>{
     if (type === 'account' && route.p && isAdmin && !inPreview) {
         const row = label && accounts.find((a: Row) => a.id === label && a.project_id === route.p && !a.deleted_at);
         if (label && !row) { setToast('Account unavailable. Refresh this project.'); return; }
         open('account', row || undefined);
         setForm(v => ({ ...v, project_id: route.p, dedicated: true }));
         return;
     }
     open(type);if((type==='task'||type==='bulk-task')&&route.p)setForm(v=>({...v,project_id:route.p,...(type==='task'?{account_id:preferredAccountId(route.p),video_id:label||''}:{})}))}}/>:(page === 'Overview' || page === 'Super Admin') ? (
  <>
  <CompanyNotice key={user.id} userId={user.id} go={go} onUnread={setUnread} onProjects={setZoneProjects} onPosts={setZonePosts}/>
  <OverviewBento key={user.id} zoneProjects={zoneProjects} zonePosts={zonePosts} canManageWorkspace={canManageWorkspace} management={canManageWorkspace && page === 'Super Admin'}
   renderProjectActions={renderProjectActions}
   data={data} user={user} isAdmin={isAdmin} now={now} busy={busy}
   filters={filters} period={period} applyPeriod={applyPeriod} setFilters={setFilters}
   tasks={tasks} rawTasks={rawTasks} times={times} filteredTime={filteredTime}
   totalSeconds={totalSeconds} payRows={payRows} projects={projects}
   allowedProjects={allowedProjects} timerProjects={timerProjects} accounts={accounts}
   users={users} active={active} selectedTaskIds={selectedTaskIds}
   setSelectedTaskIds={setSelectedTaskIds} hoursApprovalProgress={hoursApprovalProgress}
   search={search} setSearch={setSearch} person={person} project={project} account={account}
   canApproveTask={canApproveTask} canApproveHours={canApproveHours} canFailTask={canFailTask} canReturnTask={canReturnTask} canSelectTask={canSelectTask}
   mutationReason={mutationReason} go={go} open={open} setForm={setForm} act={async (p, b, c) => { await act(p, b, c); }}
   mutate={mutate} reload={reload} approveTasks={approveTasks}
   approveSelectedHours={approveSelectedHours} deleteLog={deleteLog}
   confirmTaskDeletion={confirmTaskDeletion} confirmTaskBulkAction={confirmTaskBulkAction} delegateTask={delegateTask}
   setTimeUser={setTimeUser} setWeek={setWeek} setToast={setToast} setError={setError}
   exportFile={exportFile} downloading={downloading}
   onGoProfilePayment={() => { setProfileFocus('payment'); go('Profile'); }}
   isLive={mode === 'live'}
   inPreview={inPreview}
   onOpenPreviewModal={() => void openEmployeePreviewModal()}
   onPreviewEmployee={(id) => void enterEmployeePreview('employee', id)}
   onBulkAssign={(proj) => setBulkAssignProject(proj)}
   onOpenBulkAssignPicker={openBulkAssignFlow}
   onOpenAvailableAccounts={() => { setAccountInventoryFilter('available'); openManagement('accounts'); }}
   onOpenFullAudit={() => void showAudit()}
  />
  </>
 ) : <>
 <div className="page-heading"><div><div className="eyebrow">{'ACES INTELLIGENCE / ' + label(page).toUpperCase()}</div><h1>{label(page)}</h1><p>{title[page]}</p></div><div className="heading-actions">{page === 'Task archive' && <button className="button" onClick={() => go('Task log')}><ListChecks size={16}/>Task log</button>}{page === 'Task log' && <>{!isAdmin && <button className="button" onClick={() => go('Task archive')}><Archive size={16}/>Task archive</button>}{waitingDraft && !inPreview && <button type="button" className="button draft-resume-btn" onClick={() => open('task')}><Clock3 size={15}/>Resume draft</button>}<button className="button" onClick={() => open('export')}><Download size={16}/>Export</button><button className="button" disabled={inPreview} title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined} onClick={() => open('bulk-task')}><FileSpreadsheet size={16}/>Mass upload</button><button className="button primary" disabled={inPreview} title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined} onClick={() => open('task')}><Plus size={17}/>Log a task</button></>}{page === 'Project management' && isAdmin && <button className="button primary" onClick={() => open('project')}><Plus size={16}/>New project</button>}{page === 'Team' && <>{isAdmin && mode === 'live' && !inPreview && <button type="button" className="button" onClick={openBulkAssignFlow}><UserPlus size={16}/>Bulk assign to project</button>}{isAdmin && <button className="button" onClick={() => open('export')}><Download size={16}/>Export report</button>}<button className="button primary" onClick={() => open('user')}><Plus size={16}/>Add employee</button></>}{page === 'Timesheets' && <button className="button primary" disabled={inPreview || Boolean(locked)} title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : locked ? 'This week is locked.' : undefined} onClick={() => setTsAddTrigger(n => n + 1)}><Plus size={16}/>Add time</button>}{page === 'Payroll' && <button className="button" onClick={() => open('export')}><Download size={16}/>Export payroll</button>}{page === 'Company profit' && isAdmin && <button className="button" onClick={() => open('export')}><Download size={16}/>Export report</button>}</div></div>
 {['Task log', 'Payroll', 'Company profit'].includes(page) && <div className="filter-row"><select aria-label="Date period" value={period} onChange={e=>applyPeriod(e.target.value)}><option value="today">Today</option><option value="week">This week</option><option value="month">This month</option><option value="lifetime">Lifetime</option><option value="custom">Custom dates</option></select><div className="date-range"><CalendarDays size={16}/><input aria-label="From date" type="date" value={filters.from} onChange={e => {setPeriod('custom');setFilters({ ...filters, from: e.target.value });}}/><span>—</span><input aria-label="To date" type="date" value={filters.to} onChange={e => {setPeriod('custom');setFilters({ ...filters, to: e.target.value });}}/></div>{page === 'Payroll' && isAdmin && <select aria-label="Pay by work account" value={filters.account} onChange={e => setFilters({ ...filters, account: e.target.value })}><option value="">All work accounts</option>{accounts.filter((a: Row) => !filters.project || a.project_id === filters.project).map((a: Row) => <option key={a.id} value={a.id}>{a.name} · {project(a.project_id)?.name}</option>)}</select>}<select aria-label="Filter by project" value={filters.project} onChange={e => setFilters({ ...filters, project: e.target.value, account: !e.target.value || account(filters.account)?.project_id === e.target.value ? filters.account : '' })}><option value="">All projects</option>{projects.map((p: Row) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>{isAdmin && <select aria-label="Filter by employee" value={filters.employee} onChange={e => setFilters({ ...filters, employee: e.target.value })}><option value="">All employees</option>{users.map((u: Row) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}<button className="button filter-button" onClick={() => open('filters')}><SlidersHorizontal size={15}/>Filters{(filters.account || filters.status) && <span className="online-dot"/>}</button></div>}
 {((isAdmin && page==='Project management') || (!isAdmin && page==='Task log')) && <TaskClaims pool={data.task_pool??[]} projects={projects} accounts={accounts} users={users} userId={user.id} isAdmin={isAdmin} now={now} mutate={mutate} reload={reload} onDelegate={delegateTask}/>}
 </>}
  {['Task log'].includes(page) && <section className="card task-card"><div className="card-title"><div><h2>{page === 'Overview' ? 'Recent task entries' : 'All task entries'} <span className="count-pill">{taskTotal}</span></h2>{page === 'Overview' && <p>The latest work from your workspace.</p>}</div><div className="table-actions"><label className="search-box"><Search size={15} aria-hidden="true"/><input type="search" aria-label="Search tasks" placeholder="Search task ID, employee…" value={search} onChange={e => setSearch(e.target.value)}/></label>{page === 'Overview' && <button type="button" className="text-button" onClick={() => go('Task log')}>View all<ArrowRight size={15} aria-hidden="true"/></button>}</div></div>{page === 'Task log' && <><div className="status-tabs" role="tablist" aria-label="Filter tasks by status">{['', ...STATUSES].map(s => <button key={s} type="button" role="tab" aria-selected={filters.status === s} className={filters.status === s ? 'selected' : ''} onClick={() => setFilters({ ...filters, status: s })}>{s === '' ? 'All tasks' : formatTaskQaStatus(s).label}</button>)}</div><TaskTableControls savedFilters={savedTaskFilters} onSaveFilter={(name) => setSavedTaskFilters(saveTaskFilter({ name, period, from: String(filters.from ?? ''), to: String(filters.to ?? ''), project: String(filters.project ?? ''), employee: String(filters.employee ?? ''), account: String(filters.account ?? ''), status: String(filters.status ?? ''), search, sort, reverse }))} onApplyFilter={(preset) => { if (preset.period) setPeriod(preset.period); setFilters(prev => ({ ...prev, from: preset.from ?? prev.from, to: preset.to ?? prev.to, project: preset.project ?? '', employee: preset.employee ?? '', account: preset.account ?? '', status: preset.status ?? '' })); if (preset.search !== undefined) setSearch(preset.search); if (preset.sort) setSort(preset.sort); if (typeof preset.reverse === 'boolean') setReverse(preset.reverse); setTablePage(0); }} onDeleteFilter={(id) => setSavedTaskFilters(deleteTaskFilter(id))} tablePrefs={taskTablePrefs} onChangeTablePrefs={(next) => { setTaskTablePrefsState(next); setTaskTablePrefs(next); }}/></>}<div className="bulk-approval task-bulk-actions" role="group" aria-label="Bulk task actions"><span>{selectedTasks.length} selected · Current page</span><div className="task-bulk-buttons">{isAdmin && <><button className="button primary" disabled={busy || !hoursSelected.length} title="Approve eligible working hours in the selection" onClick={approveSelectedHours}><Clock3 size={15}/>{hoursApprovalProgress || `Approve hours (${hoursSelected.length})`}</button></>}{(isAdmin || projects.some((p: Row) => p.pay_basis === 'TASK' && p.employee_approval_enabled === 1)) && <><button className="button primary" disabled={busy || !approvalSelected.length} title="Approve eligible task statuses in the selection" onClick={() => approveTasks(approvalSelected)}><CheckCheck size={15}/>Approve tasks ({approvalSelected.length})</button></>}{isAdmin && <><button className="button" disabled={busy || !returnSelected.length} title="Return eligible selected tasks and their linked hours" onClick={() => confirmTaskBulkAction('return', returnSelected)}><RotateCcw size={15}/>Return tasks ({returnSelected.length})</button><button className="button danger-button" disabled={busy || !failSelected.length} title="Fail eligible selected tasks and move to Task archive" onClick={() => confirmTaskBulkAction('fail', failSelected)}><Ban size={15}/>Fail tasks ({failSelected.length})</button></>}<button className="button danger-button" disabled={busy || !deleteSelected.length} title="Delete eligible tasks in the selection" onClick={() => confirmTaskDeletion(deleteSelected)}><Trash2 size={15}/>Delete tasks ({deleteSelected.length})</button>{selectedTaskIds.length > 0 && <button className="text-button" disabled={busy} onClick={() => setSelectedTaskIds([])}>Clear selection</button>}</div><small>Select rows once, then choose an action. Counts show eligible selected tasks for each action.</small></div>{error && !modal && <div className="notice" role="alert"><AlertCircle size={16}/>{error}<button className="text-button" disabled={busy} onClick={() => {setError('');reload().catch(e => setError(e.message));}}>Refresh tasks</button></div>}{tasksLoading && <LoadingStatus>Loading task page…</LoadingStatus>}<div className="task-list-toolbar">
  <label className="task-select-page"><input type="checkbox" aria-label="Select all eligible tasks on this page" disabled={busy || !selectableTasks.length} checked={selectableTasks.length > 0 && selectedSelectableTasks.length === selectableTasks.length} ref={el=>{if(el)el.indeterminate=selectedSelectableTasks.length>0 && selectedSelectableTasks.length<selectableTasks.length;}} onChange={e=>setSelectedTaskIds(e.target.checked ? selectableTasks.map((t:Row)=>t.id) : [])}/>Select page</label>
  <label>Sort by<select aria-label="Sort task entries" value={sort} onChange={e=>{setSort(e.target.value);setTablePage(0);}}>{[['date','Date'],['video_id','Task ID'],['annotator','Annotator'],['account_id','Account'],['duration_seconds','Video duration'],['spent_seconds','Working time'],['status','Status']].map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
  <button className="button" aria-label={reverse?'Sort ascending':'Sort descending'} onClick={()=>setReverse(!reverse)}><ArrowDownUp size={14}/>{reverse?'Descending':'Ascending'}</button>
 </div>
 <div className="task-entry-list"><table className={'task-entry-table' + (taskTablePrefs.density === 'compact' ? ' is-compact' : '')} role="table" aria-label="Task entries">
  <thead role="rowgroup"><tr role="row"><th className="task-select" scope="col" aria-label="Selection"/><th scope="col">Task / date (PHT)</th>{taskTablePrefs.columns.assignee && <th scope="col">Annotator / account</th>}{taskTablePrefs.columns.time && <th scope="col">Time</th>}{taskTablePrefs.columns.qaStatus && <th scope="col">QA status</th>}{taskTablePrefs.columns.paymentStatus && <th scope="col">Payment status</th>}{taskTablePrefs.columns.hoursApproval && <th scope="col">Hours approval</th>}{taskTablePrefs.columns.actions && <th scope="col">Actions</th>}</tr></thead>
  <tbody role="rowgroup">{visibleTasks.map((t: Row) => { const payInfo = formatTaskPaymentStatus(t); return <tr role="row" key={t.id} className={selectedTaskIds.includes(t.id)?'is-selected':undefined}>
   <td role="cell" className="task-select" title={canSelectTask(t) ? 'Select task for bulk actions' : mutationReason(t)}><input type="checkbox" aria-label={'Select task ' + t.video_id} disabled={busy || (!canSelectTask(t) && !selectedTaskIds.includes(t.id))} checked={selectedTasks.some((selected:Row)=>selected.id===t.id)} onChange={e=>setSelectedTaskIds(ids=>e.target.checked ? [...new Set([...ids,t.id])] : ids.filter(id=>id!==t.id))}/></td>
   <td role="cell" className="task-identity"><div className="task-entry-date"><CalendarDays size={12}/><time dateTime={t.date}>{shortDate(t.date)}, {t.date.slice(0,4)} PHT</time></div>{t.paid_invoice_id ? <span className="id-link">{t.video_id}</span> : <button className="id-link" title={mutationReason(t,false)} disabled={busy || !!mutationReason(t,false)} onClick={() => open('task', t)}>{t.video_id}</button>}<small className="cell-sub">{project(t.project_id)?.name.split(' – ')[0]}</small>{t.claim_id&&<ClaimBadge deadline={t.claim_deadline_at} status={t.claim_status} overdue={t.claim_overdue} now={now}/>}</td>
   {taskTablePrefs.columns.assignee && <td role="cell" className="task-assignee" data-label="Annotator / account"><div className="person-cell"><Avatar name={person(t.user_id)} photo={personPhoto(t.user_id)} small/><span>{person(t.user_id)}</span></div><span className="account-tag">{account(t.account_id)?.name}</span></td>}
   {taskTablePrefs.columns.time && <td role="cell" className="task-time" data-label="Time">{t.pay_basis === 'TASK' ? <span>Per task</span> : <><div><span>Video</span><strong className="tabular">{t.pay_basis === 'VIDEO_HOUR' ? duration(t.duration_seconds) : '—'}</strong></div><div><span>Working</span><strong className="tabular">{duration(t.spent_seconds)}</strong></div></>}</td>}
   {taskTablePrefs.columns.qaStatus && <td role="cell" className="task-review" data-label="QA status"><StatusBadge status={t.status}/>{canApproveTask(t) && <div className="task-status-action"><button className="button" disabled={busy} aria-label={'Approve task ' + t.video_id} onClick={() => approveTasks([t])}><Check size={14}/>Approve task</button></div>}</td>}
   {taskTablePrefs.columns.paymentStatus && <td role="cell" className="task-payment" data-label="Payment status"><StatusBadge label={payInfo.label} tone={payInfo.tone} title={payInfo.detail}/></td>}
   {taskTablePrefs.columns.hoursApproval && <td role="cell" className="task-hours" data-label="Hours approval">{t.paid_invoice_id ? <span className="paid-lock">Locked</span> : <StatusBadge status={t.hours_status ?? 'PENDING'}/>}{isAdmin && !t.paid_invoice_id && t.spent_seconds > 0 && t.hours_status !== 'RUNNING' && <div className="task-review-actions">{t.hours_status !== 'APPROVED' && <button className="button" disabled={busy} onClick={() => act('task-hours', {task_id:t.id,signature:t.hours_signature,action:'approve'},false)}><Check size={14}/>Approve hours</button>}{t.hours_status !== 'RETURNED' && <button className="text-button" disabled={busy} onClick={() => act('task-hours', {task_id:t.id,signature:t.hours_signature,action:'return'},false)}>Return hours</button>}</div>}</td>}
   {taskTablePrefs.columns.actions && <td role="cell" className="task-row-actions" data-label="Actions">{t.paid_invoice_id ? <span className="paid-lock"><ShieldCheck size={14}/>Paid entry · Locked</span> : <div className="task-entry-actions">{isAdmin && <button type="button" className="button task-delete-action" title={mutationReason(t,false)} disabled={busy || !canFailTask(t)} onClick={() => confirmTaskBulkAction('fail', [t])}>Fail</button>}{isAdmin&&<button type="button" className="button" disabled={busy||!canReturnTask(t)} onClick={()=>confirmTaskBulkAction('return',[t])}>Return task &amp; hours</button>}<button className="button" title={mutationReason(t,false)} disabled={busy || !!mutationReason(t,false)} onClick={() => open('task', t)}>Edit task</button><button className="button task-delete-action" title={mutationReason(t)} disabled={busy || !!mutationReason(t)} aria-label={'Delete task ' + t.video_id} onClick={() => deleteLog('tasks', t)}><Trash2 size={14}/>Delete</button></div>}</td>}
  </tr>; })}</tbody>
 </table></div>{!tasksLoading && !taskTotal && <div className="empty"><ListChecks size={26}/><h3>A fresh page for your work.</h3><p>Log your first task or adjust the filters.</p><button className="button" disabled={inPreview} title={inPreview ? 'Employee Preview is read-only. Click Return to Admin to make changes.' : undefined} onClick={() => open('task')}>Log a task</button></div>}<div className="table-footer"><span>Showing {page === 'Overview' ? Math.min(taskTotal, 5) : Math.min(taskTotal, tablePage * 25 + 1) + '–' + Math.min(taskTotal, (tablePage + 1) * 25)} of {taskTotal} entries</span>{page === 'Task log' && <div className="pagination"><button className="icon-button" aria-label="Previous task page" disabled={!tablePage} onClick={() => setTablePage(tablePage - 1)}><ChevronLeft size={16}/></button><span>Page {tablePage + 1} of {Math.max(1, Math.ceil(taskTotal / 25))}</span><button className="icon-button" aria-label="Next task page" disabled={(tablePage + 1) * 25 >= taskTotal} onClick={() => setTablePage(tablePage + 1)}><ChevronRight size={16}/></button></div>}<span><ShieldCheck size={13}/>Every change is recorded</span></div></section>}
 {isAdmin && page === 'Task log' && <section className="card summary-card"><div className="card-title"><div><h2>Work summary</h2><p>Filtered tasks and their linked working time.</p></div><select aria-label="Group summary by" value={groupBy} onChange={e => setGroupBy(e.target.value)}><option value="employee">By employee</option><option value="project">By project</option><option value="account">By account</option></select></div><div className="table-scroll"><table aria-label="Work summary"><thead><tr><th scope="col">{groupBy[0].toUpperCase() + groupBy.slice(1)}</th><th scope="col">Tasks</th><th scope="col">Pending</th><th scope="col">Approved</th><th scope="col">Returned</th><th scope="col">Skipped</th><th scope="col">Video duration</th><th scope="col">Task working time</th></tr></thead><tbody>{mode === 'live' ? (taskResult.summaries?.[groupBy]??[]).map((item:Row)=><tr key={item.id}><td><b>{groupBy==='employee'?person(item.id):groupBy==='project'?project(item.id)?.name:account(item.id)?.name}</b></td><td>{item.tasks}</td><td>{item.pending}</td><td>{item.approved}</td><td>{item.returned}</td><td>{item.skipped}</td><td className="tabular">{duration(item.video_seconds)}</td><td className="tabular">{duration(item.spent_seconds)}</td></tr>) : (groupBy === 'employee' ? users : groupBy === 'project' ? projects : accounts).map((item: Row) => { const rows = tasks.filter((t: Row) => t[groupBy === 'employee' ? 'user_id' : groupBy === 'project' ? 'project_id' : 'account_id'] === item.id); if (!rows.length)
        return null; return <tr key={item.id}><td><b>{item.name}</b></td><td>{rows.length}</td>{STATUSES.map(status => <td key={status}>{rows.filter((t: Row) => t.status === status).length}</td>)}<td className="tabular">{duration(rows.reduce((n: number, t: Row) => n + t.duration_seconds, 0))}</td><td className="tabular">{duration(rows.reduce((n: number, t: Row) => n + t.spent_seconds, 0))}</td></tr>; })}</tbody></table></div></section>}
 {page === 'Timesheets' && <TimesheetsPanel week={week} setWeek={setWeek} timeUser={timeUser} setTimeUser={setTimeUser} daily={daily} setDaily={setDaily} selectedDay={selectedDay} setSelectedDay={setSelectedDay} users={users} projects={projects} allowedProjects={allowedProjects} rawTasks={rawTasks} rawTimes={rawTimes} weekTimes={weekTimes} weekSheet={weekSheet} sheets={data.sheets ?? []} user={user} isAdmin={isAdmin} busy={busy} inPreview={inPreview} active={active} now={now} error={modal ? '' : error} externalAddTrigger={tsAddTrigger} onClearExternalAddTrigger={() => setTsAddTrigger(0)} onSaveTime={(payload) => act('time', payload, false)} onDeleteTime={(row) => void deleteLog('time', row)} onTimesheetAction={(body) => act('timesheets', body, false)} onOpenReview={(row) => open('review', row)} onExport={(ws, we, uid) => { setFilters({ from: ws, to: we, employee: uid, project: '', account: '', status: '' }); setSearch(''); open('export'); }} person={person} personPhoto={personPhoto} renderAvatar={(name, photo, small) => <Avatar name={name} photo={photo} small={small}/>}/>}
 {page === 'Project management' && (() => {
  const pmProjects = projects.filter((p: Row) => (isAdmin ? (archiveView ? p.status === 'archived' : p.status === 'active') : !p.deleted_at) && (isAdmin || data.assignments.some((a: Row) => a.project_id === p.id && a.user_id === user.id)));
    return <>{isAdmin && <div className="archive-toolbar"><div className="segmented"><button className={!archiveView ? 'selected' : ''} onClick={() => setArchiveView(false)}>Active projects</button><button className={archiveView ? 'selected' : ''} onClick={() => setArchiveView(true)}>Project archive ({projects.filter((p:Row) => p.status === 'archived').length})</button></div>{archiveView && <ArchiveAction action="empty" ids={projects.filter((p:Row) => p.status === 'archived').map((p:Row) => p.id)} targetNames={projects.filter((p:Row) => p.status === 'archived').map((p:Row) => String(p.name))} disabled={busy} onReload={reload} onNotice={setToast}/>}</div>}{archiveView && isAdmin && <p className="archive-help">Archived projects are closed to new work. Restore a project to reopen it. Empty archive permanently removes its tasks, time entries, accounts and assignments. A PDF backup is required before deletion. Paid work and locked timesheet entries can be removed; payment invoice snapshots are retained.</p>}{pmProjects.length > 0 ? <div className="project-grid full">{pmProjects.map((p: Row) => <div key={p.id} className="pm-project-shell"><ProjectCard p={p} seconds={mineTimes.filter((t: Row) => t.project_id === p.id && t.end_ms).reduce((a: number, t: Row) => a + (t.end_ms - t.start_ms) / 1000, 0)} count={mineTasks.filter((t: Row) => t.project_id === p.id && (p.pay_basis !== 'TASK' || t.pay_basis === 'TASK')).length} approvedCount={mineTasks.filter((t: Row) => t.project_id === p.id && t.pay_basis === 'TASK' && t.status === 'APPROVED').length} isAdmin={isAdmin} members={users.filter((u: Row) => !u.deleted_at && data.assignments.some((a: Row) => a.project_id === p.id && a.user_id === u.id))} onClick={() => isAdmin && !p.deleted_at ? open('project', p, 'settings') : (setFilters({ ...filters, project: p.id }), go('Task log'))}/><div className="project-detail-foot"><span>{p.pay_basis !== 'TASK' && <>Time tracking: {p.time_tracking_enabled === 1 ? 'Enabled' : 'Disabled'} · </>}{money(p.rate_cents / 100)} · {PAY_BASES[(p.pay_basis ?? 'WORKING_HOUR') as keyof typeof PAY_BASES]} · {p.status}{isAdmin && <> · Client: {p.client_rate_cents == null ? 'Not set' : money(p.client_rate_cents / 100)} · Profit per unit: {p.client_rate_cents == null ? '—' : money((p.client_rate_cents - p.rate_cents) / 100)}</>}</span><div className="project-card-actions">{p.deleted_at && <Badge status="DELETED"/>}{isAdmin && mode === 'live' && !p.deleted_at && <span className={'badge ' + (p.is_leads_linked ? 'pending' : 'active')}><span/>{p.is_leads_linked ? 'Leads-linked' : 'Direct Workzone'}</span>}{isAdmin && mode === 'live' && !p.deleted_at && !p.is_leads_linked && p.has_staffing_requirements && <span className="badge paid"><span/>Qualification checks</span>}{isAdmin && mode === 'live' && !p.deleted_at && p.status === 'active' && (p.is_leads_linked ? <><button type="button" className="button row-action" onClick={() => open('project', p, 'team')}><Users size={14}/>Team</button><a className="button row-action" href={'/projects/' + encodeURIComponent(p.id) + '/team'} target="_blank" rel="noopener noreferrer">Leads-linked assignments ↗</a></> : <><button type="button" className="button row-action" onClick={() => open('project', p, 'team')}><UserPlus size={14}/>Assign Employees</button><button type="button" className="button row-action" onClick={() => setBulkAssignProject(p)}><Users size={14}/>Bulk assign</button><ProjectInvites projectId={p.id} name={p.name}/>{data.capabilities?.workforceManagedProjects && <a className="button row-action" href={'/projects/' + encodeURIComponent(p.id) + '/team'} target="_blank" rel="noopener noreferrer">Staffing &amp; offers ↗</a>}</>)}{isAdmin && !p.deleted_at && <button type="button" className="button row-action" onClick={() => open('project', p, 'settings')}><Settings size={14} aria-hidden="true"/>Manage</button>}{isAdmin && mode === 'live' && <ArchiveAction action={p.status === 'archived' ? 'restore' : 'archive'} ids={[p.id]} targetNames={[String(p.name)]} disabled={busy} onReload={reload} onNotice={setToast}/>}</div></div>{mode==='live'&&!inPreview&&!p.deleted_at&&p.status==='active'&&(
   <>
     {renderProjectActions(p.id)}
     {(isAdmin || !p.work_action) && <ProjectAccounts projectId={p.id} admin={isAdmin} reload={reload}/>}
   </>
 )}</div>)}</div> : <div className="empty"><FolderKanban size={26}/><h3>{archiveView ? 'No archived projects.' : isAdmin ? 'No active projects yet.' : 'No assigned projects yet.'}</h3><p>{archiveView ? 'Archived projects will appear here and can be restored anytime.' : isAdmin ? 'Create your first project to assign active employees and track work.' : 'Ask an administrator to assign you to an active project.'}</p>{isAdmin && !archiveView && <button type="button" className="button primary" onClick={() => open('project')}><Plus size={16}/>New project</button>}</div>}{isAdmin ? <AdminAccountInventory accounts={accounts} projects={projects} users={users} accountAssignments={data.account_assignments ?? []} showDeleted={showDeletedAccounts} onToggleShowDeleted={setShowDeletedAccounts} initialAvailability={accountInventoryFilter} onClearInitialAvailability={() => setAccountInventoryFilter('')} onAddAccount={() => open('account')} onEditAccount={(a) => open('account', a)} onReload={reload} onNotice={setToast}/> : <MyWorkAccounts projects={pmProjects} accounts={accounts.filter((a: Row) => !a.deleted_at && data.account_assignments.some((x: Row) => x.account_id === a.id && x.user_id === user.id))} reload={reload} preview={inPreview} onOpenProject={(pid) => go('Projects', pid)} onLogTask={(pid, aid) => { open('task'); setForm(previous => ({ ...previous, project_id: pid, account_id: preferredAccountId(pid, aid) })); }}/>}</>;
 })()}
 {page === 'Team' && isAdmin && <>{mode==='live'&&<UserPresence/>}<div className="team-summary"><Users size={22}/><b>{users.filter((u: Row) => u.active).length} active members</b><span>Great work starts with a great team.</span></div><AdminDirectoryPanel users={users} projects={projects} assignments={data.assignments ?? []} accounts={accounts} accountAssignments={data.account_assignments ?? []} rawTasks={rawTasks} rawTimes={rawTimes} payRows={payRows} presenceMap={teamPresenceMap} pendingOnboardingIds={new Set((data.pending_onboarding_user_ids ?? []).map(String))} payoutStatusByUser={data.payout_status_by_user} superAdminUserId={data.super_admin ? String(user.id) : undefined} canPreviewEmployee={Boolean(data.super_admin && data.capabilities?.employeePreview && !inPreview)} isLive={mode === 'live'} showDeleted={showDeleted} onToggleShowDeleted={setShowDeleted} onViewTasks={(uid) => { go('Task log'); setFilters({ from: '', to: '', project: '', account: '', status: '', employee: uid }); setTablePage(0); }} onOpenTimesheet={(uid) => { setTimeUser(uid); setWeek(weekStart()); go('Timesheets'); }} onEditUser={(u) => open('user', u)} onManageProjectTeam={(proj) => open('project', proj, 'team')} onPreviewEmployee={(uid) => void enterEmployeePreview('employee', uid)} onOpenBulkAssignPicker={mode === 'live' && !inPreview ? openBulkAssignFlow : undefined} onReload={reload} onNotice={setToast}/><div className="notice quiet"><ShieldCheck size={19}/><span>Employees see only their own entries. Coordinators can review all entries and manage assignments.</span></div></>}
 {page === 'Available projects' && Boolean(data.capabilities?.projectMarketplace) && <AvailableProjectsView readOnlyPreview={inPreview} onGoProjects={() => go('Projects')} onNotice={setToast}/>}
 {page === 'Team' && isAdmin && data.capabilities?.unifiedRecruitment && !inPreview && <RecruitmentPanel onReload={reload} onNotice={setToast}/>}
 {page === 'Project management' && isAdmin && data.capabilities?.projectMarketplace && !inPreview && <ProjectMarketplaceAdmin onReload={reload} onNotice={setToast}/>}
 {page === 'Company profit' && isAdmin && <CompanyProfit data={data} filters={filters}/>}
 {previewModal && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !previewBusy) setPreviewModal(false); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="preview-modal-title"><div className="modal-heading"><div><span className="eyebrow">SUPER ADMIN</span><h2 id="preview-modal-title">View as Employee (Read Only)</h2></div><button type="button" className="icon-button" aria-label="Close" disabled={previewBusy} onClick={() => setPreviewModal(false)}><X size={20}/></button></div><div className="modal-body"><p className="field-hint">Inspect the real employee-side interface in strict read-only preview mode. Your Super Admin session and identity are preserved, and all mutations are rejected server-side.</p><div className="card" style={{padding:14,marginBottom:14}}><h3>Generic Employee Preview</h3><p className="field-hint">Uses synthetic sample projects, tasks, and marketplace listings without exposing real employee data.</p><button type="button" className="button primary" disabled={previewBusy} onClick={() => void enterEmployeePreview('generic')}><Eye size={15}/>Open generic preview</button></div><div className="card" style={{padding:14}}><h3>Preview Specific Employee</h3><label className="field">Select employee<select value={previewTargetId} onChange={e => setPreviewTargetId(e.target.value)}><option value="">Choose an employee…</option>{previewEmployees.map((emp: Row) => <option key={emp.id} value={emp.id}>{emp.name} · {emp.email}{emp.department ? ` (${emp.department})` : ''}</option>)}</select></label><button type="button" className="button" disabled={previewBusy || !previewTargetId} onClick={() => void enterEmployeePreview('employee', previewTargetId)}><Eye size={15}/>Preview selected employee</button></div>{error && <div role="alert" className="error-inline"><AlertCircle size={15}/>{error}</div>}</div><div className="modal-footer"><button type="button" className="button" disabled={previewBusy} onClick={() => setPreviewModal(false)}>Cancel</button></div></section></div>}
 {bulkAssignPickerOpen && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setBulkAssignPickerOpen(false); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="bulk-picker-title"><div className="modal-heading"><div><span className="eyebrow">TEAM ASSIGNMENT</span><h2 id="bulk-picker-title">Choose a project for bulk assignment</h2></div><button type="button" className="icon-button" aria-label="Close" onClick={() => setBulkAssignPickerOpen(false)}><X size={20}/></button></div><div className="modal-body"><p className="field-hint">Select an active direct Workzone project to review eligible employees and confirm assignments.</p><div className="bulk-picker-list">{projects.filter((p: Row) => p.status === 'active' && !p.deleted_at && !p.is_leads_linked).map((p: Row) => {
   const teamCount = new Set((data.assignments ?? []).filter((a: Row) => String(a.project_id) === String(p.id) && users.some((u: Row) => String(u.id) === String(a.user_id) && !u.deleted_at)).map((a: Row) => String(a.user_id))).size;
   const projAccs = accounts.filter((a: Row) => String(a.project_id) === String(p.id) && !a.deleted_at);
   const openAccs = projAccs.filter((a: Row) => classifyAccountStatus(a, (data.account_assignments ?? []).filter((x: Row) => String(x.account_id) === String(a.id)).length).key === 'available').length;
   return <button key={String(p.id)} type="button" className="bulk-picker-item" onClick={() => { setBulkAssignPickerOpen(false); setBulkAssignProject(p); }}><div><b>{String(p.name)}</b><small className="cell-sub">{teamCount} team {teamCount === 1 ? 'member' : 'members'} · {projAccs.length ? `${openAccs} of ${projAccs.length} accounts open` : 'No work accounts'}</small></div><ArrowRight size={15} aria-hidden="true"/></button>;
 })}</div></div><div className="modal-footer"><button type="button" className="button" onClick={() => setBulkAssignPickerOpen(false)}>Cancel</button></div></section></div>}
 {bulkAssignProject && mode === 'live' && !inPreview && <DirectAssignmentModal projectId={String(bulkAssignProject.id)} projectName={String(bulkAssignProject.name)} availableAccountCount={accounts.filter((a: Row) => String(a.project_id) === String(bulkAssignProject.id) && !a.deleted_at && classifyAccountStatus(a, (data.account_assignments ?? []).filter((x: Row) => String(x.account_id) === String(a.id)).length).key === 'available').length} onClose={() => setBulkAssignProject(null)} onChanged={reload} onNotice={setToast}/>}
 {page === 'Payroll' && <PayrollPanel isLive={mode === 'live'} data={data} filters={filters} period={period} isAdmin={isAdmin} readOnly={inPreview} onReload={reload} onNotice={setToast} onGoProfilePayment={() => { setProfileFocus('payment'); go('Profile'); }}/>}
 {page === 'Task archive' && !isAdmin && <EmployeeTaskArchive key={user.id}/>}
 {page === 'Database health' && isAdmin && <DatabaseHealth/>}
 {page === 'Profile' && <ProfileContracts renderProjectActions={renderProjectActions} key={modal?.type === 'password' ? 'changing-password' : 'profile'} user={user as {id:string;name:string;email:string;role:string;photo?:string|null}} onPasswordChange={() => open('password')} onReload={reload} readOnly={inPreview} focusSection={profileFocus} onClearFocus={() => setProfileFocus('')}/>}
 {page === 'Settings' && <div className="settings-grid"><section className="card settings-card"><div className="setting-icon"><Users size={22}/></div><h2>Your account</h2><p>{user.name}<br />{user.email}</p><div className="setting-line"><span>Role</span><b>{isAdmin ? 'Administrator' : 'Employee'}</b></div><div className="setting-line"><span>Timezone</span><b>Asia/Manila (UTC +08:00)</b></div><div className="setting-line"><span>Session timeout</span><b>30 minutes idle</b></div><button className="button" onClick={() => open('password')}>Change password</button><button className="button" disabled={busy} onClick={() => act('auth/sessions/revoke-others',{},false)}>Sign out other sessions</button>{mode === 'live' && <button className="text-button" onClick={signOut}><LogOut size={15}/>Sign out</button>}</section><section className="card settings-card"><div className="setting-icon"><FileSpreadsheet size={22}/></div><h2>Reports &amp; exports</h2><p>Download branded Excel (.xlsx) workbooks and print-ready PDF (.pdf) reports for your workspace data — with styled headers, KPI summaries, PHP currency formatting, and text-safe task IDs.</p><div className="setting-line"><span>Scope</span><b>{isAdmin ? 'All workspace datasets' : 'Your tasks, timesheets & payroll'}</b></div><div className="setting-line"><span>Formats</span><b>Excel (.xlsx) · PDF (.pdf) · CSV</b></div><div className="heading-actions">{isAdmin ? <><button className="button primary" type="button" disabled={downloading} onClick={() => void exportFile('all', 'xlsx', true)}><FileSpreadsheet size={15}/>Full workspace (.xlsx)</button><button className="button primary" type="button" disabled={downloading} onClick={() => void exportFile('all', 'pdf', true)}><FileText size={15}/>Full workspace (.pdf)</button></> : <><button className="button primary" type="button" disabled={downloading} onClick={() => void exportFile('tasks', 'xlsx', false)}><FileSpreadsheet size={15}/>My tasks (.xlsx)</button><button className="button primary" type="button" disabled={downloading} onClick={() => void exportFile('payroll', 'pdf', false)}><FileText size={15}/>My payroll (.pdf)</button></>}<button className="button" type="button" onClick={() => open('export')}><Download size={15}/>Open export builder</button></div><small>Excel workbooks preserve leading zeroes in task IDs and prevent formula injection. CSV remains available for single-table datasets.</small></section>{isAdmin && <section className="card settings-card"><div className="setting-icon"><History size={22}/></div><h2>Workspace history</h2><p>A clear record of who changed what, and when.</p><button className="button" onClick={() => showAudit()}>View audit history<ArrowRight size={15}/></button></section>}{String(mode) === 'demo' && <section className="card settings-card"><h2>Explore the employee view</h2><p>This switches your demo perspective only.</p><select aria-label="Demo user" value={user.id} onChange={e => { setData({ ...data, user: users.find((u: Row) => u.id === e.target.value) }); setPage('Overview'); setTimeUser(''); setFilters({ ...filters, employee: '' }); }}>{users.map((u: Row) => <option key={u.id} value={u.id}>{u.name} · {u.role}</option>)}</select><button className="text-button" onClick={async () => { const { demoData } = await import('@/lib/demo.mjs'); setData(demoData()); setToast('Demo reset'); }}>Reset sample workspace</button></section>}</div>}
 {error && !modal && <div role="alert" className="notice error"><AlertCircle size={18} aria-hidden="true"/>{error}<button type="button" className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}><X size={15} aria-hidden="true"/></button></div>}
 {/* eslint-disable-next-line @next/next/no-img-element */}
 <footer className="page-footer"><span><img className="footer-logo" src={dark ? '/aces-logo-dark.svg' : '/aces-logo.svg'} alt="Aces Intelligence"/> ACES INTELLIGENCE <i /> Work thoughtfully. Build intelligently.</span><span>All times in Asia/Manila (PHT, UTC+8)</span></footer></main>
 <FloatingTimer active={active} activeProjectName={active ? String(project(active.project_id)?.name ?? '') : ''} activeTaskLabel={active?.task_id ? String(rawTasks.find((r: Row) => r.id === active.task_id)?.video_id ?? '') : ''} now={now} timerProjects={timerProjects} rawTasks={rawTasks} userId={String(user.id ?? '')} busy={busy} inPreview={inPreview} hideTimer={hideTimer} weekLocked={currentWeekStatusInfo.locked} weekStatusLabel={currentWeekStatusInfo.label} onStartTimer={(projectId, taskId) => void act('timer', { action: 'start', project_id: projectId, task_id: taskId || null }, false)} onStopTimer={() => void act('timer', { action: 'stop' }, false)} onOpenProject={(pid) => go('Projects', pid)} onLogTask={(pid) => open('task', undefined, 'settings', { projectId: pid })} onOpenTimesheets={() => go('Timesheets')}/>
 <MobileBottomNav page={page} go={go} onMenu={() => setMobile(true)} onLogTask={() => open('task')} inPreview={inPreview} pending={pending} unread={unread}/>
 </div>{toast && <div className="toast" role="status"><span><Check size={16}/></span>{toast}<button aria-label="Dismiss notification" onClick={() => setToast('')}><X size={14}/></button></div>}
 {deleteTargets && <TaskDeleteDialog tasks={deleteTargets as {id:string;video_id:string}[]} busy={busy} error={deleteError} onCancel={()=>setDeleteTargets(null)} onConfirm={deleteSelectedTasks}/>}
 {timeDeleteTarget && <ActionDialog title="Delete working-time log?" busy={busy} onClose={() => setTimeDeleteTarget(null)} footer={<><button type="button" className="button" disabled={busy} onClick={() => setTimeDeleteTarget(null)}>Cancel</button><button type="button" className="button danger-button" disabled={busy} onClick={async () => { const target = timeDeleteTarget; const ok = await act('time/delete', { id: target.id }, false); if (ok) setTimeDeleteTarget(null); }}>{busy ? <LoadingStatus>Deleting…</LoadingStatus> : 'Delete time log'}</button></>}><p>Permanently remove this working-time entry for <strong>{person(timeDeleteTarget.user_id)}</strong> on <strong>{String(project(timeDeleteTarget.project_id)?.name ?? 'this project')}</strong> ({formatManilaDate(Number(timeDeleteTarget.start_ms))} · {timeDeleteTarget.end_ms ? duration((Number(timeDeleteTarget.end_ms) - Number(timeDeleteTarget.start_ms)) / 1000) : 'Running timer'})? This cannot be undone.</p></ActionDialog>}
 {bulkAction && <TaskBulkActionDialog kind={bulkAction.kind} tasks={bulkAction.tasks.map(t=>({id:t.id,video_id:t.video_id,annotator:person(t.user_id)}))} busy={busy} error={bulkActionError} onCancel={()=>setBulkAction(null)} onConfirm={executeTaskBulkAction}/>}
 {modal?.type === 'bulk-task' && <BulkTaskEntry projects={route.p?allowedProjects.filter((x:Row)=>x.id===route.p):allowedProjects} accounts={accounts.filter((a: Row) => a.active && (isAdmin || data.account_assignments.some((assignment: Row) => assignment.account_id === a.id && assignment.user_id === user.id)))} isAdmin={isAdmin} annotator={user.name} userId={user.id} employees={users.filter((u: Row) => u.active)} onClose={() => setModal(null)} onSaved={message => {setToast(message);setModal(null);reload().catch(e => setError('Tasks uploaded, but the list could not refresh. ' + e.message));}}/>}
 {modal && modal.type !== 'bulk-task' && (() => {
    const taskEligibleAccounts = modal.type === 'task' ? eligibleAccountsFor(String(form.project_id ?? '')) : [];
    const taskCustomMap = ((form.customFields && typeof form.customFields === 'object') ? form.customFields : {}) as Record<string, string>;
    const isNewTaskDirty = modal.type === 'task' && !form.id && Boolean(String(form.video_id ?? '').trim() || String(form.notes ?? '').trim() || Number(form.minutes ?? 0) > 0 || (form.duration && form.duration !== '0:00:00') || Object.values(taskCustomMap).some(v => String(v ?? '').trim().length > 0));
    const isEditTaskDirty = modal.type === 'task' && Boolean(form.id && modal.row && (String(form.video_id ?? '') !== String(modal.row.video_id ?? '') || String(form.notes ?? '') !== String(modal.row.notes ?? '') || String(form.status ?? '') !== String(modal.row.status ?? '')));
    const taskStatePill = modal.type === 'task'
      ? isNewTaskDirty
        ? { cls: 'draft-state-pill is-unsaved', text: 'Unsaved draft · saved in browser' }
        : isEditTaskDirty
          ? { cls: 'draft-state-pill is-unsaved', text: 'Unsaved edits · not submitted' }
          : (quickLogSavedMsg || form.id)
            ? { cls: 'draft-state-pill is-confirmed', text: 'Confirmed in Workzone' }
            : null
      : null;
    return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget)
            setModal(null); }}><section className={'modal ' + (['audit', 'help'].includes(modal.type) || (modal.type === 'project' && form.id) ? 'wide' : '') + (modal.type === 'project' && form.id ? ' project-edit-modal' : '')} role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="modal-heading"><div><span className="eyebrow">{String(mode) === 'demo' && !['login', 'setup'].includes(modal.type) ? 'DEMO WORKSPACE' : 'ACES INTELLIGENCE WORKZONE'}</span><div className="modal-title-row"><h2 id="modal-title">{({ task: form.id ? 'Edit task entry' : 'Log a task', time: form.id ? 'Edit working time' : 'Add working time', timer: 'Start a focus session', project: form.id ? `Edit project${form.name ? ` · ${form.name}` : ''}` : 'Create a project', account: form.id ? 'Manage work account' : 'Add a work account', user: form.id ? 'Manage employee' : 'Add an employee', review: 'Return timesheet', 'fail-task': 'Fail task', filters: 'Refine your view', export: 'Export your report', login: 'Welcome back', setup: 'Create your workspace', password: 'Change password', audit: 'Audit history', help: 'A little guidance' } as Row)[modal.type]}</h2>{taskStatePill && <span className={taskStatePill.cls}>{taskStatePill.text}</span>}</div></div><button className="icon-button" aria-label="Close dialog" onClick={() => setModal(null)}><X size={21}/></button></div>
 {modal.type === 'project' && form.id && <div className="direct-assign-tabs project-modal-tabs" role="tablist" aria-label="Project edit sections"><button type="button" role="tab" aria-selected={projectModalTab === 'settings'} className={projectModalTab === 'settings' ? 'is-active' : ''} onClick={() => setProjectModalTab('settings')}><Settings size={14}/>Project Settings</button><button type="button" role="tab" aria-selected={projectModalTab === 'team'} className={projectModalTab === 'team' ? 'is-active' : ''} onClick={() => setProjectModalTab('team')}><Users size={14}/>Team ({projectTeamCount ?? users.filter((u: Row) => !u.deleted_at && data.assignments.some((a: Row) => a.project_id === form.id && a.user_id === u.id)).length})</button></div>}
 <form onSubmit={submit} noValidate={modal.type === 'task'}><div className="modal-body">
 {modal.type === 'task' && <>{taskDraftBanner && !form.id && <div className="draft-banner" role="status"><div><strong>Unsaved draft found</strong><p>{project(taskDraftBanner.project_id)?.name ?? 'Project'}{taskDraftBanner.video_id ? ` · ${taskDraftBanner.video_id}` : ''} · saved {new Date(taskDraftBanner.savedAt).toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit' })} PHT</p></div><div className="draft-banner__actions"><button type="button" className="button primary" onClick={() => { setForm(prev => ({ ...prev, project_id: allowedProjects.some((p: Row) => p.id === taskDraftBanner.project_id) ? taskDraftBanner.project_id : prev.project_id, account_id: taskDraftBanner.account_id || prev.account_id, user_id: isAdmin && taskDraftBanner.user_id ? taskDraftBanner.user_id : prev.user_id, date: taskDraftBanner.date || prev.date, video_id: taskDraftBanner.video_id, duration: taskDraftBanner.duration || '0:00:00', status: taskDraftBanner.status || 'PENDING', minutes: taskDraftBanner.minutes ?? 0, notes: taskDraftBanner.notes, customFields: taskDraftBanner.customFields ?? {} })); setTaskDraftBanner(null); setTaskFieldErrors({}); }}>Restore draft</button><button type="button" className="button" onClick={() => { if (user?.id) clearTaskDraft(String(user.id)); setTaskDraftBanner(null); }}>Discard</button></div></div>}{quickLogSavedMsg && !form.id && <div className="quick-log-saved-banner" role="status"><Check size={15} aria-hidden="true"/><span>{quickLogSavedMsg}</span><button type="button" className="icon-button" aria-label="Dismiss saved notice" onClick={() => setQuickLogSavedMsg('')}><X size={14}/></button></div>}<h3 className="workflow-step"><span>1</span>Project and work account</h3><div className="form-grid">{field('Date · PHT (UTC+8)', 'date', 'date', { required: true })}{isAdmin && !form.id ? select('Annotator', 'user_id', [{id:'',name:'Select employee'}, ...users.filter((u: Row) => u.active)], { required: true }) : <label className="field">Annotator<input disabled value={form.user_id ? person(form.user_id) : user.name}/></label>}{select('Project', 'project_id', form.id ? projects : allowedProjects, { required: true, disabled: !!form.id })}<div>{select('Work account', 'account_id', [{ id: '', name: taskEligibleAccounts.length > 1 ? 'Choose an account…' : 'Select account' }, ...taskEligibleAccounts], { required: true,disabled:!!form.claim_id })}{!form.id && taskEligibleAccounts.length === 1 && form.account_id === String(taskEligibleAccounts[0].id) && <small className="field-hint field-hint--inline">Auto-selected (sole eligible account).</small>}{!form.id && taskEligibleAccounts.length > 1 && <small className="field-hint field-hint--inline">{form.account_id ? `Selected from ${taskEligibleAccounts.length} eligible accounts.` : `${taskEligibleAccounts.length} eligible accounts — please choose one explicitly.`}</small>}</div></div><h3 className="workflow-step"><span>2</span>Task details</h3>{!form.id&&<div className="form-grid" key={form.project_id}>{fieldNames(projects.find((x:Row)=>x.id===form.project_id)?.task_fields).map((name)=><label className="field" key={name}>{name}<input maxLength={500} value={taskCustomMap[name] ?? ''} onChange={e => setForm(prev => ({ ...prev, customFields: { ...((prev.customFields && typeof prev.customFields === 'object' ? prev.customFields : {}) as Record<string, string>), [name]: e.target.value } }))}/></label>)}</div>}{field('Task ID', 'video_id', 'text', { id: 'task-video-id-input', required: true, disabled:!!form.claim_id, placeholder: 'e.g. 0005724', autoComplete: 'off' })}{duplicateTask && <p className="field-error" role="alert">This Task ID already exists in the selected project and account. Review the comparison below or change the ID.</p>}<small className="field-hint">Leading zeroes and exact characters are preserved.</small><div className="form-grid">{taskBasis === 'VIDEO_HOUR' && field('Video duration · h:mm:ss', 'duration', 'text', { required: true, pattern: '[0-9]{1,5}:[0-5][0-9]:[0-5][0-9]', placeholder: '0:04:32' })}{select('Task status', 'status', (isAdmin ? STATUSES : ['PENDING', 'SKIPPED (NO CHANGES)']).map(s => ({ id: s, name: formatTaskQaStatus(s).label })), { required: true })}</div>{taskBasis !== 'TASK' && <div className="form-section"><h3 className="workflow-step"><span>3</span>Working time</h3><p>Enter total minutes for the selected Manila date (PHT, UTC+8). No exact start time is needed.</p>{form.id ? <div className="linked-task-time">{isAdmin && modal.row?.status === 'PENDING' && form.status === 'PENDING' && !rawTimes.some((t:Row)=>t.task_id===form.id) ? <><p>Allocate credited minutes to this existing task. The assigned time is not an exact clock record and still requires hours approval.</p><div className="form-grid">{field('Allocate working minutes', 'minutes', 'number', { min: 0, max: 1440, step: 1 })}</div></> : <p>Edit or remove this task’s working-time inputs below.</p>}{rawTimes.filter((t:Row)=>t.task_id===form.id).map((t:Row)=><div className="heading-actions" key={t.id}><span>{t.end_ms?duration((t.end_ms-t.start_ms)/1000):'Running timer'}</span><button type="button" className="button" disabled={busy||!t.end_ms} onClick={()=>open('time',t)}>Edit time</button><button type="button" className="button" disabled={busy||!t.end_ms} onClick={()=>deleteLog('time',t)}>Delete time</button></div>)}</div> : <div className="form-grid">{field('Time spent · minutes', 'minutes', 'number', { min: 0, max: 1440, step: 1, required: taskBasis === 'WORKING_HOUR' })}</div>}</div>}{(taskBasis !== 'WORKING_HOUR' || form.id) && <label className="field">Notes <span className="muted">(optional)</span><textarea rows={3} value={form.notes} onChange={e => update('notes', e.target.value)} placeholder="Add context, return feedback, or a reason for skipping…"/></label>}{form.id && <button className="text-button" type="button" onClick={() => showAudit(form)}><History size={15}/>View change history</button>}</>}
 {['time', 'timer'].includes(modal.type) && <>{modal.type === 'timer' && active && <div className="ts-alert-banner ts-alert-banner--overlap" role="alert"><Timer size={17} aria-hidden="true"/><div><strong>Timer already running on {String(project(active.project_id)?.name ?? 'another project').split(' – ')[0]}</strong><p>Elapsed: <strong className="tabular">{duration((now - Number(active.start_ms)) / 1000)}</strong>. Stop the active session before starting a new timer.</p></div><div className="heading-actions"><button type="button" className="button" onClick={() => { setModal(null); go('Projects', String(active.project_id)); }}>View active session</button><button type="button" className="button danger-button" disabled={busy} onClick={() => void act('timer', { action: 'stop' }, false)}>Stop timer</button></div></div>}{modal.type === 'timer' && !active && currentWeekStatusInfo.locked && <div className="notice" role="alert"><AlertCircle size={16} aria-hidden="true"/><span>Your current week is <strong>{currentWeekStatusInfo.label}</strong>. Timers cannot start until this period is returned.</span><button type="button" className="text-button" onClick={() => { setModal(null); go('Timesheets'); }}>Open Timesheets</button></div>}{select('Project', 'project_id', modal.type === 'timer' ? timerProjects : allowedProjects, { required: true })}{modal.type === 'timer' && !timerProjects.length && <p role="status">No assigned projects have time tracking enabled. Ask an administrator to enable it in project settings.</p>}{select('Link to task (optional)', 'task_id', [{ id: '', name: 'Project time · no specific task' }, ...rawTasks.filter((t: Row) => !t.paid_invoice_id && t.user_id === user.id && t.project_id === form.project_id).map((t: Row) => ({ id: t.id, name: t.video_id }))])}{modal.type === 'time' ? <><div className="form-grid">{field('Start · PHT (UTC+8)', 'start', 'datetime-local', { required: true })}{field('End · PHT (UTC+8)', 'end', 'datetime-local', { required: true })}</div><label className="field">Or enter duration in minutes<input type="number" min={1} max={1440} placeholder="Set duration from start time" onChange={e => { const mins = Number(e.target.value); if (mins && form.start)
            update('end', localInput(fromInput(form.start) + mins * 60000)); }}/></label><label className="field">Notes<textarea rows={2} value={form.notes} onChange={e => update('notes', e.target.value)}/></label><div className="notice quiet"><Clock3 size={17}/>Overlapping time entries are prevented automatically.</div></> : <div className="notice quiet"><Timer size={18}/>The timer keeps running if you close the browser. Stop it when you finish.</div>}</>}
 {modal.type === 'project' && form.id && projectModalTab === 'team' ? (
   <ProjectTeamTab
     projectId={String(form.id)}
     projectName={String(form.name || modal.row?.name || 'Project')}
     isLive={mode === 'live'}
     onChanged={reload}
     onNotice={setToast}
     onTeamCount={setProjectTeamCount}
   />
 ) : modal.type === 'project' && <><h3 className="workflow-step"><span>1</span>Project details</h3>{field('Project name', 'name', 'text', { required: true })}<label className="field">Description<textarea value={form.description} onChange={e => update('description', e.target.value)} rows={3}/></label><h3 className="workflow-step"><span>2</span>Rates and targets</h3><fieldset className="assignment"><legend>Pay basis · choose one</legend>{Object.entries(PAY_BASES).map(([value,label]) => <label key={value}><input type="radio" name="pay_basis" value={value} checked={form.pay_basis===value} onChange={() => update('pay_basis',value)}/>{label}</label>)}</fieldset>{form.pay_basis === 'TASK' && <fieldset className="assignment"><legend>Per-task payment approval</legend><label><input type="checkbox" checked={form.employee_approval_enabled === 1} onChange={e => update('employee_approval_enabled', e.target.checked ? 1 : 0)}/>Enable employee approval</label><small>Allow assigned employees to approve their own unpaid per-task entries for payment. Administrators still record payments. Disabled by default.</small></fieldset>}<div className="form-grid">{field((form.pay_basis === 'TASK' ? 'Employee rate per task' : form.pay_basis === 'VIDEO_HOUR' ? 'Employee rate per video hour' : 'Employee rate per working hour') + ' · PHP', 'rate', 'number', { min: 0, step: '0.01', required: true })}{field((form.pay_basis === 'TASK' ? 'Client rate per task' : form.pay_basis === 'VIDEO_HOUR' ? 'Client rate per video hour' : 'Client rate per working hour') + ' · PHP', 'client_rate', 'number', { min: 0, step: '0.01', required: !form.id || modal.row?.client_rate_cents != null || pricing.client.mode !== 'future' })}{form.pay_basis === 'TASK' ? field('Project target · approved tasks', 'task_target', 'number', { min: 1, max: 1000000000, step: 1, placeholder: 'Optional' }) : field('Weekly team target · hours', 'hourly_target', 'number', { min: 0, step: 1 })}{select('Status', 'status', [{ id: 'active', name: 'Active' }, { id: 'archived', name: 'Archived' }])}{field('Project color', 'color', 'color')}</div>{form.id && canManageWorkspace && <ProjectPricing form={form} choice={pricing} onChange={setPricing} busy={busy}/>}<h3 className="workflow-step"><span>3</span>Work tools and access</h3><fieldset className="assignment"><legend>Time tracking</legend><label><input type="checkbox" checked={form.time_tracking_enabled === 1} onChange={e => update('time_tracking_enabled', e.target.checked ? 1 : 0)}/>Enable time tracking</label></fieldset><small>Allow the work timer for this project. Disabling prevents new sessions; running timers can still be stopped.</small><fieldset className="assignment project-link-settings"><legend>Employee workspace buttons</legend><label><input type="checkbox" checked={form.work_enabled===1} onChange={e=>update('work_enabled',e.target.checked?1:0)}/>Show Start working button</label>{form.work_enabled===1&&field('Work website URL','work_url','url',{required:true,placeholder:'https://work.example.com'})}<label><input type="checkbox" checked={form.assistant_enabled===1} onChange={e=>update('assistant_enabled',e.target.checked?1:0)}/>Show AI assistant button</label>{form.assistant_enabled===1&&field('AI assistant URL','assistant_url','url',{required:true,placeholder:'https://assistant.example.com'})}</fieldset><fieldset className="assignment"><legend>Task claiming</legend><label><input type="checkbox" checked={form.claiming_enabled===1} onChange={e=>update('claiming_enabled',e.target.checked?1:0)}/>Enable task claiming</label>{form.claiming_enabled===1&&<div className="form-grid">{field('Claim deadline (hours)','claim_deadline_hours','number',{min:1,max:720,step:1,required:true})}{field('Max active claims per employee','claim_max_active','number',{min:1,max:1000,step:1,required:true})}</div>}<small>Changes apply to future claims. Disabling stops new claims and preserves existing work.</small></fieldset>{mode === 'live' ? (
   <fieldset className="assignment">
     <legend>Project source &amp; team</legend>
     {form.id ? (
       <>
         <p style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
           <span className={'badge ' + (modal.row?.is_leads_linked ? 'pending' : 'active')}>
             <span />
             {modal.row?.is_leads_linked ? 'Leads-linked project · ACES Leads' : 'Direct Workzone project'}
           </span>
           {!modal.row?.is_leads_linked && modal.row?.has_staffing_requirements && (
             <span className="badge paid">
               <span />
               Qualification checks active
             </span>
           )}
         </p>
         <small>Saving Project Settings never overwrites assigned employees. Manage roles, additions, and removals in the <b>Team</b> tab.</small>
         <div className="heading-actions">
           <button type="button" className="button" onClick={() => setProjectModalTab('team')}>
             <Users size={14} /> Open Team tab
           </button>
         </div>
       </>
     ) : (
       <small>Creates a direct Workzone project (no ACES Leads handoff required). Select <b>Save &amp; Assign Employees</b> below to immediately open the Team tab and add active, fully onboarded employees.</small>
     )}
   </fieldset>
 ) : employeeChecks()}<p>{form.client_rate !== '' && Number.isFinite(Number(form.client_rate)) ? `Company gross profit per unit: ${money(Number(form.client_rate) - Number(form.rate))}` : 'Add the client rate to calculate company gross profit.'}</p><small>Existing work keeps its pay basis. Only a Super Admin can adjust rates on unpaid entries.</small></>}
 {modal.type === 'account' && <><h3 className="workflow-step"><span>1</span>Work account</h3>{form.id&&!route.p&&<AccountCredentials accountId={form.id} isAdmin={isAdmin}/>}{select('Project', 'project_id', projects, { required: true, disabled: !!form.id || !!route.p })}{field('Account name', 'name', 'text', { required: true, placeholder: 'e.g. cococrunch' })}{select('Status', 'active', [{ id: 1, name: 'Active' }, { id: 0, name: 'Inactive' }])}{!form.id && isAdmin && mode==='live' && !auth.preview && <fieldset className="assignment"><legend>External website credentials (optional)</legend><p>Separate from Workzone sign-in. Provide both fields to encrypt and save the login with the new work account. Only authorized assigned employees can access it.</p><label className="field">Website username / email<input name="external_work_username" autoComplete="off" maxLength={500} disabled={busy}/></label><label className="field">Website password<input name="external_work_password" type="password" autoComplete="new-password" maxLength={2000} disabled={busy}/></label></fieldset>}<h3 className="workflow-step"><span>2</span>Assignment</h3>{form.dedicated?<small>Manage ownership in the project’s Accounts tab after saving.</small>:<>{employeeChecks(users.filter((u: Row) => data.assignments.some((a: Row) => a.project_id === form.project_id && a.user_id === u.id)))}<small>Employees must first be assigned to this project.</small></>}</>}
 {modal.type === 'user' && <>{field('Full name', 'name', 'text', { required: true })}{field('Email address', 'email', 'email', { required: true })}<div className="form-grid">{select('Role', 'role', [{ id: 'EMPLOYEE', name: 'Employee / annotator' }, { id: 'ADMIN', name: 'Coordinator / admin' }])}{select('Status', 'active', [{ id: 1, name: 'Active' }, { id: 0, name: 'Inactive' }])}</div>{field(form.id ? 'Reset password (optional)' : 'Initial password', 'password', 'password', { required: !form.id, minLength: 12, autoComplete: 'new-password', placeholder: 'At least 12 characters' })}<small>New employees need an initial password. Share it securely; employees can change it in Settings.</small></>}
 {modal.type === 'fail-task' && <><p><b>{modal.row.video_id}</b> will move to {person(modal.row.user_id)}’s Task archive and be excluded from payroll.</p><label className="field">Reason (optional)<textarea maxLength={2000} rows={4} value={form.reason ?? ''} onChange={e => update('reason',e.target.value)}/></label></>}
 {modal.type === 'review' && <><p>Tell {person(modal.row.user_id)} what needs a second look.</p><label className="field">Review comment<textarea required rows={4} value={form.comment ?? ''} onChange={e => update('comment', e.target.value)} placeholder="Please check the hours logged on Tuesday…"/></label></>}
 {modal.type === 'filters' && <><label className="field">Account<select value={filters.account} onChange={e => setFilters({ ...filters, account: e.target.value })}><option value="">All accounts</option>{accounts.filter((a: Row) => !filters.project || a.project_id === filters.project).map((a: Row) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label className="field">Status<select value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value })}><option value="">All statuses</option>{STATUSES.map(s => <option key={s} value={s}>{formatTaskQaStatus(s).label}</option>)}</select></label><button type="button" className="text-button" onClick={() => { setFilters({ from: weekStart(), to: day(), project: '', employee: '', account: '', status: '' }); setSearch(''); }}>Reset filters</button></>}
 {modal.type === 'export' && (() => {
   const defaultKind = page === 'Payroll' ? 'payroll' : page === 'Timesheets' ? 'timesheets' : isAdmin && page === 'Company profit' ? 'profit' : isAdmin && page === 'Team' ? 'roster' : isAdmin && page === 'Project management' ? 'workzone' : 'tasks';
   const selectedKind = String(form.kind ?? defaultKind);
   const exportAllTime = Boolean(form.all_time);
   const scopeText = exportAllTime
     ? (isAdmin ? 'All time · Entire workspace (ignoring dashboard filters)' : 'All time · Your assigned records only')
     : `Using active filters: ${filters.from || 'Beginning'} to ${filters.to || 'Latest'}${filters.project ? ` · Project: ${project(filters.project)?.name ?? filters.project}` : ''}${filters.employee ? ` · Employee: ${person(filters.employee)}` : ''}${filters.status ? ` · Status: ${filters.status}` : ''}${search ? ` · Search: "${search}"` : ''}`;
   return <>
     <p>Download branded, templated Excel (.xlsx) workbooks or print-ready PDF (.pdf) reports. Task IDs remain text-safe with leading zeroes preserved.</p>
     <label className="field">Report dataset<select value={selectedKind} onChange={e => update('kind', e.target.value)}>
       <option value="tasks">Task logs &amp; status summary</option>
       <option value="timesheets">Timesheets &amp; weekly summary</option>
       <option value="payroll">Payroll ledger, summary &amp; invoices</option>
       {isAdmin && <>
         <option value="profit">Company profit &amp; project margins</option>
         <option value="roster">Team roster, projects, accounts &amp; contracts</option>
         <option value="workzone">Workzone operations (pool, assignments, offers, recruitment, audit)</option>
         <option value="all">Full workspace report (all datasets)</option>
       </>}
     </select></label>
     <label className="timer-preference"><input type="checkbox" checked={exportAllTime} onChange={e => update('all_time', e.target.checked)}/>Export all time (ignore current dashboard filters)</label>
     <p className="export-scope-note">{scopeText}</p>
     <div className="export-options">
       <button className="button primary" type="button" disabled={downloading} onClick={() => { void exportFile(selectedKind, 'xlsx', exportAllTime); setModal(null); }}><FileSpreadsheet size={19}/><b>Excel (.xlsx)</b><small>Templated multi-sheet · text-safe IDs</small></button>
       <button className="button primary" type="button" disabled={downloading} onClick={() => { void exportFile(selectedKind, 'pdf', exportAllTime); setModal(null); }}><FileText size={19}/><b>PDF (.pdf)</b><small>Branded landscape · print-ready</small></button>
       <button className="button" type="button" disabled={downloading || selectedKind === 'all'} title={selectedKind === 'all' ? 'CSV supports single-table reports only.' : undefined} onClick={() => { void exportFile(selectedKind, 'csv', exportAllTime); setModal(null); }}><Download size={19}/><b>CSV (.csv)</b><small>{selectedKind === 'all' ? 'Single datasets only' : 'Plain single-table rows'}</small></button>
     </div>
   </>;
 })()}
 {['login', 'setup'].includes(modal.type) && <>{modal.type === 'setup' && <><p>Create the first administrator. This initializes an empty live workspace; demo data stays separate.</p>{field('Your name', 'name', 'text', { required: true, autoComplete: 'name' })}{!auth.owner_setup && field('Bootstrap token', 'bootstrap_token', 'password', { required: true })}</>}{field('Email address', 'email', 'email', { required: true, autoComplete: 'username' })}{field('Password', 'password', 'password', { required: true, minLength: modal.type === 'setup' ? 12 : undefined, autoComplete: modal.type === 'setup' ? 'new-password' : 'current-password' })}<small>Accounts are created by your coordinator. Sessions expire after 30 minutes of inactivity.</small></>}
 {modal.type === 'password' && <>{field('Current password', 'current_password', 'password', { autoComplete: 'current-password' })}{field('New password', 'password', 'password', { required: true, minLength: 12, autoComplete: 'new-password' })}<small>Your other sessions will be signed out.</small></>}
 {modal.type === 'audit' && <div className="audit-list">{auditLoading && <LoadingStatus>Loading activity history…</LoadingStatus>}{!auditLoading && auditRows.map((a: Row) => <article key={a.id}><History size={16}/><div><b>{a.actor ?? 'System'} <span className="muted">{a.action}</span></b><p>{a.entity} · {new Date(a.created_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })} PHT</p><details><summary>View recorded changes</summary>{a.before_json && <><small>Before</small><pre>{JSON.stringify(JSON.parse(a.before_json), null, 2)}</pre></>}<small>After</small><pre>{JSON.stringify(JSON.parse(a.after_json ?? '{}'), null, 2)}</pre></details></div></article>)}{!auditLoading && !auditRows.length && <div className="empty"><History /><p>No recorded changes yet.</p></div>}</div>}
 {modal.type === 'help' && <div className="guide"><h3>1. Set up your team</h3><p>Open the live workspace and create your administrator account. Add employees in Team, create projects, then assign employees to each project and work account.</p><h3>2. Log a task</h3><p>Select your project and account. Enter the task ID and status. Per-video-hour projects include video duration and optional working time; per-working-hour projects include working time. Admins can choose any active annotator. Wait for the “Saved” confirmation before starting another task. A duplicate warns you and lets you open the existing entry.</p><h3>3. Track time and submit your week</h3><p>Start a timer on a project with time tracking enabled by an administrator, or enter manual time. Use either task-level working time or a linked timer for the same work, so you do not record it twice. Timesheets run Monday–Sunday in Manila (PHT, UTC+8). Submit your week when ready; your coordinator can approve it or return it with a comment.</p><h3>4. Review and approve</h3><p>Coordinators approve or return tasks through the task editor or bulk actions. Payroll shows gross estimates, separates approved unpaid amounts from paid invoices, and locks paid entries.</p><h3>5. Export templated Excel &amp; PDF reports</h3><p>Use the Export button on Task log, Timesheets, Payroll, Team, or Company profit — or open Reports &amp; exports in Settings — to download branded multi-sheet Excel (.xlsx) workbooks and print-ready landscape PDF (.pdf) reports.</p><p>Excel exports include styled headers, KPI summaries, PHP currency formatting, frozen panes, auto-filters, and text-safe task IDs that prevent formula injection and keep leading zeroes. Administrators can export the full workspace across every dataset; employees export their own scoped tasks, timesheets, and payroll. CSV remains available for single-table datasets.</p></div>}
 {error && <div className="error-inline" role="alert"><AlertCircle size={16}/>{error}</div>}{modal.type==='task' && duplicateTask && <section className="duplicate-review" role="status"><h3>Duplicate task ID: {duplicateTask.video_id}</h3><p>Matches {project(duplicateTask.project_id)?.name} / {account(duplicateTask.account_id)?.name} · {person(duplicateTask.user_id)} · {duplicateTask.date} PHT · {formatTaskQaStatus(duplicateTask.status).label}</p><p>Would you like to update this existing entry? Your entered date, duration, status and notes will be placed in its editor for review. Its employee and linked working time will be preserved.</p><div className="table-scroll"><table><thead><tr><th>Input</th><th>Existing</th><th>Your entry</th></tr></thead><tbody>{[['Date',duplicateTask.date,form.date],['Video duration',duration(duplicateTask.duration_seconds),form.duration],['Status',formatTaskQaStatus(duplicateTask.status).label,formatTaskQaStatus(form.status).label],['Notes',duplicateTask.notes||'—',form.notes||'—']].map(([label,before,after])=><tr key={label}><th>{label}</th><td>{before}</td><td>{after}</td></tr>)}</tbody></table></div><button type="button" className="button primary" disabled={busy||!!duplicateTask.paid_invoice_id} onClick={reviewDuplicate}>{duplicateTask.paid_invoice_id?'Paid entry is locked':'Yes, review update to existing entry'}</button><p>To keep the entries separate, change the task ID. Duplicate IDs are checked within the same project and work account.</p></section>}
  </div>{!['export', 'audit', 'help'].includes(modal.type) && <div className="modal-footer">{modal.type === 'project' && form.id && projectModalTab === 'team' ? <button type="button" className="button primary" onClick={() => setModal(null)}>Done</button> : <><button type="button" className="button" onClick={() => setModal(null)}>Cancel</button>{modal.type === 'filters' ? <button type="button" className="button primary" onClick={() => setModal(null)}>Apply filters</button> : <>{modal.type === 'project' && !form.id && form.status === 'active' && mode === 'live' && <button type="submit" className="button" disabled={busy} onClick={() => { assignAfterSaveRef.current = true; }}><UserPlus size={15}/>Save &amp; Assign Employees</button>}{modal.type === 'task' && !form.id && <button type="submit" className="button" disabled={busy || !!duplicateTask} onClick={() => { saveAndLogAnotherRef.current = true; }}><Plus size={15}/>Save &amp; Log Another</button>}<button type="submit" className="button primary" disabled={busy || (modal.type === 'project' && !!form.id && needsPreview(pricing) && !validPreview(form,pricing)) || (modal.type === 'task' && !!duplicateTask) || (modal.type === 'timer' && (Boolean(active) || currentWeekStatusInfo.locked || !timerProjects.some((p: Row) => p.id === form.project_id)))} onClick={() => { assignAfterSaveRef.current = false; saveAndLogAnotherRef.current = false; }}>{busy ? <LoadingStatus>Saving…</LoadingStatus> : modal.type === 'project' && form.id && needsPreview(pricing) ? 'Save and apply pricing' : modal.type === 'task' && !form.id ? 'Save task' : modal.type === 'timer' ? 'Start timer' : modal.type === 'login' ? 'Sign in' : modal.type === 'setup' ? 'Create workspace' : modal.type === 'review' ? 'Return timesheet' : modal.type === 'fail-task' ? 'Fail task' : 'Save changes'}{!busy && <ArrowRight size={15}/>}</button></>}</>}</div>}</form></section></div>;
 })()}</div>;
}
function ProjectCard({ p, seconds, count, approvedCount, isAdmin, members, onClick }: {
    p: Row;
    seconds: number;
    count: number;
    approvedCount: number;
    isAdmin: boolean;
    members: Row[];
    onClick: () => void;
}) {
    const perTask = p.pay_basis === 'TASK';
    const target = perTask ? p.task_target : p.hourly_target;
    const progress = target ? Math.min(100, (perTask ? approvedCount : seconds / 3600) / target * 100) : 0;
    const kind = getProjectCategoryKind(p.category, p.name);
    const icon = p.icon
        ? <span>{p.icon}</span>
        : kind === 'audio' ? <Headphones size={20} aria-hidden="true"/>
        : kind === 'video' ? <Video size={20} aria-hidden="true"/>
        : kind === 'image' ? <ImageIcon size={20} aria-hidden="true"/>
        : kind === 'text' ? <FileText size={20} aria-hidden="true"/>
        : kind === 'specialist' ? <Briefcase size={20} aria-hidden="true"/>
        : perTask ? <ListChecks size={20} aria-hidden="true"/> : <Clock3 size={20} aria-hidden="true"/>;
    return <button className="project-card" onClick={onClick}><div className="project-top"><span className="project-icon" style={{ background: p.color + '18', color: p.color }}>{icon}</span><Badge status={p.status === 'active' ? 'ACTIVE' : 'ARCHIVED'}/><ArrowUpRight size={18}/></div><h3>{p.name}</h3><p>{p.description}</p><div className="project-numbers">{perTask ? <><b>{approvedCount.toLocaleString()} {isAdmin ? 'approved' : 'approved by you'}{target && <span> / {target.toLocaleString()} task target</span>}</b><span>{count.toLocaleString()} logged</span></> : <><b>{hours(seconds)} <span>/ {target ?? '—'} hrs</span></b><span>{count} tasks</span></>}</div>{(target || !perTask) && <div className="progress-track" role="progressbar" aria-label={perTask ? 'Approved task progress' : 'Working hour progress'} aria-valuenow={Math.round(progress)}><i style={{width: progress+'%',background:p.color}}/></div>}<div className="project-bottom"><div className="avatar-stack">{members.slice(0, 3).map(m => <Avatar key={m.id} name={m.name} photo={m.photo} small/>)}</div><span>{members.length} assigned {members.length === 1 ? 'member' : 'members'}</span><span className="project-type">{PAY_BASES[(p.pay_basis ?? 'WORKING_HOUR') as keyof typeof PAY_BASES]}</span></div></button>; }
