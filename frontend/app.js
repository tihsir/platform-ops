/**
 * PlatformOps dashboard — Phase 1
 *
 * Handles navigation, data fetching (with offline demo fallback),
 * service CRUD, provisioning job management, SSE log streaming,
 * and client-side governance validation.
 *
 * TODO(phase-2): migrate to React + Vite SPA with proper routing
 * TODO(phase-2): add auth token handling once backend JWT is wired up
 */

const API_BASE = 'http://localhost:3000';

// --- app state ---

const state = {
    currentView: 'dashboard',
    services: [],
    jobs: [],
    auditLogs: [],
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// --- navigation ---

function initNavigation() {
    $$('.nav-item').forEach((item) => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const view = item.dataset.view;
            if (view) switchView(view);
        });
    });

    // secondary links (e.g. "View all →" in cards)
    $$('[data-view]').forEach((item) => {
        if (!item.classList.contains('nav-item')) {
            item.addEventListener('click', (e) => {
                e.preventDefault();
                switchView(item.dataset.view);
            });
        }
    });
}

function switchView(viewName) {
    state.currentView = viewName;

    $$('.nav-item').forEach((item) => {
        item.classList.toggle('active', item.dataset.view === viewName);
    });
    $$('.view').forEach((view) => {
        view.classList.toggle('active', view.id === `view-${viewName}`);
    });

    const titles = {
        dashboard: 'Dashboard',
        services: 'Services',
        provisioning: 'Provisioning Jobs',
        audit: 'Audit Log',
        governance: 'Governance',
    };
    $('#pageTitle').textContent = titles[viewName] || viewName;

    refreshView(viewName);
}

// --- api client ---

async function api(path, options = {}) {
    const res = await fetch(`${API_BASE}${path}`, {
        headers: { 'Content-Type': 'application/json', ...options.headers },
        ...options,
    });
    if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || `API error: ${res.status}`);
    }
    return res.json();
}

// falls back to demo data when the backend isn't running
async function fetchServices() {
    try {
        const data = await api('/services');
        state.services = data.data || data || [];
    } catch {
        state.services = getDemoServices();
    }
    return state.services;
}

async function fetchJobs() {
    try {
        const data = await api('/provisioning-jobs');
        state.jobs = Array.isArray(data) ? data : data.data || [];
    } catch {
        state.jobs = getDemoJobs();
    }
    return state.jobs;
}

function refreshView(viewName) {
    switch (viewName) {
        case 'dashboard': renderDashboard(); break;
        case 'services': renderServices(); break;
        case 'provisioning': renderProvisioning(); break;
        case 'audit': renderAudit(); break;
    }
}

// --- dashboard ---

async function renderDashboard() {
    await fetchServices();
    await fetchJobs();

    const totalServices = state.services.length;
    const activeJobs = state.jobs.filter((j) => j.status === 'RUNNING' || j.status === 'PENDING').length;
    const driftCount = state.services.filter((s) => s.status === 'DRIFTED').length;

    let totalCost = 0;
    for (const s of state.services) {
        const est = estimateCostLocal({
            instanceType: s.instanceType || 't3.small',
            enableDatabase: s.enableDatabase ?? true,
            enableCache: s.enableCache ?? false,
        });
        totalCost += est.monthly;
    }

    animateNumber($('#totalServices'), totalServices);
    animateNumber($('#activeJobs'), activeJobs);
    animateNumber($('#driftCount'), driftCount);
    $('#monthlyCost').textContent = `$${totalCost.toFixed(0)}`;

    // recent jobs
    const recentJobsEl = $('#recentJobs');
    if (state.jobs.length > 0) {
        recentJobsEl.innerHTML = state.jobs.slice(0, 5).map((job) => `
            <div class="activity-item">
                <div class="activity-dot ${job.status.toLowerCase()}"></div>
                <div class="activity-info">
                    <div class="activity-title">${job.type} — ${job.serviceName || job.serviceId?.slice(0, 8)}</div>
                    <div class="activity-time">${formatTime(job.createdAt)}</div>
                </div>
                <span class="status-badge ${job.status.toLowerCase()}">
                    <span class="status-dot"></span>
                    ${job.status}
                </span>
            </div>
        `).join('');
    }

    // service health
    const healthEl = $('#serviceHealth');
    if (state.services.length > 0) {
        healthEl.innerHTML = state.services.slice(0, 6).map((s) => `
            <div class="health-item">
                <span class="health-name">${s.name}</span>
                <span class="status-badge ${s.status.toLowerCase()}">
                    <span class="status-dot"></span>
                    ${s.status}
                </span>
            </div>
        `).join('');
    }
}

// --- services ---

async function renderServices() {
    await fetchServices();
    const grid = $('#servicesGrid');
    if (state.services.length === 0) return; // html already has empty-state

    grid.innerHTML = state.services.map((s) => `
        <div class="service-card" data-id="${s.id}">
            <div class="service-card-header">
                <span class="service-name">${s.name}</span>
                <span class="status-badge ${s.status.toLowerCase()}">
                    <span class="status-dot"></span>
                    ${s.status}
                </span>
            </div>
            <div class="service-meta">
                <span>🔧 ${s.runtime}</span>
                <span>📍 ${s.region}</span>
                <span>💻 ${s.instanceType}</span>
            </div>
            <div class="service-actions">
                <button class="btn btn-sm btn-primary" onclick="provisionService('${s.id}', 'APPLY')">Deploy</button>
                <button class="btn btn-sm btn-ghost" onclick="provisionService('${s.id}', 'PLAN')">Plan</button>
                <button class="btn btn-sm btn-ghost" onclick="generatePipeline('${s.id}')">CI/CD</button>
            </div>
        </div>
    `).join('');
}

// --- provisioning table ---

async function renderProvisioning() {
    await fetchJobs();
    const tbody = $('#jobsTableBody');
    if (state.jobs.length === 0) return;

    tbody.innerHTML = state.jobs.map((job) => `
        <tr>
            <td><code>${job.id?.slice(0, 8)}...</code></td>
            <td>${job.serviceName || '—'}</td>
            <td>${job.type}</td>
            <td>
                <span class="status-badge ${job.status.toLowerCase()}">
                    <span class="status-dot"></span>
                    ${job.status}
                </span>
            </td>
            <td>${formatTime(job.startedAt || job.createdAt)}</td>
            <td>${job.completedAt ? formatDuration(job.startedAt, job.completedAt) : '—'}</td>
            <td>
                <button class="btn btn-sm btn-ghost" onclick="viewLogs('${job.id}')">Logs</button>
            </td>
        </tr>
    `).join('');
}

// --- audit timeline ---
// TODO(phase-2): fetch real audit events from /api/audit endpoint

function renderAudit() {
    const timeline = $('#auditTimeline');
    const logs = getDemoAuditLogs();
    if (logs.length === 0) return;

    timeline.innerHTML = logs.map((log) => {
        let iconClass = 'update';
        if (log.action.toLowerCase().includes('provision')) iconClass = 'provision';
        else if (log.action.toLowerCase().includes('drift')) iconClass = 'drift';

        return `
            <div class="audit-item">
                <div class="audit-icon ${iconClass}">
                    <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
                        <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.828 2.829a1 1 0 101.415-1.415L11 9.586V6z" clip-rule="evenodd"/>
                    </svg>
                </div>
                <div class="audit-info">
                    <div class="audit-action">${log.action}</div>
                    <div class="audit-details">${log.details}</div>
                </div>
                <div class="audit-time">${formatTime(log.timestamp)}</div>
            </div>
        `;
    }).join('');
}

// --- service actions ---

async function provisionService(serviceId, type) {
    try {
        await api('/provisioning-jobs', {
            method: 'POST',
            body: JSON.stringify({ serviceId, type }),
        });
        showToast(`${type} job created for service`, 'success');
        switchView('provisioning');
    } catch (err) {
        showToast(`Failed to create ${type} job: ${err.message}`, 'error');
    }
}

async function generatePipeline(serviceId) {
    try {
        await api(`/services/${serviceId}/generate-pipeline`, { method: 'POST' });
        showToast('CI/CD pipeline generated', 'success');
    } catch (err) {
        showToast('Failed to generate pipeline: ' + err.message, 'error');
    }
}

// --- SSE log viewer ---

function viewLogs(jobId) {
    const modal = $('#logViewerModal');
    const output = $('#logOutput');
    const status = $('#logStatus');

    output.textContent = '';
    modal.classList.add('show');

    const source = new EventSource(`${API_BASE}/provisioning-jobs/${jobId}/logs/stream`);

    source.onmessage = (event) => {
        try {
            const data = JSON.parse(event.data);
            if (data.done) {
                source.close();
                status.innerHTML = `<span class="status-dot status-completed"></span><span>Complete</span>`;
                return;
            }
            if (data.line) {
                const span = document.createElement('span');
                if (data.line.includes('[stderr]') || data.line.includes('Error')) {
                    span.className = 'log-error';
                } else if (data.line.includes('[platformops]')) {
                    span.className = 'log-info';
                } else if (data.line.includes('Warning')) {
                    span.className = 'log-warn';
                }
                span.textContent = data.line + '\n';
                output.appendChild(span);
                output.scrollTop = output.scrollHeight;
            }
        } catch {
            output.textContent += event.data + '\n';
        }
    };

    source.onerror = () => {
        source.close();
        status.innerHTML = `<span class="status-dot status-failed"></span><span>Disconnected</span>`;
    };

    const closeBtn = $('#closeLogModal');
    const closeHandler = () => {
        source.close();
        modal.classList.remove('show');
        closeBtn.removeEventListener('click', closeHandler);
    };
    closeBtn.addEventListener('click', closeHandler);
}

// --- create service modal ---

function initModal() {
    const modal = $('#createServiceModal');
    const form = $('#createServiceForm');

    $('#createServiceBtn').addEventListener('click', () => modal.classList.add('show'));
    $('#closeModal').addEventListener('click', () => modal.classList.remove('show'));
    $('#cancelModal').addEventListener('click', () => modal.classList.remove('show'));
    modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.classList.remove('show');
    });

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
            name: $('#serviceName').value,
            runtime: $('#serviceRuntime').value,
            region: $('#serviceRegion').value,
            instanceType: $('#serviceInstance').value,
            enableDatabase: $('#serviceEnableDb').checked,
            enableCache: $('#serviceEnableCache').checked,
        };

        try {
            await api('/services', { method: 'POST', body: JSON.stringify(payload) });
            showToast(`Service "${payload.name}" created`, 'success');
            modal.classList.remove('show');
            form.reset();
            switchView('services');
        } catch (err) {
            showToast('Failed to create service: ' + err.message, 'error');
        }
    });
}

// --- governance forms ---

function initGovernance() {
    $('#tagValidationForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const tags = {
            platformops: 'true',
            service_id: $('#tagServiceId').value,
            env: $('#tagEnv').value,
            owner: $('#tagOwner').value,
        };
        const result = validateTagsLocal(tags);
        const el = $('#tagValidationResult');
        el.className = result.valid ? 'validation-result valid' : 'validation-result invalid';
        el.innerHTML = result.valid
            ? '✓ All tags are valid'
            : result.errors.map((e) => `✗ ${e}`).join('<br>');
    });

    $('#nameValidationForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const result = validateNameLocal($('#resourceName').value);
        const el = $('#nameValidationResult');
        el.className = result.valid ? 'validation-result valid' : 'validation-result invalid';
        el.innerHTML = result.valid
            ? '✓ Name follows the convention'
            : result.errors.map((e) => `✗ ${e}`).join('<br>');
    });

    $('#costEstimatorForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const estimate = estimateCostLocal({
            instanceType: $('#costInstanceType').value,
            desiredCount: parseInt($('#costDesiredCount').value) || 2,
            enableDatabase: $('#costEnableDb').checked,
            enableCache: $('#costEnableCache').checked,
        });
        $('#costEstimateResult').innerHTML = `
            <div class="cost-total">$${estimate.monthly.toFixed(2)}</div>
            <div class="cost-label">Estimated monthly cost</div>
            <div class="cost-breakdown">
                ${estimate.breakdown.map((item) => `
                    <div class="cost-item">
                        <div>
                            <div class="cost-item-name">${item.component}</div>
                            <div class="cost-item-details">${item.details}</div>
                        </div>
                        <div class="cost-item-price">$${item.monthlyCost.toFixed(2)}</div>
                    </div>
                `).join('')}
            </div>
            <div class="cost-assumptions">
                <ul>${estimate.assumptions.map((a) => `<li>${a}</li>`).join('')}</ul>
            </div>
        `;
    });
}

// --- client-side governance logic (mirrors GovernanceService on the backend) ---

function validateTagsLocal(tags) {
    const errors = [];
    for (const k of ['platformops', 'service_id', 'env', 'owner']) {
        if (!tags[k]) errors.push(`Missing required tag: '${k}'`);
    }
    if (tags.platformops && tags.platformops !== 'true')
        errors.push(`Tag 'platformops' must be 'true'`);
    if (tags.env && !['production', 'staging', 'development'].includes(tags.env))
        errors.push(`Tag 'env' must be one of: production, staging, development`);
    return { valid: errors.length === 0, errors };
}

function validateNameLocal(name) {
    const errors = [];
    if (!name.startsWith('platformops-'))
        errors.push(`Must start with 'platformops-' prefix`);
    if (!/^platformops-[a-z][a-z0-9-]+-[a-z]+$/.test(name))
        errors.push(`Must match: platformops-{serviceName}-{env}`);
    if (name.length > 63)
        errors.push(`Must be 63 characters or less (currently ${name.length})`);
    return { valid: errors.length === 0, errors };
}

// on-demand pricing (us-east-1), used for quick estimates
const PRICING = {
    ecs: { 't3.micro': 7.5, 't3.small': 15, 't3.medium': 30, 't3.large': 60, 't3.xlarge': 120 },
    rds: { 'db.t3.micro': 13, 'db.t3.small': 26, 'db.t3.medium': 52, 'db.t3.large': 104 },
    redis: { 'cache.t3.micro': 12, 'cache.t3.small': 24, 'cache.t3.medium': 48 },
};
const DB_MAP = { 't3.micro': 'db.t3.micro', 't3.small': 'db.t3.small', 't3.medium': 'db.t3.medium', 't3.large': 'db.t3.large', 't3.xlarge': 'db.t3.large' };
const CACHE_MAP = { 't3.micro': 'cache.t3.micro', 't3.small': 'cache.t3.micro', 't3.medium': 'cache.t3.small', 't3.large': 'cache.t3.medium', 't3.xlarge': 'cache.t3.medium' };

function estimateCostLocal(config) {
    const breakdown = [];
    const assumptions = [];
    const count = config.desiredCount || 2;

    const ecsCost = (PRICING.ecs[config.instanceType] || 30) * count;
    breakdown.push({ component: 'ECS Fargate', monthlyCost: ecsCost, details: `${count}x ${config.instanceType}` });
    assumptions.push('ECS pricing based on Fargate equivalent vCPU/memory');

    if (config.enableDatabase) {
        const cls = DB_MAP[config.instanceType] || 'db.t3.small';
        const cost = (PRICING.rds[cls] || 26) + 1.6; // +20 GB gp3
        breakdown.push({ component: 'RDS PostgreSQL', monthlyCost: cost, details: `${cls} + 20GB gp3` });
        assumptions.push('RDS on-demand, single-AZ');
    }
    if (config.enableCache) {
        const nodeType = CACHE_MAP[config.instanceType] || 'cache.t3.micro';
        breakdown.push({ component: 'ElastiCache Redis', monthlyCost: PRICING.redis[nodeType] || 12, details: `1x ${nodeType}` });
        assumptions.push('Redis on-demand, single-node');
    }

    breakdown.push({ component: 'State Storage', monthlyCost: 1, details: 'S3 + DynamoDB' });
    assumptions.push('us-east-1 on-demand pricing', 'Excludes data transfer/NAT');
    const monthly = breakdown.reduce((s, i) => s + i.monthlyCost, 0);
    return { monthly: Math.round(monthly * 100) / 100, breakdown, assumptions };
}

// --- demo data (used when backend is offline) ---

function getDemoServices() {
    return [
        { id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', name: 'api-gateway', runtime: 'node20', region: 'us-east-1', instanceType: 't3.small', status: 'ACTIVE', enableDatabase: true, enableCache: true, createdAt: new Date(Date.now() - 86400000 * 7).toISOString() },
        { id: 'b2c3d4e5-f6a7-8901-bcde-f12345678901', name: 'user-service', runtime: 'node18', region: 'us-east-1', instanceType: 't3.medium', status: 'ACTIVE', enableDatabase: true, enableCache: false, createdAt: new Date(Date.now() - 86400000 * 5).toISOString() },
        { id: 'c3d4e5f6-a7b8-9012-cdef-123456789012', name: 'ml-pipeline', runtime: 'python3.12', region: 'us-west-2', instanceType: 't3.large', status: 'DRIFTED', enableDatabase: true, enableCache: true, createdAt: new Date(Date.now() - 86400000 * 3).toISOString() },
        { id: 'd4e5f6a7-b8c9-0123-defa-234567890123', name: 'notification-svc', runtime: 'java21', region: 'eu-west-1', instanceType: 't3.small', status: 'PENDING', enableDatabase: false, enableCache: true, createdAt: new Date(Date.now() - 86400000).toISOString() },
    ];
}

function getDemoJobs() {
    return [
        { id: 'job-1111-2222-3333-444455556666', serviceId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', serviceName: 'api-gateway', type: 'APPLY', status: 'SUCCESS', createdAt: new Date(Date.now() - 3600000).toISOString(), startedAt: new Date(Date.now() - 3600000).toISOString(), completedAt: new Date(Date.now() - 3300000).toISOString() },
        { id: 'job-2222-3333-4444-555566667777', serviceId: 'b2c3d4e5-f6a7-8901-bcde-f12345678901', serviceName: 'user-service', type: 'PLAN', status: 'SUCCESS', createdAt: new Date(Date.now() - 7200000).toISOString(), startedAt: new Date(Date.now() - 7200000).toISOString(), completedAt: new Date(Date.now() - 7000000).toISOString() },
        { id: 'job-3333-4444-5555-666677778888', serviceId: 'c3d4e5f6-a7b8-9012-cdef-123456789012', serviceName: 'ml-pipeline', type: 'APPLY', status: 'RUNNING', createdAt: new Date(Date.now() - 300000).toISOString(), startedAt: new Date(Date.now() - 300000).toISOString(), completedAt: null },
        { id: 'job-4444-5555-6666-777788889999', serviceId: 'd4e5f6a7-b8c9-0123-defa-234567890123', serviceName: 'notification-svc', type: 'APPLY', status: 'FAILED', createdAt: new Date(Date.now() - 86400000).toISOString(), startedAt: new Date(Date.now() - 86400000).toISOString(), completedAt: new Date(Date.now() - 86100000).toISOString() },
    ];
}

function getDemoAuditLogs() {
    return [
        { action: 'PROVISION', details: 'api-gateway — APPLY job completed successfully', timestamp: new Date(Date.now() - 3600000).toISOString() },
        { action: 'UPDATE', details: 'user-service — instanceType changed from t3.small to t3.medium', timestamp: new Date(Date.now() - 7200000).toISOString() },
        { action: 'DRIFT_CHECK', details: 'ml-pipeline — Drift detected, status changed to DRIFTED', timestamp: new Date(Date.now() - 14400000).toISOString() },
        { action: 'PROVISION', details: 'notification-svc — Service created, APPLY job queued', timestamp: new Date(Date.now() - 86400000).toISOString() },
    ];
}

// --- helpers ---

function formatTime(iso) {
    if (!iso) return '—';
    const diffMs = Date.now() - new Date(iso).getTime();
    const min = Math.floor(diffMs / 60000);
    const hr = Math.floor(diffMs / 3600000);
    const day = Math.floor(diffMs / 86400000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min}m ago`;
    if (hr < 24) return `${hr}h ago`;
    if (day < 7) return `${day}d ago`;
    return new Date(iso).toLocaleDateString();
}

function formatDuration(start, end) {
    if (!start || !end) return '—';
    const sec = Math.floor((new Date(end) - new Date(start)) / 1000);
    const min = Math.floor(sec / 60);
    return min > 0 ? `${min}m ${sec % 60}s` : `${sec}s`;
}

function animateNumber(el, target) {
    if (!el) return;
    const start = parseInt(el.textContent) || 0;
    const t0 = performance.now();
    (function tick(now) {
        const p = Math.min((now - t0) / 600, 1);
        el.textContent = Math.round(start + (target - start) * (1 - Math.pow(1 - p, 3)));
        if (p < 1) requestAnimationFrame(tick);
    })(t0);
}

function showToast(message, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = message;
    const bg = type === 'error' ? 'var(--red-600)' : type === 'success' ? 'var(--green-600)' : 'var(--primary-600)';
    el.style.cssText = `position:fixed;bottom:24px;right:24px;padding:12px 20px;background:${bg};color:#fff;border-radius:var(--radius-md);font-size:.875rem;font-weight:500;box-shadow:var(--shadow-lg);z-index:10000;animation:toastIn .3s ease-out;font-family:var(--font-sans)`;
    document.body.appendChild(el);

    // inject keyframes only once
    if (!document.getElementById('toast-keyframes')) {
        const s = document.createElement('style');
        s.id = 'toast-keyframes';
        s.textContent = `@keyframes toastIn{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:translateY(0)}}@keyframes toastOut{from{opacity:1;transform:translateY(0)}to{opacity:0;transform:translateY(20px)}}`;
        document.head.appendChild(s);
    }
    setTimeout(() => {
        el.style.animation = 'toastOut .3s ease-in forwards';
        setTimeout(() => el.remove(), 300);
    }, 3000);
}

// --- sidebar toggle (mobile) ---

function initSidebar() {
    $('#menuToggle')?.addEventListener('click', () => {
        $('#sidebar').classList.toggle('open');
    });
}

// --- boot ---

document.addEventListener('DOMContentLoaded', () => {
    initNavigation();
    initModal();
    initGovernance();
    initSidebar();
    renderDashboard();
});
