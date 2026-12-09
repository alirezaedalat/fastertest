/**
 * FasterTest dashboard — admin panel (Vue methods mixin, classic script).
 */
(function (global) {
  'use strict';

  const methods = {
    async openAdminPanel() {
      this.showAdminPanel = true;
      this.adminError = '';
      this.adminSuccess = '';
      this.resetAdminForm();
      await this.loadAdminUsers();
    },

    closeAdminPanel() {
      this.showAdminPanel = false;
      this.adminTab = 'users';
      this.adminError = '';
      this.adminSuccess = '';
      this.generatedInviteLink = '';
      this.inviteCopied = false;
      this.expandedInviteToken = null;
      this.copiedExpandedToken = null;
      this.inviteForm = {
        email: '',
        role: 'developer',
        permissions: { teams: [], modes: [] },
        limits: { enabled: false, maxVus: 50, maxDurationMinutes: 30 },
      };
      this.resetAdminForm();
      this.adminUserSearch = '';
      this.adminUserFilterRole = 'all';
      this.adminUserFilterStatus = 'all';
      this.auditPage = 1;
      this.expandedAuditId = null;
    },

    clearAdminUserFilters() {
      this.adminUserSearch = '';
      this.adminUserFilterRole = 'all';
      this.adminUserFilterStatus = 'all';
    },

    switchAdminTab(tab) {
      this.adminTab = tab;
      this.adminError = '';
      this.adminSuccess = '';
      // Clear generated link when leaving the invite tab
      this.generatedInviteLink = '';
      this.inviteCopied = false;
      this.expandedInviteToken = null;
      this.copiedExpandedToken = null;
      if (tab === 'invite') {
        this.loadAdminInvites();
      }
      if (tab === 'workers') {
        this.loadAdminWorkers();
      }
      if (tab === 'audit') {
        this.auditPage = 1;
        this.expandedAuditId = null;
        this.loadAuditLog();
      }
    },

    async loadAdminWorkers() {
      this.workersLoading = true;
      this.workersError = '';
      try {
        const res = await apiFetch(`${API_BASE}/admin/workers`);
        const data = await res.json();
        if (data.success) {
          this.adminWorkers = data.data || [];
        } else {
          this.workersError = data.error || 'Failed to load workers';
          this.adminWorkers = [];
        }
      } catch {
        this.workersError = 'Failed to load workers';
        this.adminWorkers = [];
      } finally {
        this.workersLoading = false;
      }
    },

    formatWorkerHeartbeat(w) {
      if (!w?.lastHeartbeatAt) {
        return '—';
      }
      const sec = Math.round((w.ageMs || Date.now() - w.lastHeartbeatAt) / 1000);
      if (sec < 60) {
        return `${sec}s ago`;
      }
      return `${Math.round(sec / 60)}m ago`;
    },

    resetAdminForm() {
      this.adminForm = {
        email: '',
        username: '',
        password: '',
        role: 'developer',
        emailLinked: false,
        permissions: { teams: [], modes: [] },
        limits: { enabled: false, maxVus: 50, maxDurationMinutes: 30 },
      };
      this.adminEditId = null;
      this.showAdminPassword = false;
    },

    onEmailInput() {
      const email = this.adminForm.email.trim().toLowerCase();
      const local = email.includes('@') ? email.split('@')[0] : email;
      if (this.adminForm.emailLinked || !this.adminForm.username) {
        this.adminForm.username = local;
        this.adminForm.emailLinked = Boolean(local);
      }
    },

    async loadAdminUsers() {
      this.adminLoading = true;
      try {
        const res = await apiFetch(`${API_BASE}/admin/users`);
        const data = await res.json();
        if (data.success) {
          this.adminUsers = data.data;
        } else {
          this.adminError = data.error;
        }
      } catch {
        this.adminError = 'Failed to load users';
      } finally {
        this.adminLoading = false;
      }
    },

    async suspendAllNonAdmins() {
      const ok = await this.showConfirm({
        title: 'Suspend all non-admin users?',
        message:
          'This single step suspends every account except administrators: they are signed out and cannot log in until you restore them (per user or “Restore all”).',
        confirmLabel: 'Suspend all non-admins',
        confirmStyle: 'danger',
      });
      if (!ok) {
        return;
      }
      this.adminError = '';
      this.adminSuccess = '';
      this.adminLoading = true;
      try {
        const res = await apiFetch(`${API_BASE}/admin/users/ban-all`, { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          const n = data.data?.bannedCount ?? 0;
          this.adminSuccess =
            n === 0
              ? 'No non-admin users were suspended (they were already suspended, or only admins exist).'
              : `Suspended ${n} non-admin account(s). Administrator accounts were not changed.`;
          await this.loadAdminUsers();
        } else {
          this.adminError = data.error;
        }
      } catch {
        this.adminError = 'Request failed';
      } finally {
        this.adminLoading = false;
      }
    },

    async unbanAllUsersAdmin() {
      const ok = await this.showConfirm({
        title: 'Restore all suspended accounts?',
        message:
          'Clears the suspended flag on every user at once so they can log in again (admin accounts were never suspended).',
        confirmLabel: 'Restore all accounts',
      });
      if (!ok) {
        return;
      }
      this.adminError = '';
      this.adminSuccess = '';
      this.adminLoading = true;
      try {
        const res = await apiFetch(`${API_BASE}/admin/users/unban-all`, { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          const n = data.data?.unbannedCount ?? 0;
          this.adminSuccess =
            n === 0
              ? 'No accounts were suspended, so nothing changed.'
              : `Removed suspension from ${n} account(s).`;
          await this.loadAdminUsers();
        } else {
          this.adminError = data.error;
        }
      } catch {
        this.adminError = 'Request failed';
      } finally {
        this.adminLoading = false;
      }
    },

    async toggleUserBan(user) {
      const willBan = !user.banned;
      if (willBan) {
        const ok = await this.showConfirm({
          title: `Suspend ${user.username}?`,
          message:
            'They will be signed out immediately and cannot log in until you remove the suspension.',
          confirmLabel: 'Suspend user',
          confirmStyle: 'danger',
        });
        if (!ok) {
          return;
        }
      } else {
        const ok = await this.showConfirm({
          title: `Remove suspension for ${user.username}?`,
          message: 'They will be allowed to log in again.',
          confirmLabel: 'Unban user',
        });
        if (!ok) {
          return;
        }
      }
      this.adminError = '';
      this.adminSuccess = '';
      this.adminLoading = true;
      try {
        // PUT (not PATCH) so suspend works behind proxies and on servers without the /suspension route.
        const res = await apiFetch(`${API_BASE}/admin/users/${user.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ banned: Boolean(willBan) }),
        });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        let data;
        if (ct.includes('application/json')) {
          try {
            data = await res.json();
          } catch {
            this.adminError = `Server returned invalid JSON (${res.status}). Restart the app server if you just updated code.`;
            return;
          }
        } else {
          const snippet = (await res.text()).trim().slice(0, 180);
          this.adminError =
            snippet ||
            `Request failed (${res.status} ${res.statusText || ''}). The API may be unreachable or returning HTML instead of JSON.`;
          return;
        }
        if (data.success) {
          this.adminSuccess = willBan ? 'User suspended' : 'Suspension removed';
          await this.loadAdminUsers();
          await this.refreshAuthUser();
        } else {
          this.adminError = data.error || `Error (${res.status})`;
        }
      } catch (e) {
        this.adminError =
          e instanceof Error && e.message ? e.message : 'Network error — request did not complete.';
      } finally {
        this.adminLoading = false;
      }
    },

    editAdminUser(user) {
      this.adminEditId = user.id;
      this.adminForm = {
        email: user.email || '',
        username: user.username,
        password: '',
        role: user.role,
        emailLinked: Boolean(user.email),
        permissions: {
          teams: [...(user.permissions?.teams || [])],
          modes: [...(user.permissions?.modes || [])],
        },
        limits: {
          enabled: user.limits?.enabled ?? false,
          maxVus: user.limits?.maxVus ?? 50,
          maxDurationMinutes: user.limits?.maxDurationMinutes ?? 30,
        },
      };
      this.adminError = '';
      this.adminSuccess = '';
      this.showAdminPassword = false;
      this.$nextTick(() => {
        const form = document.getElementById('admin-user-form');
        if (form) {
          form.scrollIntoView({ behavior: 'smooth', block: 'start' });
          form.classList.add('admin-form--highlight');
          setTimeout(() => form.classList.remove('admin-form--highlight'), 1200);
        }
      });
    },

    async saveAdminUser() {
      this.adminError = '';
      this.adminSuccess = '';
      const { email, username, password, role, permissions, limits } = this.adminForm;
      if (!username) {
        this.adminError = 'Username is required';
        return;
      }
      if (!this.adminEditId && !password) {
        this.adminError = 'Password is required';
        return;
      }

      const normalizedEmail = email.trim() ? email.trim().toLowerCase() : '';

      this.adminLoading = true;
      try {
        let res;
        if (this.adminEditId) {
          const body = { username, role, email: normalizedEmail, permissions, limits };
          if (password) {
            body.password = password;
          }
          res = await apiFetch(`${API_BASE}/admin/users/${this.adminEditId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
        } else {
          res = await apiFetch(`${API_BASE}/admin/users`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username,
              password,
              role,
              email: normalizedEmail,
              permissions,
              limits,
            }),
          });
        }
        const data = await res.json();
        if (data.success) {
          this.adminSuccess = this.adminEditId ? 'User updated' : 'User created';
          this.resetAdminForm();
          await this.loadAdminUsers();
          // Always refresh authUser so that limits, role badges and tab
          // visibility update immediately for the currently logged-in user.
          await this.refreshAuthUser();
        } else {
          this.adminError = data.error;
        }
      } catch {
        this.adminError = 'Request failed';
      } finally {
        this.adminLoading = false;
      }
    },

    async deleteAdminUser(userId) {
      const ok = await this.showConfirm({
        title: 'Delete user',
        message:
          'This user will be permanently removed and will lose access. This cannot be undone.',
        confirmLabel: 'Delete user',
      });
      if (!ok) {
        return;
      }
      this.adminError = '';
      this.adminSuccess = '';
      this.adminLoading = true;
      try {
        const res = await apiFetch(`${API_BASE}/admin/users/${userId}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.success) {
          this.adminSuccess = 'User deleted';
          await this.loadAdminUsers();
        } else {
          this.adminError = data.error;
        }
      } catch {
        this.adminError = 'Request failed';
      } finally {
        this.adminLoading = false;
      }
    },

    async loadAdminInvites() {
      this.adminLoading = true;
      try {
        const res = await apiFetch(`${API_BASE}/admin/invites`);
        const data = await res.json();
        if (data.success) {
          this.adminInvites = data.data;
        } else {
          this.adminError = data.error;
        }
      } catch {
        this.adminError = 'Failed to load invites';
      } finally {
        this.adminLoading = false;
      }
    },

    async generateInvite() {
      this.adminError = '';
      this.adminSuccess = '';
      this.generatedInviteLink = '';
      const email = this.inviteForm.email.trim().toLowerCase();
      if (!email || !email.includes('@')) {
        this.adminError = 'A valid email is required';
        return;
      }
      this.adminLoading = true;
      try {
        const res = await apiFetch(`${API_BASE}/admin/invites`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            role: this.inviteForm.role,
            permissions: this.inviteForm.permissions,
            limits: this.inviteForm.limits,
          }),
        });
        const data = await res.json();
        if (data.success) {
          this.generatedInviteLink = data.data.link;
          this.inviteCopied = false;
          this.adminSuccess = `Invite created for ${email}`;
          await this.loadAdminInvites();
        } else {
          this.adminError = data.error;
        }
      } catch {
        this.adminError = 'Request failed';
      } finally {
        this.adminLoading = false;
      }
    },

    async copyInviteLink() {
      try {
        await navigator.clipboard.writeText(this.generatedInviteLink);
        this.inviteCopied = true;
        setTimeout(() => {
          this.inviteCopied = false;
        }, 2500);
      } catch {
        this.adminError = 'Could not copy to clipboard';
      }
    },

    buildInviteLink(token) {
      return `${location.origin}/invite?token=${token}`;
    },

    toggleInviteLink(token) {
      this.expandedInviteToken = this.expandedInviteToken === token ? null : token;
      this.copiedExpandedToken = null;
    },

    async copyExpandedLink(token) {
      try {
        await navigator.clipboard.writeText(this.buildInviteLink(token));
        this.copiedExpandedToken = token;
        setTimeout(() => {
          if (this.copiedExpandedToken === token) {
            this.copiedExpandedToken = null;
          }
        }, 2500);
      } catch {
        this.adminError = 'Could not copy to clipboard';
      }
    },

    async revokeInvite(token) {
      const ok = await this.showConfirm({
        title: 'Revoke invite',
        message:
          'The invite link will be invalidated immediately. The recipient will no longer be able to use it.',
        confirmLabel: 'Revoke',
        confirmStyle: 'warning',
      });
      if (!ok) {
        return;
      }
      this.adminError = '';
      try {
        const res = await apiFetch(`${API_BASE}/admin/invites/${token}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.success) {
          this.adminSuccess = 'Invite revoked';
          await this.loadAdminInvites();
        } else {
          this.adminError = data.error;
        }
      } catch {
        this.adminError = 'Request failed';
      }
    },

    // ── Password Reset ────────────────────────────────────────────────────────

    async generateResetLink(user) {
      this.adminError = '';
      try {
        const res = await apiFetch(`${API_BASE}/admin/users/${user.id}/reset-link`, {
          method: 'POST',
        });
        const data = await res.json();
        if (data.success) {
          this.resetLinks = { ...this.resetLinks, [user.id]: data.data };
          this.adminSuccess = `Reset link created for ${user.username}`;
        } else {
          this.adminError = data.error;
        }
      } catch {
        this.adminError = 'Request failed';
      }
    },

    clearResetLink(userId) {
      const links = { ...this.resetLinks };
      delete links[userId];
      this.resetLinks = links;
    },

    async copyResetLink(userId) {
      try {
        await navigator.clipboard.writeText(this.resetLinks[userId]?.link || '');
        this.copiedResetId = userId;
        setTimeout(() => {
          if (this.copiedResetId === userId) {
            this.copiedResetId = null;
          }
        }, 2500);
      } catch {
        this.adminError = 'Could not copy to clipboard';
      }
    },

    dismissResetLink(userId) {
      const links = { ...this.resetLinks };
      delete links[userId];
      this.resetLinks = links;
    },

    formatResetExpiry(iso) {
      return `${new Date(iso).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })} · ${new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`;
    },

    // ── Audit Log ──────────────────────────────────────────────────────────────

    async loadAuditLog() {
      this.auditLoading = true;
      this.auditPage = 1;
      this.expandedAuditId = null;
      try {
        const params = new URLSearchParams({ limit: 100 });
        if (this.auditFilter.type) {
          params.set('type', this.auditFilter.type);
        }
        if (this.auditFilter.search) {
          params.set('search', this.auditFilter.search);
        }
        const res = await apiFetch(`${API_BASE}/admin/audit?${params}`);
        const data = await res.json();
        if (data.success) {
          this.auditLog = data.data;
        }
      } catch {
        /* ignore */
      } finally {
        this.auditLoading = false;
      }
    },

    downloadAuditLog() {
      const cols = [
        'timestamp',
        'type',
        'username',
        'role',
        'ip',
        'os',
        'browser',
        'testName',
        'testType',
        'vus',
        'duration',
        'url',
        'method',
        'stepCount',
      ];
      const escape = (v) => {
        if (v === null || v === undefined) {
          return '';
        }
        const s = String(v);
        return s.includes(',') || s.includes('"') || s.includes('\n')
          ? `"${s.replace(/"/g, '""')}"`
          : s;
      };
      const rows = this.auditLog.map((e) =>
        [
          e.timestamp,
          e.type,
          e.username || '',
          e.role || '',
          e.ip || '',
          e.os || '',
          e.browser || '',
          e.details?.testName || '',
          e.details?.testType || '',
          e.details?.vus || '',
          e.details?.duration || '',
          e.details?.url || '',
          e.details?.method || '',
          e.details?.stepCount || '',
        ]
          .map(escape)
          .join(',')
      );

      const csv = [cols.join(','), ...rows].join('\r\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const date = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `audit-log-${date}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    },

    async clearAuditLog() {
      const ok = await this.showConfirm({
        title: 'Clear audit log',
        message: 'This will permanently delete all log entries. This action cannot be undone.',
        confirmLabel: 'Clear all',
        confirmStyle: 'danger',
      });
      if (!ok) {
        return;
      }
      try {
        const res = await apiFetch(`${API_BASE}/admin/audit?confirm=yes`, { method: 'DELETE' });
        const data = await res.json();
        if (data.success) {
          await this.loadAuditLog();
        }
      } catch {
        /* ignore */
      }
    },

    debouncedAuditLoad() {
      clearTimeout(this._auditDebounceTimer);
      this._auditDebounceTimer = setTimeout(() => this.loadAuditLog(), 350);
    },

    toggleAuditExpand(id) {
      this.expandedAuditId = this.expandedAuditId === id ? null : id;
    },

    auditPrevPage() {
      if (this.auditPage > 1) {
        this.auditPage -= 1;
        this.expandedAuditId = null;
      }
    },

    auditNextPage() {
      if (this.auditPage < this.auditTotalPages) {
        this.auditPage += 1;
        this.expandedAuditId = null;
      }
    },

    auditEntrySummary(entry) {
      const d = entry.details || {};
      if (d.testName) {
        return d.testName;
      }
      if (d.targetUsername) {
        return d.targetUsername;
      }
      if (d.targetEmail) {
        return d.targetEmail;
      }
      if (d.testId) {
        return d.testId;
      }
      if (entry.type === 'login') {
        return 'Signed in';
      }
      if (entry.type === 'login_failed') {
        return 'Authentication failed';
      }
      if (entry.type === 'history_cleared') {
        const n = d.deletedCount;
        return n != null ? `${n} history entries removed` : 'Run history cleared';
      }
      if (entry.type === 'audit_cleared') {
        return 'All log entries removed';
      }
      return 'Click to view details';
    },

    formatAuditDate(ts) {
      const d = new Date(ts);
      const day = String(d.getDate()).padStart(2, '0');
      const mon = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ][d.getMonth()];
      const year = d.getFullYear();
      return `${day} ${mon} ${year}`;
    },

    formatAuditTime(ts) {
      const d = new Date(ts);
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      const ss = String(d.getSeconds()).padStart(2, '0');
      return `${hh}:${mm}:${ss}`;
    },

    auditTypeLabel(type) {
      return (
        {
          login: '🔑 Login',
          login_failed: '⛔ Failed login',
          test_run: '▶ Test run',
          test_load_update: '📶 Load update',
          curl_upload: '📤 cURL upload',
          user_created: '➕ User created',
          user_updated: '✏️ User updated',
          user_deleted: '🗑 User deleted',
          invite_created: '✉️ Invite created',
          invite_revoked: '🚫 Invite revoked',
          invite_accepted: '✅ Invite accepted',
          audit_cleared: '🧹 Log cleared',
          history_cleared: '🗂️ History cleared',
          test_pause: '⏸ Test paused',
          test_resume: '▶ Test resumed',
          reset_link_created: '🔑 Reset link sent',
          password_reset: '✅ Password reset',
        }[type] || type
      );
    },

    /** Human-readable test kind for audit Details chips */
    auditTestTypeLabel(type) {
      if (!type) {
        return '';
      }
      const map = {
        scenario: 'Scenario',
        curl: 'cURL',
        'curl-chain': 'cURL chain',
      };
      return map[type] || String(type);
    },

    /** Maps HTTP verb to existing `.method-*` badge classes */
    auditHttpMethodClass(method) {
      if (!method || typeof method !== 'string') {
        return 'method-get';
      }
      const key = method.toLowerCase();
      const allowed = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
      if (!allowed.includes(key)) {
        return 'method-unknown';
      }
      return key === 'patch' ? 'method-patch' : `method-${key}`;
    },

    osIcon(os) {
      if (!os) {
        return '';
      }
      if (/win/i.test(os)) {
        return '🪟';
      }
      if (/mac/i.test(os)) {
        return '🍎';
      }
      if (/linux/i.test(os)) {
        return '🐧';
      }
      if (/android/i.test(os)) {
        return '🤖';
      }
      if (/ios|ipad/i.test(os)) {
        return '📱';
      }
      return '💻';
    },
  };

  global.FasterTestAdmin = { methods };
})(typeof window !== 'undefined' ? window : globalThis);
