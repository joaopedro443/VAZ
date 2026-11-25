const CONTACT_SESSION_KEY = 'condo_session';
const MAX_VISIBLE_MESSAGES = 300;

let contactSocket = null;
let contactSession = null;
let contactReady = false;
let selectedResidentId = '';
let conversations = [];
let currentMessages = [];
let incomingCalls = [];
let activeCallId = '';
let isAcquiringCall = false;
let peerConnection = null;
let localAudioStream = null;
let pendingIceCandidates = [];
let reconnectDelay = 1000;
let reconnectTimer = null;
let shouldReconnect = true;

window.addEventListener('DOMContentLoaded', initializeContact);

function initializeContact() {
    if (!document.getElementById('contact-widget')) return;

    try {
        contactSession = JSON.parse(localStorage.getItem(CONTACT_SESSION_KEY) || 'null');
    } catch (error) {
        showContactStatus('Não foi possível ler os dados da sessão.');
        return;
    }

    if (!contactSession || !['morador', 'portaria'].includes(contactSession.role)) {
        showContactStatus('Sessão inválida. Saia e entre novamente.');
        return;
    }

    if (!contactSession.contactCode) {
        try {
            const organizations = JSON.parse(localStorage.getItem('condo_organizations') || '[]');
            const organization = organizations.find(item => item.id === contactSession.orgId);
            contactSession.contactCode = contactSession.role === 'portaria'
                ? organization && organization.staffInviteCode
                : organization && organization.residentInviteCode;
            if (contactSession.contactCode) {
                localStorage.setItem(CONTACT_SESSION_KEY, JSON.stringify(contactSession));
            }
        } catch (error) {
            showContactStatus('Não foi possível recuperar o código de comunicação.');
            return;
        }
    }

    if (!contactSession.userId || !contactSession.orgId || !contactSession.contactCode) {
        showContactStatus('Os dados de comunicação estão incompletos. Saia e entre novamente.');
        return;
    }

    if (contactSession.role === 'morador') {
        selectedResidentId = contactSession.userId;
    }

    document.getElementById('contact-message-form').addEventListener('submit', handleMessageSubmit);
    document.getElementById('contact-end-call').addEventListener('click', () => endCall('ended'));
    const callButton = document.getElementById('contact-call-button');
    if (callButton) callButton.addEventListener('click', startResidentCall);

    const conversationsElement = document.getElementById('contact-conversations');
    if (conversationsElement) conversationsElement.addEventListener('click', handleConversationSelect);
    document.getElementById('contact-incoming-calls').addEventListener('click', handleIncomingCallAction);

    updateControls();
    Promise.resolve(window.condoOrganizationSync)
        .then(connectContactSocket)
        .catch(error => {
            showContactStatus(error.apiUnavailable
                ? 'Cadastro local ativo neste aparelho. Chat e chamadas entre dispositivos precisam do servidor.'
                : error.message || 'Falha ao sincronizar o condomínio.');
        });
}

function showContactStatus(message) {
    const status = document.getElementById('contact-status');
    if (status) status.textContent = message;
}

function showCallStatus(message) {
    const status = document.getElementById('contact-call-status');
    if (status) {
        status.textContent = message;
        status.classList.remove('hidden');
    }
}

function updateControls() {
    const sendButton = document.getElementById('contact-send-button');
    if (sendButton) sendButton.disabled = !contactReady || (
        contactSession && contactSession.role === 'portaria' && !selectedResidentId
    );

    const callButton = document.getElementById('contact-call-button');
    if (callButton) callButton.disabled = !contactReady || Boolean(activeCallId) || isAcquiringCall;

    const endCallButton = document.getElementById('contact-end-call');
    if (endCallButton) endCallButton.classList.toggle('hidden', !activeCallId);
}

function connectContactSocket() {
    if (!shouldReconnect) return;
    if (!['http:', 'https:'].includes(window.location.protocol) || !window.location.host) {
        showContactStatus('Cadastro local ativo neste aparelho. Chat e chamadas entre dispositivos precisam do servidor.');
        return;
    }
    if (contactSession.role === 'portaria' && !contactSession.contactCode) {
        showContactStatus('Código de comunicação ausente. Saia e entre novamente.');
        return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const address = `${protocol}//${window.location.host}/ws/contact`;
    showContactStatus('Conectando à portaria...');

    try {
        contactSocket = new WebSocket(address);
    } catch (error) {
        showContactStatus('Não foi possível abrir o canal de comunicação.');
        scheduleReconnect();
        return;
    }

    contactSocket.addEventListener('open', () => {
        reconnectDelay = 1000;
        contactSocket.send(JSON.stringify({
            type: 'auth',
            role: contactSession.role,
            organizationId: contactSession.orgId,
            userId: contactSession.userId,
            name: contactSession.name,
            unit: contactSession.unit || '',
            contactCode: contactSession.contactCode
        }));
    });

    contactSocket.addEventListener('message', event => {
        let payload;
        try {
            payload = JSON.parse(event.data);
        } catch (error) {
            showContactStatus('O servidor enviou uma resposta inválida.');
            return;
        }
        handleContactEvent(payload);
    });

    contactSocket.addEventListener('close', event => {
        contactReady = false;
        updateControls();
        releaseCallResources();
        if (event.code === 4003) {
            shouldReconnect = false;
            showContactStatus('Código ou perfil de comunicação inválido. Entre novamente.');
            return;
        }
        showContactStatus('Acesso local disponível. Tentando reconectar ao servidor de comunicação...');
        scheduleReconnect();
    });

    contactSocket.addEventListener('error', () => {
        showContactStatus('Acesso local disponível. Chat e chamadas entre dispositivos precisam do servidor ativo.');
    });
}

function scheduleReconnect() {
    if (!shouldReconnect || reconnectTimer) return;
    reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connectContactSocket();
    }, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 10000);
}

function sendContactEvent(payload) {
    if (!contactSocket || contactSocket.readyState !== WebSocket.OPEN) {
        showContactStatus('Sem conexão com o servidor.');
        return false;
    }
    contactSocket.send(JSON.stringify(payload));
    return true;
}

function handleContactEvent(payload) {
    if (payload.type === 'ready') {
        contactReady = true;
        showContactStatus('Conectado à comunicação do condomínio.');
        updateControls();
        return;
    }
    if (payload.type === 'error') {
        showContactStatus(payload.message || 'O servidor recusou a solicitação.');
        if (activeCallId && /ligação|chamada/i.test(payload.message || '')) {
            endCall('ended', false);
        } else if (localAudioStream) {
            releaseCallResources();
            updateControls();
        }
        return;
    }
    if (payload.type === 'chat:history') {
        if (payload.residentId === selectedResidentId) {
            currentMessages = payload.messages || [];
            renderMessages();
        }
        return;
    }
    if (payload.type === 'chat:message') {
        addChatMessage(payload.message);
        return;
    }
    if (payload.type === 'chat:conversations') {
        conversations = payload.conversations || [];
        renderConversations();
        return;
    }
    if (payload.type === 'call:incoming') {
        incomingCalls = [...incomingCalls.filter(call => call.callId !== payload.callId), payload];
        renderIncomingCalls();
        return;
    }
    if (payload.type === 'call:queued') {
        isAcquiringCall = false;
        activeCallId = payload.callId;
        showCallStatus('Chamando a portaria...');
        updateControls();
        return;
    }
    if (payload.type === 'call:accepted') {
        activeCallId = payload.callId;
        showCallStatus(`Ligação atendida por ${payload.operatorName}. Conectando o áudio...`);
        updateControls();
        createCallOffer().catch(handleCallError);
        return;
    }
    if (payload.type === 'call:claimed') {
        incomingCalls = incomingCalls.filter(call => call.callId !== payload.callId);
        renderIncomingCalls();
        return;
    }
    if (payload.type === 'call:offer') {
        receiveCallOffer(payload).catch(handleCallError);
        return;
    }
    if (payload.type === 'call:answer') {
        receiveCallAnswer(payload).catch(handleCallError);
        return;
    }
    if (payload.type === 'call:ice') {
        receiveIceCandidate(payload).catch(handleCallError);
        return;
    }
    if (payload.type === 'call:ended') {
        const reason = {
            declined: 'A portaria não pôde atender a ligação.',
            timeout: 'Ninguém atendeu à ligação.',
            disconnected: 'A outra pessoa se desconectou.',
            ended: 'Ligação encerrada.'
        }[payload.reason] || 'Ligação encerrada.';
        showCallStatus(reason);
        endCall(payload.reason, false);
    }
}

function handleMessageSubmit(event) {
    event.preventDefault();
    const input = document.getElementById('contact-message-text');
    const text = input.value.trim();
    if (!text || !selectedResidentId) return;

    const sent = sendContactEvent({
        type: 'chat:send',
        text,
        residentId: contactSession.role === 'portaria' ? selectedResidentId : undefined
    });
    if (sent) input.value = '';
}

function handleConversationSelect(event) {
    const button = event.target.closest('[data-resident-id]');
    if (!button) return;
    selectedResidentId = button.dataset.residentId;
    currentMessages = [];
    renderConversations();
    renderMessages();
    updateControls();
    sendContactEvent({ type: 'chat:select', residentId: selectedResidentId });
}

function addChatMessage(message) {
    if (contactSession.role === 'morador' || message.residentId === selectedResidentId) {
        if (!currentMessages.some(item => item.id === message.id)) {
            currentMessages.push(message);
            if (currentMessages.length > MAX_VISIBLE_MESSAGES) currentMessages.shift();
            renderMessages();
        }
    }

    if (contactSession.role === 'portaria') {
        conversations = [
            {
                residentId: message.residentId,
                residentName: message.residentName,
                residentUnit: message.residentUnit,
                lastMessage: message.text,
                lastMessageAt: message.createdAt
            },
            ...conversations.filter(item => item.residentId !== message.residentId)
        ];
        renderConversations();
    }
}

function renderMessages() {
    const container = document.getElementById('contact-messages');
    if (!container) return;
    container.replaceChildren();

    if (!currentMessages.length) {
        const empty = document.createElement('p');
        empty.className = 'text-center text-xs text-slate-500';
        empty.textContent = contactSession.role === 'morador'
            ? 'Envie uma mensagem para iniciar a conversa com a portaria.'
            : 'Ainda não há mensagens nesta conversa.';
        container.append(empty);
        return;
    }

    currentMessages.forEach(message => {
        const row = document.createElement('div');
        row.className = message.senderRole === contactSession.role
            ? 'ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-indigo-700/70 px-3 py-2'
            : 'mr-auto max-w-[85%] rounded-2xl rounded-bl-sm bg-slate-800 px-3 py-2';

        const sender = document.createElement('p');
        sender.className = 'mb-1 text-[10px] font-semibold text-slate-300';
        sender.textContent = `${message.senderName} · ${formatMessageTime(message.createdAt)}`;
        const text = document.createElement('p');
        text.className = 'whitespace-pre-wrap break-words text-xs text-white';
        text.textContent = message.text;
        row.append(sender, text);
        container.append(row);
    });
    container.scrollTop = container.scrollHeight;
}

function renderConversations() {
    const container = document.getElementById('contact-conversations');
    if (!container) return;
    container.replaceChildren();

    if (!conversations.length) {
        const empty = document.createElement('p');
        empty.className = 'rounded-xl border border-slate-800 p-3 text-xs text-slate-500';
        empty.textContent = 'As conversas iniciadas pelos moradores aparecerão aqui.';
        container.append(empty);
        return;
    }

    conversations.forEach(conversation => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.residentId = conversation.residentId;
        button.className = selectedResidentId === conversation.residentId
            ? 'min-h-16 rounded-xl border border-indigo-500 bg-indigo-950/60 p-3 text-left'
            : 'min-h-16 rounded-xl border border-slate-800 bg-slate-950/50 p-3 text-left hover:border-slate-600';
        const name = document.createElement('span');
        name.className = 'block text-xs font-bold text-white';
        name.textContent = conversation.residentUnit
            ? `${conversation.residentName} · ${conversation.residentUnit}`
            : conversation.residentName;
        const preview = document.createElement('span');
        preview.className = 'mt-1 block truncate text-[11px] text-slate-400';
        preview.textContent = conversation.lastMessage;
        button.append(name, preview);
        container.append(button);
    });
}

function renderIncomingCalls() {
    const container = document.getElementById('contact-incoming-calls');
    if (!container) return;
    container.replaceChildren();

    incomingCalls.forEach(call => {
        const panel = document.createElement('div');
        panel.className = 'flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-700/60 bg-emerald-950/40 p-3';
        const details = document.createElement('p');
        details.className = 'text-xs text-white';
        details.textContent = `Ligação de ${call.residentName}${call.residentUnit ? ` · ${call.residentUnit}` : ''}`;

        const actions = document.createElement('div');
        actions.className = 'flex gap-2';
        const accept = document.createElement('button');
        accept.type = 'button';
        accept.dataset.callAction = 'accept';
        accept.dataset.callId = call.callId;
        accept.className = 'min-h-11 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white';
        accept.textContent = 'Atender';
        const decline = document.createElement('button');
        decline.type = 'button';
        decline.dataset.callAction = 'decline';
        decline.dataset.callId = call.callId;
        decline.className = 'min-h-11 rounded-lg bg-slate-700 px-3 py-2 text-xs font-bold text-white';
        decline.textContent = 'Recusar';
        actions.append(accept, decline);
        panel.append(details, actions);
        container.append(panel);
    });
}

function handleIncomingCallAction(event) {
    const button = event.target.closest('[data-call-action]');
    if (!button) return;
    const callId = button.dataset.callId;
    incomingCalls = incomingCalls.filter(call => call.callId !== callId);
    renderIncomingCalls();

    if (button.dataset.callAction === 'decline') {
        sendContactEvent({ type: 'call:decline', callId });
        return;
    }
    acceptCall(callId).catch(handleCallError);
}

async function startResidentCall() {
    if (isAcquiringCall || activeCallId) return;
    isAcquiringCall = true;
    updateControls();
    try {
        await acquireMicrophone();
        if (!sendContactEvent({ type: 'call:request' })) {
            releaseCallResources();
            updateControls();
            return;
        }
        showCallStatus('Solicitando ligação à portaria...');
    } catch (error) {
        handleCallError(error);
    }
}

async function acceptCall(callId) {
    await acquireMicrophone();
    activeCallId = callId;
    pendingIceCandidates = [];
    createPeerConnection();
    if (!sendContactEvent({ type: 'call:accept', callId })) {
        releaseCallResources();
        updateControls();
        return;
    }
    showCallStatus('Ligação atendida. Conectando o áudio...');
    updateControls();
}

async function acquireMicrophone() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Este navegador não permite acessar o microfone. Abra o CondoPass por HTTPS confiável.');
    }
    localAudioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
}

function createPeerConnection() {
    if (!window.RTCPeerConnection) {
        throw new Error('Este navegador não oferece suporte a chamadas de áudio WebRTC.');
    }
    peerConnection = new RTCPeerConnection({ iceServers: [] });
    localAudioStream.getAudioTracks().forEach(track => peerConnection.addTrack(track, localAudioStream));
    peerConnection.addEventListener('icecandidate', event => {
        if (event.candidate && activeCallId) {
            sendContactEvent({
                type: 'call:ice',
                callId: activeCallId,
                candidate: event.candidate
            });
        }
    });
    peerConnection.addEventListener('track', event => {
        const audio = document.getElementById('contact-audio');
        if (audio) audio.srcObject = event.streams[0];
    });
    peerConnection.addEventListener('connectionstatechange', () => {
        if (!peerConnection || !activeCallId) return;
        if (peerConnection.connectionState === 'connected') {
            showCallStatus('Ligação de áudio em andamento.');
        } else if (peerConnection.connectionState === 'failed') {
            handleCallError(new Error('Não foi possível estabelecer o áudio nesta rede.'));
        }
    });
}

async function createCallOffer() {
    if (!peerConnection) createPeerConnection();
    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);
    sendContactEvent({
        type: 'call:offer',
        callId: activeCallId,
        description: peerConnection.localDescription
    });
}

async function receiveCallOffer(payload) {
    if (!peerConnection) {
        throw new Error('A ligação não foi preparada. Encerre e tente novamente.');
    }
    await peerConnection.setRemoteDescription(payload.description);
    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);
    sendContactEvent({
        type: 'call:answer',
        callId: payload.callId,
        description: peerConnection.localDescription
    });
    await applyPendingIceCandidates();
}

async function receiveCallAnswer(payload) {
    if (!peerConnection) return;
    await peerConnection.setRemoteDescription(payload.description);
    await applyPendingIceCandidates();
}

async function receiveIceCandidate(payload) {
    if (!payload.candidate || !peerConnection) return;
    if (!peerConnection.remoteDescription) {
        pendingIceCandidates.push(payload.candidate);
        return;
    }
    await peerConnection.addIceCandidate(payload.candidate);
}

async function applyPendingIceCandidates() {
    const candidates = pendingIceCandidates;
    pendingIceCandidates = [];
    for (const candidate of candidates) {
        await peerConnection.addIceCandidate(candidate);
    }
}

function handleCallError(error) {
    showCallStatus(error.message || 'Falha ao iniciar a ligação.');
    if (activeCallId) sendContactEvent({ type: 'call:end', callId: activeCallId });
    releaseCallResources();
    updateControls();
}

function endCall(reason, notifyServer = true) {
    if (notifyServer && activeCallId) {
        sendContactEvent({ type: 'call:end', callId: activeCallId });
    }
    releaseCallResources();
    updateControls();
    if (reason === 'ended') showCallStatus('Ligação encerrada.');
}

function releaseCallResources() {
    if (peerConnection) {
        peerConnection.close();
        peerConnection = null;
    }
    if (localAudioStream) {
        localAudioStream.getTracks().forEach(track => track.stop());
        localAudioStream = null;
    }
    const audio = document.getElementById('contact-audio');
    if (audio) audio.srcObject = null;
    activeCallId = '';
    isAcquiringCall = false;
    pendingIceCandidates = [];
}

function formatMessageTime(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? ''
        : date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}
