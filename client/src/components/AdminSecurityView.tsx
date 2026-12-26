import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  CreditCard,
  Eye,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AdminMonitoringSnapshot,
  AdminUserDetailResponse,
  AdminUserSummary,
  SecurityAuditLog,
  SecurityIncident,
  UserProfile,
} from '../types';

interface AdminSecurityViewProps {
  user: UserProfile | null;
}

type AdminSectionTab = 'OVERVIEW' | 'USERS' | 'MONITORING';

function fmtIst(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return (
    d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' IST'
  );
}

function fmtInr(amountInr: number): string {
  return `₹${Math.round(amountInr).toLocaleString('en-IN')}`;
}

export function AdminSecurityView({ user }: AdminSecurityViewProps) {
  const [activeTab, setActiveTab] = useState<AdminSectionTab>('OVERVIEW');
  const [monitoring, setMonitoring] = useState<AdminMonitoringSnapshot | null>(null);
  const [incidents, setIncidents] = useState<SecurityIncident[]>([]);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [auditLogs, setAuditLogs] = useState<SecurityAuditLog[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('');
  const [selectedDetail, setSelectedDetail] = useState<AdminUserDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadAll = useCallback(async () => {
    if (!user || user.role !== 'admin') return;
    setLoading(true);
    setError('');
    try {
      const [m, inc, us, logs] = await Promise.all([
        api.getAdminMonitoring(),
        api.getAdminIncidents(),
        api.getAdminUsers({
          search: searchQuery.trim() || undefined,
          role: roleFilter || undefined,
        }),
        api.getAdminAuditLogs(),
      ]);
      setMonitoring(m);
      setIncidents(inc.incidents);
      setUsers(us.users);
      setAuditLogs(logs.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin dashboard.');
    } finally {
      setLoading(false);
    }
  }, [user, searchQuery, roleFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function openUserDetail(targetUserId: string) {
    setDetailLoading(true);
    setError('');
    try {
      const detail = await api.getAdminUserDetail(targetUserId);
      setSelectedDetail(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch user details.');
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleUserAction(
    targetUserId: string,
    payload: {
      abuseStatus?: 'CLEAR' | 'FLAGGED' | 'SUSPENDED';
      isActive?: boolean;
      role?: 'user' | 'admin';
      subscriptionPlan?: 'free' | 'monthly' | 'annual';
      subscriptionStatus?: 'active' | 'expired' | 'cancelled';
      restoreFreeCreditsIfVerified?: boolean;
      reason: string;
    }
  ) {
    setError('');
    setNotice('');
    try {
      await api.updateAdminUserStatus(targetUserId, payload);
      setNotice(`Admin action saved: ${payload.reason}`);
      await loadAll();
      if (selectedDetail?.user.id === targetUserId) {
        const refreshed = await api.getAdminUserDetail(targetUserId);
        setSelectedDetail(refreshed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user account.');
    }
  }

  async function handleIncidentResolve(
    incidentId: string,
    status: 'RESOLVED' | 'FALSE_POSITIVE' | 'ACKNOWLEDGED'
  ) {
    setError('');
    setNotice('');
    try {
      await api.updateAdminIncident(incidentId, {
        status,
        resolutionNote: `Reviewed by admin (${status})`,
      });
      setNotice(`Security incident marked ${status}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update incident.');
    }
  }

  if (!user || user.role !== 'admin') {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 flex items-start gap-3">
        <Lock className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
        <div className="text-xs">
          <div className="text-sm font-semibold text-rose-300">Role-Based Access Restricted</div>
          <p className="text-rose-200/80 mt-1">
            Administrator privileges (`ADMIN` role) are strictly required to view user management, revenue overview, and platform monitoring controls.
          </p>
        </div>
      </div>
    );
  }

  const badgeTone = (val: string) => {
    switch (val.toUpperCase()) {
      case 'CLEAR':
      case 'RESOLVED':
      case 'FALSE_POSITIVE':
      case 'ACTIVE':
      case 'SUCCESS':
      case 'COMPLETED':
      case 'APPROVED':
      case 'ADMIN':
        return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
      case 'PENDING':
        return 'bg-amber-500/15 text-amber-400 border-amber-500/30';
      case 'FLAGGED':
      case 'MEDIUM':
      case 'ACKNOWLEDGED':
      case 'MONTHLY':
      case 'ANNUAL':
      case 'USER':
        return 'bg-sky-500/15 text-sky-400 border-sky-500/30';
      case 'SUSPENDED':
      case 'HIGH':
      case 'CRITICAL':
      case 'OPEN':
      case 'REJECTED':
      case 'EXPIRED':
      case 'CANCELLED':
      case 'FAILED':
      case 'INACTIVE':
        return 'bg-rose-500/15 text-rose-400 border-rose-500/30';
      default:
        return 'tp-inset tp-muted tp-border';
    }
  };

  return (
    <div className="space-y-5">
      {/* Header + Admin Access Status */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-6 h-6 text-emerald-400" />
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold tp-text">Admin Control Dashboard</h2>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 text-emerald-400 uppercase">
                ADMIN
              </span>
            </div>
            <p className="text-xs tp-muted">
              Platform overview, user governance, role control, subscription management, and live API telemetry.
            </p>
          </div>
        </div>
        <button
          onClick={loadAll}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border tp-border tp-inset text-xs tp-muted hover:tp-text cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Dashboard
        </button>
      </div>

      {/* Admin Privilege Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs">
        <div>
          <div className="text-[10px] font-mono uppercase tp-muted">Role</div>
          <div className="text-sm font-mono font-bold text-emerald-400 mt-0.5">ADMIN</div>
        </div>
        <div>
          <div className="text-[10px] font-mono uppercase tp-muted">AI Analysis Access</div>
          <div className="text-sm font-mono font-bold text-emerald-400 mt-0.5">UNLIMITED</div>
        </div>
        <div>
          <div className="text-[10px] font-mono uppercase tp-muted">Chart & Indicators</div>
          <div className="text-sm font-mono font-bold text-emerald-400 mt-0.5">FULL ACCESS</div>
        </div>
        <div>
          <div className="text-[10px] font-mono uppercase tp-muted">Subscription Billing</div>
          <div className="text-sm font-mono font-bold text-emerald-400 mt-0.5">NOT REQUIRED</div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b tp-border pb-3">
        {[
          { id: 'OVERVIEW' as const, label: 'Overview', icon: <BarChart3 className="w-3.5 h-3.5" /> },
          { id: 'USERS' as const, label: `User Management (${users.length})`, icon: <Users className="w-3.5 h-3.5" /> },
          { id: 'MONITORING' as const, label: 'Platform Monitoring', icon: <Activity className="w-3.5 h-3.5" /> },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border cursor-pointer transition-colors ${
              activeTab === tab.id
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                : 'tp-border tp-inset tp-muted hover:tp-text'
            }`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* ==================== TAB 1: OVERVIEW ==================== */}
      {activeTab === 'OVERVIEW' && monitoring && (
        <div className="space-y-5">
          {/* Core User, AI & Revenue Metrics */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-xl border tp-border tp-surface p-4 space-y-1">
              <div className="text-[11px] font-mono uppercase tp-muted">Total Registered Users</div>
              <div className="text-xl font-bold font-mono tp-text">
                {monitoring.overview.totalRegisteredUsers}
              </div>
              <div className="text-[11px] tp-muted">
                Active: {monitoring.overview.totalActiveUsers} · Admins: {monitoring.databaseSecurity.adminUsers}
              </div>
            </div>

            <div className="rounded-xl border tp-border tp-surface p-4 space-y-1">
              <div className="text-[11px] font-mono uppercase tp-muted">Premium vs Free Users</div>
              <div className="text-xl font-bold font-mono text-emerald-400">
                {monitoring.overview.totalPremiumUsers}{' '}
                <span className="text-xs tp-muted font-normal">
                  / {monitoring.overview.totalFreeUsers} free
                </span>
              </div>
              <div className="text-[11px] tp-muted">
                Monthly: {monitoring.aiMonitoring.subscriptionStats.monthlyActive} · Yearly:{' '}
                {monitoring.aiMonitoring.subscriptionStats.yearlyActive}
              </div>
            </div>

            <div className="rounded-xl border tp-border tp-surface p-4 space-y-1">
              <div className="text-[11px] font-mono uppercase tp-muted">Total AI Analyses</div>
              <div className="text-xl font-bold font-mono text-sky-400">
                {monitoring.overview.totalAiAnalysesGenerated}
              </div>
              <div className="text-[11px] tp-muted">
                Success: {monitoring.aiMonitoring.successfulAnalyses} · Failed:{' '}
                {monitoring.aiMonitoring.failedAnalyses}
              </div>
            </div>

            <div className="rounded-xl border tp-border tp-surface p-4 space-y-1">
              <div className="text-[11px] font-mono uppercase tp-muted">Total Sub Revenue</div>
              <div className="text-xl font-bold font-mono text-emerald-400">
                {fmtInr(monitoring.overview.totalSubscriptionRevenueInr)}
              </div>
              <div className="text-[11px] tp-muted">
                {monitoring.overview.capturedOrdersCount} verified payment(s)
              </div>
            </div>
          </div>

          {/* Monthly vs Yearly Revenue + Environment Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-xl border tp-border tp-surface p-4 space-y-1">
              <div className="text-[11px] font-mono uppercase tp-muted flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-sky-400" />
                Monthly Plan Revenue (₹1,999)
              </div>
              <div className="text-lg font-bold font-mono tp-text">
                {fmtInr(monitoring.overview.monthlySubscriptionRevenueInr)}
              </div>
              <div className="text-[11px] tp-muted">
                Active Monthly Subscribers: {monitoring.aiMonitoring.subscriptionStats.monthlyActive}
              </div>
            </div>

            <div className="rounded-xl border tp-border tp-surface p-4 space-y-1">
              <div className="text-[11px] font-mono uppercase tp-muted flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-emerald-400" />
                Yearly Plan Revenue (₹23,599)
              </div>
              <div className="text-lg font-bold font-mono tp-text">
                {fmtInr(monitoring.overview.yearlySubscriptionRevenueInr)}
              </div>
              <div className="text-[11px] tp-muted">
                Active Yearly Subscribers: {monitoring.aiMonitoring.subscriptionStats.yearlyActive}
              </div>
            </div>

            <div className="rounded-xl border tp-border tp-surface p-4 space-y-1">
              <div className="text-[11px] font-mono uppercase tp-muted">Runtime & Security Guard</div>
              <div className="text-sm font-bold tp-text">
                {monitoring.nodeEnv.toUpperCase()} ·{' '}
                {monitoring.httpsEnforced ? 'HTTPS Strict' : 'HTTP Dev'}
              </div>
              <div className="text-[11px] tp-muted">
                Env Validation: {monitoring.envSecurityCheck.valid ? 'Passed' : 'Attention Req.'} ·{' '}
                {monitoring.databaseSecurity.activeSessions} active session(s)
              </div>
            </div>
          </div>

          {/* Recent Registrations */}
          <div className="rounded-2xl border tp-border tp-surface p-5 space-y-3">
            <h3 className="text-sm font-semibold tp-text">Recent Registrations</h3>
            {monitoring.aiMonitoring.recentRegistrations.length === 0 ? (
              <p className="text-xs tp-muted">No registered users yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b tp-border text-left tp-muted">
                      <th className="py-2 pr-3">Name</th>
                      <th className="py-2 pr-3">Identity (Masked)</th>
                      <th className="py-2 pr-3">Role</th>
                      <th className="py-2 pr-3">Plan / Status</th>
                      <th className="py-2">Registered</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monitoring.aiMonitoring.recentRegistrations.map((r) => (
                      <tr key={r.id} className="border-b tp-border/50">
                        <td className="py-2 pr-3 font-medium tp-text">{r.name}</td>
                        <td className="py-2 pr-3 font-mono tp-muted">{r.contactMasked}</td>
                        <td className="py-2 pr-3">
                          <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border uppercase ${badgeTone(r.role)}`}>
                            {r.role}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono uppercase tp-muted">
                          {r.planId} · {r.subscriptionStatus}
                        </td>
                        <td className="py-2 font-mono text-[10px] tp-dim">{fmtIst(r.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: USER MANAGEMENT ==================== */}
      {activeTab === 'USERS' && (
        <div className="rounded-2xl border tp-border tp-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-sky-400" />
              <h3 className="text-sm font-semibold tp-text">
                Registered Users, Usage, Role & Subscription Governance
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 tp-dim absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by name or email..."
                  aria-label="Search users by name or email"
                  className="pl-8 pr-3 py-1.5 rounded-lg border tp-border tp-inset tp-text text-xs w-56 focus:outline-none focus:border-sky-500"
                />
              </div>
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                aria-label="Filter users by role"
                className="px-2.5 py-1.5 rounded-lg border tp-border tp-inset tp-text text-xs cursor-pointer"
              >
                <option value="">All Roles</option>
                <option value="admin">ADMIN</option>
                <option value="user">USER</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b tp-border text-left tp-muted">
                  <th className="py-2 pr-3">User</th>
                  <th className="py-2 pr-3">Email / Mobile</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">AI Usage / Free Credits</th>
                  <th className="py-2 pr-3">Subscription</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Admin Controls</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const isSelf = u.id === user.id;
                  const isAdminRow = u.role === 'admin';
                  return (
                    <tr key={u.id} className="border-b tp-border/60">
                      <td className="py-2.5 pr-3">
                        <div className="font-medium tp-text">{u.name}</div>
                        <div className="text-[10px] tp-dim font-mono">
                          Joined {fmtIst(u.createdAt)}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono tp-muted">
                        <div>{u.email || u.emailMasked || u.mobileMasked || '—'}</div>
                        <div className="text-[10px]">
                          {u.emailVerified || u.mobileVerified ? 'OTP Verified' : 'Unverified'}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-block text-[10px] font-mono font-bold px-2 py-0.5 rounded border uppercase ${badgeTone(
                            u.role
                          )}`}
                        >
                          {u.role.toUpperCase()}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono tp-text">
                        <div>{u.analysisUsed} completed</div>
                        <div className="text-[10px] tp-muted">
                          {isAdminRow
                            ? 'Unlimited Bypass'
                            : `Free: ${u.freeCreditsUsed}/${u.freeCreditsTotal}`}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono">
                        <span
                          className={`inline-block text-[10px] px-1.5 py-0.5 rounded border uppercase ${badgeTone(
                            u.subscriptionStatus === 'expired' ? 'EXPIRED' : u.subscriptionPlan
                          )}`}
                        >
                          {u.subscriptionPlan} · {u.subscriptionStatus}
                        </span>
                        {u.subscriptionExpiryDate && (
                          <div className="text-[10px] tp-dim mt-0.5">
                            Exp: {fmtIst(u.subscriptionExpiryDate)}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-block text-[10px] font-mono px-1.5 py-0.5 rounded border ${badgeTone(
                            u.isActive ? u.abuseStatus : 'INACTIVE'
                          )}`}
                        >
                          {u.isActive ? u.abuseStatus : 'DEACTIVATED'}
                        </span>
                      </td>
                      <td className="py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openUserDetail(u.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border tp-border tp-inset tp-text text-[10px] cursor-pointer hover:border-sky-500"
                          >
                            <Eye className="w-3 h-3 text-sky-400" />
                            Details
                          </button>

                          {!isSelf && (
                            <>
                              {u.isActive && u.abuseStatus !== 'SUSPENDED' ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUserAction(u.id, {
                                      abuseStatus: 'SUSPENDED',
                                      isActive: false,
                                      reason: 'Account deactivated by admin',
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-500/20 text-rose-300 text-[10px] cursor-pointer"
                                >
                                  <UserX className="w-3 h-3" />
                                  Deactivate
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUserAction(u.id, {
                                      abuseStatus: 'CLEAR',
                                      isActive: true,
                                      restoreFreeCreditsIfVerified: true,
                                      reason: 'Account reactivated by admin',
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-500/20 text-emerald-300 text-[10px] cursor-pointer"
                                >
                                  <UserCheck className="w-3 h-3" />
                                  Activate
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() =>
                                  handleUserAction(u.id, {
                                    role: u.role === 'admin' ? 'user' : 'admin',
                                    reason:
                                      u.role === 'admin'
                                        ? 'Revoked ADMIN role to USER'
                                        : 'Granted ADMIN role by administrator',
                                  })
                                }
                                className="px-2 py-1 rounded border tp-border tp-inset text-[10px] text-sky-400 cursor-pointer hover:border-sky-500"
                              >
                                {u.role === 'admin' ? 'Revoke Admin' : 'Make Admin'}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: PLATFORM MONITORING ==================== */}
      {activeTab === 'MONITORING' && monitoring && (
        <div className="space-y-5">
          {/* AI & Traffic Monitoring Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-xl border tp-border tp-surface p-4 space-y-1">
              <div className="text-[11px] font-mono uppercase tp-muted">AI Requests / Success</div>
              <div className="text-lg font-bold font-mono text-emerald-400">
                {monitoring.aiMonitoring.totalAiAnalysisRequests}{' '}
                <span className="text-xs tp-muted font-normal">
                  ({monitoring.aiMonitoring.successfulAnalyses} ok)
                </span>
              </div>
              <div className="text-[11px] tp-muted">
                Failed / Released: {monitoring.aiMonitoring.failedAnalyses}
              </div>
            </div>

            <div className="rounded-xl border tp-border tp-surface p-4 space-y-1">
              <div className="text-[11px] font-mono uppercase tp-muted">API Usage</div>
              <div className="text-lg font-bold font-mono tp-text">
                {monitoring.traffic.totalRequests} reqs
              </div>
              <div className="text-[11px] tp-muted">
                2xx/3xx: {monitoring.traffic.status2xx3xx} · 4xx: {monitoring.traffic.status4xx} · 5xx:{' '}
                {monitoring.traffic.status5xx}
              </div>
            </div>

            <div className="rounded-xl border tp-border tp-surface p-4 space-y-1">
              <div className="text-[11px] font-mono uppercase tp-muted">Security & Rate Limits</div>
              <div className="text-lg font-bold font-mono text-amber-400">
                {monitoring.traffic.authBlocked401_403_423} blocked
              </div>
              <div className="text-[11px] tp-muted">
                429 Rate Limits: {monitoring.traffic.rateLimited429} · Incidents:{' '}
                {monitoring.databaseSecurity.openAbuseIncidents}
              </div>
            </div>

            <div className="rounded-xl border tp-border tp-surface p-4 space-y-1">
              <div className="text-[11px] font-mono uppercase tp-muted">Subscription Breakdown</div>
              <div className="text-sm font-bold font-mono tp-text">
                {monitoring.aiMonitoring.subscriptionStats.monthlyActive}M /{' '}
                {monitoring.aiMonitoring.subscriptionStats.yearlyActive}Y Active
              </div>
              <div className="text-[11px] tp-muted">
                Free: {monitoring.aiMonitoring.subscriptionStats.freeUsers} · Expired:{' '}
                {monitoring.aiMonitoring.subscriptionStats.expiredUsers}
              </div>
            </div>
          </div>

          {/* Recent AI Activity + Security Incidents */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border tp-border tp-surface p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-sky-400" />
                <h3 className="text-sm font-semibold tp-text">Recent AI Analysis Activity</h3>
              </div>
              {monitoring.aiMonitoring.recentAiActivity.length === 0 ? (
                <p className="text-xs tp-muted">No AI analysis activity recorded yet.</p>
              ) : (
                <div className="max-h-64 overflow-y-auto space-y-1.5 text-xs">
                  {monitoring.aiMonitoring.recentAiActivity.map((act) => (
                    <div
                      key={act.id}
                      className="rounded-lg border tp-border tp-inset px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${badgeTone(act.outcome)}`}>
                          {act.outcome}
                        </span>
                        <span className="font-mono font-semibold tp-text">
                          {act.symbol} ({act.timeframe})
                        </span>
                        <span className="tp-muted truncate">
                          {act.userName} [{act.userRole.toUpperCase()}]
                        </span>
                      </div>
                      <span className="font-mono text-[10px] tp-dim shrink-0">
                        {fmtIst(act.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border tp-border tp-surface p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-semibold tp-text">Abuse & Anomaly Incidents</h3>
              </div>
              {incidents.length === 0 ? (
                <p className="text-xs tp-muted">No abuse or anomaly incidents recorded.</p>
              ) : (
                <div className="max-h-64 overflow-y-auto space-y-2">
                  {incidents.slice(0, 20).map((inc) => (
                    <div
                      key={inc.id}
                      className="rounded-xl border tp-border tp-inset p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 font-mono">
                          <span className="font-semibold tp-text">{inc.incidentType}</span>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded border ${badgeTone(inc.severity)}`}>
                            {inc.severity}
                          </span>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded border ${badgeTone(inc.status)}`}>
                            {inc.status}
                          </span>
                          <span className="tp-muted">{inc.identifierMasked}</span>
                        </div>
                        <div className="tp-muted">{inc.signals.join(' · ')}</div>
                      </div>
                      {inc.status === 'OPEN' && (
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleIncidentResolve(inc.id, 'RESOLVED')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px] cursor-pointer"
                          >
                            Resolve
                          </button>
                          <button
                            onClick={() => handleIncidentResolve(inc.id, 'FALSE_POSITIVE')}
                            className="px-2.5 py-1 rounded-lg border tp-border tp-surface tp-muted text-[11px] cursor-pointer"
                          >
                            False Positive
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Security Audit Stream */}
          <div className="rounded-2xl border tp-border tp-surface p-5 space-y-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-sky-400" />
              <h3 className="text-sm font-semibold tp-text">Recent Platform & Security Audit Logs</h3>
            </div>
            <div className="max-h-72 overflow-y-auto space-y-1.5 text-xs">
              {auditLogs.map((l) => (
                <div
                  key={l.id}
                  className="rounded-lg border tp-border tp-inset px-3 py-2 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2">
                    {l.success ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    )}
                    <span className="font-mono font-semibold tp-text">{l.event_type}</span>
                    <span className="font-mono tp-muted">{l.identifier_masked}</span>
                    <span className="tp-muted">{l.detail}</span>
                  </div>
                  <span className="font-mono text-[10px] tp-dim shrink-0">{fmtIst(l.created_at)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== INDIVIDUAL USER DETAIL MODAL ==================== */}
      {(selectedDetail || detailLoading) && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[85vh] rounded-2xl border tp-border tp-surface flex flex-col shadow-2xl">
            <div className="p-4 border-b tp-border flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold tp-text">
                  User Account Details {selectedDetail ? `— ${selectedDetail.user.name}` : ''}
                </h3>
                <p className="text-[11px] tp-muted">
                  Safe governance inspection (passwords, OTP hashes, and tokens are never exposed).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="p-1.5 rounded-lg border tp-border tp-inset tp-muted hover:tp-text cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-4 text-xs">
              {detailLoading || !selectedDetail ? (
                <div className="py-8 text-center tp-muted">Loading user details...</div>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 font-mono">
                    <div className="rounded-lg border tp-border tp-inset p-2.5">
                      <div className="text-[10px] tp-dim">ROLE</div>
                      <div className="font-bold tp-text mt-0.5 uppercase">
                        {selectedDetail.user.role}
                      </div>
                    </div>
                    <div className="rounded-lg border tp-border tp-inset p-2.5">
                      <div className="text-[10px] tp-dim">COMPLETED ANALYSES</div>
                      <div className="font-bold tp-text mt-0.5">
                        {selectedDetail.user.analysisUsed}
                      </div>
                    </div>
                    <div className="rounded-lg border tp-border tp-inset p-2.5">
                      <div className="text-[10px] tp-dim">FREE CREDITS</div>
                      <div className="font-bold tp-text mt-0.5">
                        {selectedDetail.user.role === 'admin'
                          ? 'UNLIMITED'
                          : `${selectedDetail.user.freeCreditsUsed}/${selectedDetail.user.freeCreditsTotal}`}
                      </div>
                    </div>
                    <div className="rounded-lg border tp-border tp-inset p-2.5">
                      <div className="text-[10px] tp-dim">SUBSCRIPTION</div>
                      <div className="font-bold tp-text mt-0.5 uppercase">
                        {selectedDetail.user.subscriptionPlan} · {selectedDetail.user.subscriptionStatus}
                      </div>
                    </div>
                    <div className="rounded-lg border tp-border tp-inset p-2.5">
                      <div className="text-[10px] tp-dim">START DATE</div>
                      <div className="tp-text mt-0.5">
                        {fmtIst(selectedDetail.user.subscriptionStartDate)}
                      </div>
                    </div>
                    <div className="rounded-lg border tp-border tp-inset p-2.5">
                      <div className="text-[10px] tp-dim">EXPIRY DATE</div>
                      <div className="tp-text mt-0.5">
                        {fmtIst(selectedDetail.user.subscriptionExpiryDate)}
                      </div>
                    </div>
                  </div>

                  {/* Admin Subscription Override Controls */}
                  {selectedDetail.user.role !== 'admin' && (
                    <div className="rounded-xl border tp-border tp-inset p-3 space-y-2">
                      <div className="text-[11px] font-semibold tp-text">
                        Authorized Subscription Status Controls
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleUserAction(selectedDetail.user.id, {
                              subscriptionPlan: 'monthly',
                              subscriptionStatus: 'active',
                              reason: 'Admin activated Monthly Premium (1 Month)',
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px] cursor-pointer"
                        >
                          Grant Monthly Active
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleUserAction(selectedDetail.user.id, {
                              subscriptionPlan: 'annual',
                              subscriptionStatus: 'active',
                              reason: 'Admin activated Yearly Premium (12 Months)',
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px] cursor-pointer"
                        >
                          Grant Yearly Active
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleUserAction(selectedDetail.user.id, {
                              subscriptionPlan: 'free',
                              subscriptionStatus: 'expired',
                              reason: 'Admin marked subscription expired',
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[11px] cursor-pointer"
                        >
                          Mark Expired
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleUserAction(selectedDetail.user.id, {
                              subscriptionPlan: 'free',
                              subscriptionStatus: 'active',
                              reason: 'Admin reverted plan to Free',
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg border tp-border tp-surface tp-muted text-[11px] cursor-pointer"
                        >
                          Reset to Free Plan
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Recent AI Logs */}
                  <div>
                    <div className="text-[11px] font-semibold tp-text mb-1.5">
                      Recent AI Analysis Ledger ({selectedDetail.analysisLogs.length})
                    </div>
                    {selectedDetail.analysisLogs.length === 0 ? (
                      <p className="tp-muted">No AI analyses run by this user.</p>
                    ) : (
                      <div className="space-y-1 max-h-36 overflow-y-auto font-mono text-[11px]">
                        {selectedDetail.analysisLogs.map((l) => (
                          <div
                            key={l.id}
                            className="flex items-center justify-between border-b tp-border/50 py-1"
                          >
                            <span className="tp-text">
                              {l.symbol} · {l.timeframe} ({l.charge_type})
                            </span>
                            <span className={l.status === 'COMPLETED' ? 'text-emerald-400' : 'text-amber-400'}>
                              {l.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
