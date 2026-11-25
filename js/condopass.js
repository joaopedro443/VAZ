const STORAGE_KEYS = {
    accounts: 'condo_accounts',
    organizations: 'condo_organizations',
    passes: 'condo_passes',
    session: 'condo_session'
};

const AUTH_ROUTES = {
    portaria: 'portaria-acesso.html',
    morador: 'morador-acesso.html',
    visitante: 'visitante-acesso.html'
};

window.condoOrganizationSync = Promise.resolve();

window.addEventListener('DOMContentLoaded', () => {
    enhancePasswordInputs();
    migrateAccessCodes();
    if (!guardProtectedPage()) return;

    const session = getCurrentSession();
    if (session) {
        const userName = document.getElementById('user-name');
        if (userName) userName.textContent = session.name;

        const organization = getOrganization(session.orgId);
        if (
            document.body.dataset.protectedRole === 'portaria' &&
            session.role === 'portaria' &&
            session.accessLevel === 'admin' &&
            organization
        ) {
            window.condoOrganizationSync = syncOrganizationToServer(organization);
        }
        const headerOrganization = document.getElementById('header-org');
        if (headerOrganization) headerOrganization.textContent = organization ? organization.name : '';

        const portariaUser = document.getElementById('portaria-user');
        if (portariaUser) portariaUser.textContent = `${session.name} · ${organization ? organization.name : ''}`;

        const adminInvitePanel = document.getElementById('admin-invite-panel');
        const residentInviteCode = document.getElementById('admin-resident-invite-code');
        const staffInviteCode = document.getElementById('admin-staff-invite-code');
        if (adminInvitePanel && residentInviteCode && staffInviteCode && session.accessLevel === 'admin' && organization) {
            residentInviteCode.textContent = organization.residentInviteCode;
            staffInviteCode.textContent = organization.staffInviteCode;
            adminInvitePanel.classList.remove('hidden');
        }
    }

    if (document.getElementById('passes-list')) renderPasses();
    if (document.getElementById('portaria-pendentes')) renderPortaria();
    if (document.getElementById('visitor-pass')) renderVisitorPass();

    if (typeof lucide !== 'undefined') lucide.createIcons();
});

function enhancePasswordInputs() {
    document.querySelectorAll('input[type="password"]').forEach((input, index) => {
        const wrapper = document.createElement('div');
        wrapper.className = 'relative mt-1';
        input.parentNode.insertBefore(wrapper, input);
        wrapper.append(input);

        if (!input.id) input.id = `password-input-${index + 1}`;
        input.classList.remove('mt-1');
        input.classList.add('pr-16');

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'absolute right-1 top-1/2 min-h-9 -translate-y-1/2 rounded-lg px-2 text-[10px] font-semibold text-slate-400 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400';
        toggle.textContent = 'Mostrar';
        toggle.setAttribute('aria-controls', input.id);
        toggle.setAttribute('aria-pressed', 'false');
        toggle.setAttribute('aria-label', 'Mostrar senha');
        toggle.addEventListener('click', () => {
            const shouldReveal = input.type === 'password';
            input.type = shouldReveal ? 'text' : 'password';
            toggle.textContent = shouldReveal ? 'Ocultar' : 'Mostrar';
            toggle.setAttribute('aria-label', shouldReveal ? 'Ocultar senha' : 'Mostrar senha');
            toggle.setAttribute('aria-pressed', String(shouldReveal));
            input.focus();
        });
        wrapper.append(toggle);
    });
}

function readStorage(key) {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : [];
}

function writeStorage(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
}

function getAccounts() {
    return readStorage(STORAGE_KEYS.accounts);
}

function getOrganizations() {
    return readStorage(STORAGE_KEYS.organizations);
}

function getOrganization(id) {
    return getOrganizations().find(organization => organization.id === id);
}

function getAllAccessCodes() {
    const organizationCodes = getOrganizations().flatMap(organization => [
        organization.residentInviteCode,
        organization.staffInviteCode
    ]);
    const passCodes = readStorage(STORAGE_KEYS.passes).map(pass => pass.id);
    return [...organizationCodes, ...passCodes]
        .filter(Boolean)
        .map(code => code.toUpperCase());
}

function getCurrentSession() {
    const value = localStorage.getItem(STORAGE_KEYS.session);
    return value ? JSON.parse(value) : null;
}

function guardProtectedPage() {
    const requiredRole = document.body.dataset.protectedRole;
    if (!requiredRole) return true;

    const session = getCurrentSession();
    if (session && session.role === requiredRole) return true;

    window.location.replace(AUTH_ROUTES[requiredRole] || 'index.html');
    return false;
}

function generateId(prefix) {
    const randomBytes = new Uint8Array(8);
    if (window.crypto && window.crypto.getRandomValues) {
        window.crypto.getRandomValues(randomBytes);
    } else {
        for (let index = 0; index < randomBytes.length; index += 1) {
            randomBytes[index] = Math.floor(Math.random() * 256);
        }
    }

    const token = Array.from(randomBytes, byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
    return `${prefix}-${token}`;
}

function generateAccessCode(prefix, reservedCodes) {
    const digits = '23456789';
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

    for (let attempt = 0; attempt < 100; attempt += 1) {
        const randomBytes = new Uint8Array(4);
        window.crypto.getRandomValues(randomBytes);
        const suffix = [
            digits[randomBytes[0] % digits.length],
            letters[randomBytes[1] % letters.length],
            digits[randomBytes[2] % digits.length],
            letters[randomBytes[3] % letters.length]
        ].join('');
        const code = `${prefix}${suffix}`;

        if (!reservedCodes.includes(code)) return code;
    }

    throw new Error('Não foi possível gerar um código de acesso exclusivo.');
}

function isShortAccessCode(code, prefix) {
    return new RegExp(`^${prefix}[2-9][A-HJ-NP-Z][2-9][A-HJ-NP-Z]$`).test(code || '');
}

function migrateAccessCodes() {
    const migrationKey = 'condo_short_access_codes_v1';
    if (localStorage.getItem(migrationKey)) return;

    const organizations = getOrganizations();
    const passes = readStorage(STORAGE_KEYS.passes);
    const accounts = getAccounts();
    const reservedCodes = [];
    const passIdChanges = new Map();

    organizations.forEach(organization => {
        if (!isShortAccessCode(organization.residentInviteCode, 'M') ||
            reservedCodes.includes(organization.residentInviteCode)) {
            organization.residentInviteCode = generateAccessCode('M', reservedCodes);
        }
        reservedCodes.push(organization.residentInviteCode);

        if (!isShortAccessCode(organization.staffInviteCode, 'P') ||
            reservedCodes.includes(organization.staffInviteCode)) {
            organization.staffInviteCode = generateAccessCode('P', reservedCodes);
        }
        reservedCodes.push(organization.staffInviteCode);
    });

    passes.forEach(pass => {
        if (!isShortAccessCode(pass.id, 'V') || reservedCodes.includes(pass.id)) {
            const previousId = pass.id;
            pass.id = generateAccessCode('V', reservedCodes);
            if (previousId) passIdChanges.set(previousId, pass.id);
        }
        reservedCodes.push(pass.id);
    });

    accounts.forEach(account => {
        if (account.passId && passIdChanges.has(account.passId)) {
            account.passId = passIdChanges.get(account.passId);
        }
    });

    const sessionValue = localStorage.getItem(STORAGE_KEYS.session);
    if (sessionValue) {
        const session = JSON.parse(sessionValue);
        if (session.passId && passIdChanges.has(session.passId)) {
            session.passId = passIdChanges.get(session.passId);
            localStorage.setItem(STORAGE_KEYS.session, JSON.stringify(session));
        }
    }

    writeStorage(STORAGE_KEYS.organizations, organizations);
    writeStorage(STORAGE_KEYS.passes, passes);
    writeStorage(STORAGE_KEYS.accounts, accounts);
    localStorage.setItem(migrationKey, 'true');
}

function bytesToHex(bytes) {
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function derivePasswordHash(password, salt) {
    if (!window.crypto || !window.crypto.subtle) {
        throw new Error('Este navegador não oferece suporte à proteção de senha necessária.');
    }

    const keyMaterial = await window.crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(password),
        'PBKDF2',
        false,
        ['deriveBits']
    );
    const saltBytes = Uint8Array.from(salt.match(/.{2}/g), byte => parseInt(byte, 16));
    const derivedBits = await window.crypto.subtle.deriveBits({
        name: 'PBKDF2',
        salt: saltBytes,
        iterations: 120000,
        hash: 'SHA-256'
    }, keyMaterial, 256);

    return bytesToHex(new Uint8Array(derivedBits));
}

async function createPasswordCredentials(password) {
    const saltBytes = new Uint8Array(16);
    if (!window.crypto || !window.crypto.getRandomValues) {
        throw new Error('Este navegador não oferece suporte à geração segura de credenciais.');
    }
    window.crypto.getRandomValues(saltBytes);
    const salt = bytesToHex(saltBytes);
    return { passwordSalt: salt, passwordHash: await derivePasswordHash(password, salt) };
}

function normalizeEmail(email) {
    return email.trim().toLowerCase();
}

function hasAccount(email, role) {
    return getAccounts().some(account => account.role === role && account.email === normalizeEmail(email));
}

function findOrganizationByCode(code, codeType) {
    const normalizedCode = code.trim().toUpperCase();
    return getOrganizations().find(organization => organization[codeType] === normalizedCode);
}

async function requestContactApi(path, options) {
    if (!['http:', 'https:'].includes(window.location.protocol) || !window.location.host) {
        throw createUnavailableApiError('O servidor de comunicação não está ativo neste modo.');
    }

    let response;
    try {
        response = await fetch(path, options);
    } catch (error) {
        throw createUnavailableApiError('O servidor de comunicação está indisponível.');
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('application/json')) {
        throw createUnavailableApiError(
            `O endereço aberto não respondeu à API do CondoPass (HTTP ${response.status}). ` +
            'O cadastro pode continuar neste aparelho; comunicação entre dispositivos ficará indisponível.'
        );
    }

    let result;
    try {
        result = await response.json();
    } catch (error) {
        throw new Error('O servidor retornou uma resposta inválida. Reinicie o CondoPass e tente novamente.');
    }

    if (!response.ok) {
        const error = new Error(result.error || 'O servidor recusou a solicitação.');
        error.status = response.status;
        error.codeNotFound = response.status === 404 &&
            result.error === 'Código de convite não encontrado.';
        error.apiUnavailable = (
            [403, 404, 405].includes(response.status) || response.status >= 500
        ) && !error.codeNotFound;
        throw error;
    }
    return result;
}

function createUnavailableApiError(message) {
    const error = new Error(message);
    error.apiUnavailable = true;
    return error;
}

async function syncOrganizationToServer(organization) {
    return requestContactApi('/api/organizations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(organization)
    });
}

async function resolveOrganizationByCode(code, codeType) {
    const normalizedCode = code.trim().toUpperCase();
    const role = codeType === 'residentInviteCode' ? 'morador' : 'portaria';
    const localOrganization = findOrganizationByCode(normalizedCode, codeType);
    const lookup = () => requestContactApi(
        `/api/organizations/by-code?role=${encodeURIComponent(role)}&code=${encodeURIComponent(normalizedCode)}`
    );

    let remoteOrganization;
    try {
        remoteOrganization = await lookup();
    } catch (error) {
        if (error.apiUnavailable) {
            if (localOrganization) return localOrganization;
            throw new Error('Este código não está salvo neste aparelho. Para cadastrar em outro dispositivo, o servidor precisa estar conectado.');
        }
        if (!error.codeNotFound) throw error;
        if (!localOrganization) return null;
        try {
            await syncOrganizationToServer(localOrganization);
        } catch (syncError) {
            if (syncError.apiUnavailable) return localOrganization;
            throw syncError;
        }
        remoteOrganization = await lookup();
    }

    const organization = {
        ...(getOrganization(remoteOrganization.id) || {}),
        ...(localOrganization || {}),
        id: remoteOrganization.id,
        name: remoteOrganization.name,
        [codeType]: remoteOrganization.contactCode
    };
    const organizations = getOrganizations().filter(item => item.id !== organization.id);
    writeStorage(STORAGE_KEYS.organizations, [...organizations, organization]);
    return organization;
}

function saveSession(account) {
    const organization = getOrganization(account.orgId);
    writeStorage(STORAGE_KEYS.session, {
        userId: account.id,
        role: account.role,
        accessLevel: account.accessLevel || '',
        orgId: account.orgId,
        orgName: organization ? organization.name : '',
        name: account.name,
        unit: account.unit || '',
        passId: account.passId || '',
        contactCode: account.contactCode || (
            account.role === 'portaria'
                ? organization && organization.staffInviteCode
                : organization && organization.residentInviteCode
        ) || ''
    });
}

function redirectForRole(role) {
    const destinations = {
        portaria: 'portaria.html',
        morador: 'app.html',
        visitante: 'visitante.html'
    };
    window.location.href = destinations[role] || 'index.html';
}

function showAuthFeedback(message, type) {
    const feedback = document.getElementById('auth-feedback');
    if (!feedback) return;
    feedback.textContent = message;
    feedback.className = type === 'success'
        ? 'rounded-xl border border-emerald-800 bg-emerald-950/50 p-3 text-xs text-emerald-200'
        : 'rounded-xl border border-rose-800 bg-rose-950/50 p-3 text-xs text-rose-200';
}

function handleAuthError(error) {
    console.error('Falha no fluxo de acesso do CondoPass:', error);
    showAuthFeedback(error.message || 'Não foi possível concluir a operação.', 'error');
}

function showAuthMode(mode) {
    const loginPanel = document.getElementById('login-panel');
    const registerPanel = document.getElementById('register-panel');
    if (!loginPanel || !registerPanel) return;

    const showLogin = mode === 'login';
    loginPanel.classList.toggle('hidden', !showLogin);
    registerPanel.classList.toggle('hidden', showLogin);

    const accent = document.body.dataset.authRole === 'visitante' ? 'sky' :
        (document.body.dataset.authRole === 'portaria' ? 'emerald' : 'indigo');
    document.querySelectorAll('.auth-mode-button').forEach((button, index) => {
        const active = (index === 0) === showLogin;
        button.className = active
            ? `auth-mode-button py-2 rounded-lg bg-${accent}-600 text-white`
            : 'auth-mode-button py-2 rounded-lg text-slate-400 hover:text-white';
    });

    const feedback = document.getElementById('auth-feedback');
    if (feedback) feedback.classList.add('hidden');
}

function showPortariaRegistration(type) {
    const condominiumForm = document.getElementById('form-register-condo');
    const staffForm = document.getElementById('form-register-staff');
    if (!condominiumForm || !staffForm) return;

    const showCondominiumForm = type === 'condo';
    condominiumForm.classList.toggle('hidden', !showCondominiumForm);
    staffForm.classList.toggle('hidden', showCondominiumForm);

    document.querySelectorAll('.portaria-register-button').forEach((button, index) => {
        const active = (index === 0) === showCondominiumForm;
        button.className = active
            ? 'portaria-register-button py-2 rounded-lg bg-indigo-600 text-white'
            : 'portaria-register-button py-2 rounded-lg text-slate-400';
    });
}

async function handleLogin(event) {
    event.preventDefault();
    const role = document.body.dataset.authRole;
    const form = event.currentTarget;
    const email = normalizeEmail(form.elements.email.value);
    const password = form.elements.password.value;

    try {
        const account = getAccounts().find(item => item.role === role && item.email === email);
        if (!account) {
            showAuthFeedback('E-mail ou senha inválidos para este perfil.', 'error');
            return;
        }

        const passwordHash = await derivePasswordHash(password, account.passwordSalt);
        if (passwordHash !== account.passwordHash) {
            showAuthFeedback('E-mail ou senha inválidos para este perfil.', 'error');
            return;
        }

        saveSession(account);
        redirectForRole(role);
    } catch (error) {
        handleAuthError(error);
    }
}

async function registerCondominium(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = normalizeEmail(form.elements.email.value);

    try {
        if (hasAccount(email, 'portaria')) {
            showAuthFeedback('Este e-mail já possui uma conta de portaria.', 'error');
            return;
        }

        const reservedCodes = getAllAccessCodes();
        const organization = {
            id: generateId('CONDO'),
            name: form.elements.condoName.value.trim(),
            residentInviteCode: generateAccessCode('M', reservedCodes)
        };
        reservedCodes.push(organization.residentInviteCode);
        organization.staffInviteCode = generateAccessCode('P', reservedCodes);
        const credentials = await createPasswordCredentials(form.elements.password.value);
        const account = {
            ...credentials,
            id: generateId('USER'),
            role: 'portaria',
            accessLevel: 'admin',
            orgId: organization.id,
            name: form.elements.name.value.trim(),
            email,
            contactCode: organization.staffInviteCode
        };

        try {
            await syncOrganizationToServer(organization);
        } catch (error) {
            if (!error.apiUnavailable) throw error;
        }
        writeStorage(STORAGE_KEYS.organizations, [...getOrganizations(), organization]);
        writeStorage(STORAGE_KEYS.accounts, [...getAccounts(), account]);
        saveSession(account);
        redirectForRole('portaria');
    } catch (error) {
        handleAuthError(error);
    }
}

async function registerPortariaOperator(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = normalizeEmail(form.elements.email.value);

    try {
        const organization = await resolveOrganizationByCode(form.elements.inviteCode.value, 'staffInviteCode');
        if (!organization) {
            showAuthFeedback('Código inválido. Use os 5 caracteres do código de equipe da Portaria, iniciado por P.', 'error');
            return;
        }
        if (hasAccount(email, 'portaria')) {
            showAuthFeedback('Este e-mail já possui uma conta de portaria.', 'error');
            return;
        }

        const credentials = await createPasswordCredentials(form.elements.password.value);
        const account = {
            ...credentials,
            id: generateId('USER'),
            role: 'portaria',
            accessLevel: 'operator',
            orgId: organization.id,
            name: form.elements.name.value.trim(),
            email,
            contactCode: organization.staffInviteCode
        };

        writeStorage(STORAGE_KEYS.accounts, [...getAccounts(), account]);
        saveSession(account);
        redirectForRole('portaria');
    } catch (error) {
        handleAuthError(error);
    }
}

async function registerResident(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = normalizeEmail(form.elements.email.value);

    try {
        const organization = await resolveOrganizationByCode(form.elements.inviteCode.value, 'residentInviteCode');
        if (!organization) {
            showAuthFeedback('Código inválido. Use o código de 5 caracteres da seção “Moradores” na Portaria (começa com M); o número da unidade vai no campo separado.', 'error');
            return;
        }
        if (hasAccount(email, 'morador')) {
            showAuthFeedback('Este e-mail já possui uma conta de morador.', 'error');
            return;
        }

        const credentials = await createPasswordCredentials(form.elements.password.value);
        const account = {
            ...credentials,
            id: generateId('USER'),
            role: 'morador',
            orgId: organization.id,
            name: form.elements.name.value.trim(),
            unit: form.elements.unit.value.trim(),
            email,
            contactCode: organization.residentInviteCode
        };

        writeStorage(STORAGE_KEYS.accounts, [...getAccounts(), account]);
        saveSession(account);
        redirectForRole('morador');
    } catch (error) {
        handleAuthError(error);
    }
}

async function registerVisitor(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = normalizeEmail(form.elements.email.value);
    const passCode = form.elements.passCode.value.trim().toUpperCase();

    try {
        const pass = readStorage(STORAGE_KEYS.passes).find(item =>
            item.id.toUpperCase() === passCode && item.status === 'ativo'
        );
        if (!pass || !pass.condoId) {
            showAuthFeedback('Passe inválido, expirado ou já utilizado. Informe os 5 caracteres do passe (começa com V) enviados pelo morador.', 'error');
            return;
        }
        if (getAccounts().some(account => account.role === 'visitante' && account.passId === pass.id)) {
            showAuthFeedback('Este passe já está vinculado a uma conta de visitante.', 'error');
            return;
        }
        if (hasAccount(email, 'visitante')) {
            showAuthFeedback('Este e-mail já possui uma conta de visitante.', 'error');
            return;
        }

        const credentials = await createPasswordCredentials(form.elements.password.value);
        const account = {
            ...credentials,
            id: generateId('USER'),
            role: 'visitante',
            orgId: pass.condoId,
            name: pass.name,
            email,
            passId: pass.id
        };

        writeStorage(STORAGE_KEYS.accounts, [...getAccounts(), account]);
        saveSession(account);
        redirectForRole('visitante');
    } catch (error) {
        handleAuthError(error);
    }
}

function logout() {
    localStorage.removeItem(STORAGE_KEYS.session);
    window.location.href = 'index.html';
}

function getPasses() {
    const session = getCurrentSession();
    if (!session || !session.orgId) return [];

    const passes = readStorage(STORAGE_KEYS.passes);
    const migratedPasses = passes.map(pass => pass.status === 'usado'
        ? { ...pass, status: 'dentro' }
        : pass);

    if (migratedPasses.some((pass, index) => pass !== passes[index])) {
        writeStorage(STORAGE_KEYS.passes, migratedPasses);
    }

    return migratedPasses.filter(pass => pass.condoId === session.orgId);
}

function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
}

function handleCreatePass(event) {
    event.preventDefault();
    const session = getCurrentSession();
    if (!session || session.role !== 'morador') return;

    const passes = readStorage(STORAGE_KEYS.passes);
    const form = event.currentTarget;
    const pass = {
        id: generateAccessCode('V', getAllAccessCodes()),
        condoId: session.orgId,
        residentId: session.userId,
        residentName: session.name,
        residentUnit: session.unit,
        name: document.getElementById('visitor-name').value.trim(),
        doc: document.getElementById('visitor-doc').value.trim() || 'Não Informado',
        plate: document.getElementById('visitor-plate').value.trim().toUpperCase() || 'N/A',
        status: 'ativo',
        createdAt: new Date().toISOString()
    };

    writeStorage(STORAGE_KEYS.passes, [pass, ...passes]);
    form.reset();
    closeNewPassModal();
    renderPasses();
}

function openNewPassModal() {
    const modal = document.getElementById('pass-modal');
    if (modal) modal.classList.remove('hidden');
}

function closeNewPassModal() {
    const modal = document.getElementById('pass-modal');
    if (modal) modal.classList.add('hidden');
}

function renderPasses() {
    const container = document.getElementById('passes-list');
    if (!container) return;

    const passes = getPasses().filter(pass => pass.status === 'ativo');
    const activeCount = document.getElementById('active-count');
    if (activeCount) activeCount.textContent = passes.length;

    if (passes.length === 0) {
        container.innerHTML = '<p class="text-xs text-slate-500 text-center py-4">Nenhum passe ativo.</p>';
        return;
    }

    container.innerHTML = passes.map(pass => `
        <div class="access-row bg-slate-950 border border-slate-800 rounded-xl p-3 flex justify-between items-center text-xs">
            <div>
                <p class="font-bold text-white">${escapeHTML(pass.name)} <span class="font-mono text-indigo-400">(${escapeHTML(pass.id)})</span></p>
                <p class="text-[10px] text-slate-400">Doc: ${escapeHTML(pass.doc)} | Placa: ${escapeHTML(pass.plate)}</p>
            </div>
            <button type="button" onclick="revokePass('${escapeHTML(pass.id)}')" class="access-row-button text-rose-400 hover:text-rose-300 text-[11px]">Revogar</button>
        </div>
    `).join('');
}

function revokePass(id) {
    const session = getCurrentSession();
    const passes = readStorage(STORAGE_KEYS.passes).map(pass =>
        pass.id === id && session && pass.condoId === session.orgId
            ? { ...pass, status: 'revogado' }
            : pass
    );
    writeStorage(STORAGE_KEYS.passes, passes);
    renderPasses();
}

function renderPortaria() {
    const pendingContainer = document.getElementById('portaria-pendentes');
    const insideContainer = document.getElementById('portaria-dentro');
    const exitsContainer = document.getElementById('portaria-saidas');
    if (!pendingContainer || !insideContainer || !exitsContainer) return;

    const passes = getPasses();
    const pendingPasses = passes.filter(pass => pass.status === 'ativo');
    const insidePasses = passes.filter(pass => pass.status === 'dentro');
    const recentExits = passes
        .filter(pass => pass.status === 'saiu')
        .sort((first, second) => new Date(second.exitedAt) - new Date(first.exitedAt))
        .slice(0, 5);

    pendingContainer.innerHTML = pendingPasses.length
        ? pendingPasses.map(pass => `
            <div class="access-row bg-slate-950 border border-slate-800 rounded-xl p-3 flex justify-between items-center text-xs">
                <div>
                    <p class="font-bold text-white">${escapeHTML(pass.name)} <span class="font-mono text-emerald-400">(${escapeHTML(pass.id)})</span></p>
                    <p class="text-[10px] text-slate-400">Doc: ${escapeHTML(pass.doc)} | Placa: ${escapeHTML(pass.plate)} | ${escapeHTML(pass.residentUnit || 'Unidade não informada')}</p>
                </div>
                <button type="button" onclick="allowEntry('${escapeHTML(pass.id)}')" class="access-row-button px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-bold transition">Registrar entrada</button>
            </div>
        `).join('')
        : '<p class="text-xs text-slate-500 text-center py-4">Nenhuma autorização pendente.</p>';

    insideContainer.innerHTML = insidePasses.length
        ? insidePasses.map(pass => `
            <div class="access-row bg-slate-950 border border-slate-800 rounded-xl p-3 flex justify-between items-center text-xs">
                <div>
                    <p class="font-bold text-white">${escapeHTML(pass.name)} <span class="font-mono text-indigo-400">(${escapeHTML(pass.id)})</span></p>
                    <p class="text-[10px] text-slate-400">Unidade: ${escapeHTML(pass.residentUnit || 'Não informada')}${pass.enteredAt ? ` | Entrada: ${escapeHTML(formatTimestamp(pass.enteredAt))}` : ''}</p>
                </div>
                <button type="button" onclick="allowExit('${escapeHTML(pass.id)}')" class="access-row-button px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg font-bold transition">Registrar saída</button>
            </div>
        `).join('')
        : '<p class="text-xs text-slate-500 text-center py-4">Nenhuma pessoa registrada no condomínio.</p>';

    exitsContainer.innerHTML = recentExits.length
        ? recentExits.map(pass => `
            <div class="access-row bg-slate-950 border border-slate-800 rounded-xl p-3 flex justify-between items-center text-xs">
                <div>
                    <p class="font-bold text-white">${escapeHTML(pass.name)} <span class="font-mono text-slate-400">(${escapeHTML(pass.id)})</span></p>
                    <p class="text-[10px] text-slate-400">Unidade: ${escapeHTML(pass.residentUnit || 'Não informada')}</p>
                </div>
                <time class="text-[10px] text-slate-400">${escapeHTML(formatTimestamp(pass.exitedAt))}</time>
            </div>
        `).join('')
        : '<p class="text-xs text-slate-500 text-center py-4">Nenhuma saída registrada.</p>';
}

function allowEntry(id) {
    const session = getCurrentSession();
    const passes = readStorage(STORAGE_KEYS.passes).map(pass =>
        pass.id === id && session && pass.condoId === session.orgId && pass.status === 'ativo'
            ? { ...pass, status: 'dentro', enteredAt: new Date().toISOString() }
            : pass
    );
    writeStorage(STORAGE_KEYS.passes, passes);
    renderPortaria();
}

function allowExit(id) {
    const session = getCurrentSession();
    const passes = readStorage(STORAGE_KEYS.passes).map(pass =>
        pass.id === id && session && pass.condoId === session.orgId && pass.status === 'dentro'
            ? { ...pass, status: 'saiu', exitedAt: new Date().toISOString() }
            : pass
    );
    writeStorage(STORAGE_KEYS.passes, passes);
    renderPortaria();
}

function formatTimestamp(timestamp) {
    const date = new Date(timestamp);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('pt-BR');
}

function renderVisitorPass() {
    const session = getCurrentSession();
    const account = getAccounts().find(item => item.id === session.userId);
    const organization = getOrganization(session.orgId);
    const pass = readStorage(STORAGE_KEYS.passes).find(item =>
        account && item.id === account.passId && item.condoId === session.orgId
    );
    const nameElement = document.getElementById('visitor-name');
    const organizationElement = document.getElementById('visitor-org');
    const passContainer = document.getElementById('visitor-pass');

    if (nameElement) nameElement.textContent = session.name;
    if (organizationElement) organizationElement.textContent = organization ? organization.name : '';
    if (!passContainer) return;

    if (!pass) {
        passContainer.textContent = 'Este passe não está mais disponível. Fale com o morador que enviou o convite.';
        return;
    }

    const statusLabels = {
        ativo: 'Aguardando liberação na portaria',
        dentro: 'Entrada registrada - você está no condomínio',
        saiu: 'Saída registrada',
        revogado: 'Passe revogado'
    };
    passContainer.innerHTML = `
        <div class="rounded-2xl border border-slate-700 bg-slate-950 p-4 space-y-2 text-sm">
            <p class="text-slate-300">Visitante: <strong class="text-white">${escapeHTML(pass.name)}</strong></p>
            <p class="text-slate-300">Morador: <strong class="text-white">${escapeHTML(pass.residentName || 'Não informado')}</strong></p>
            <p class="text-slate-300">Unidade: <strong class="text-white">${escapeHTML(pass.residentUnit || 'Não informada')}</strong></p>
            <p class="text-slate-300">Documento: <strong class="text-white">${escapeHTML(pass.doc)}</strong></p>
            <p class="text-slate-300">Placa: <strong class="text-white">${escapeHTML(pass.plate)}</strong></p>
            <p class="text-sky-300">${escapeHTML(statusLabels[pass.status] || 'Status indisponível')}</p>
        </div>
    `;

    const codeElement = document.getElementById('visitor-code');
    const qrContainer = document.getElementById('visitor-qr');
    if (codeElement) codeElement.textContent = pass.id;
    if (qrContainer) {
        qrContainer.replaceChildren();
        if (typeof QRCode !== 'undefined') {
            new QRCode(qrContainer, { text: pass.id, width: 180, height: 180 });
        } else {
            qrContainer.textContent = 'QR indisponível. Apresente o código do passe na portaria.';
        }
    }
}
