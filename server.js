const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { WebSocket, WebSocketServer } = require('ws');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 4173;
const DATA_DIRECTORY = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIRECTORY, 'condopass.json');
const CERTIFICATE_FILE = path.join(ROOT, 'certs', 'server-cert.pem');
const PRIVATE_KEY_FILE = path.join(ROOT, 'certs', 'server-key.pem');
const CODE_PATTERNS = {
    resident: /^M[2-9][A-HJ-NP-Z][2-9][A-HJ-NP-Z]$/,
    portaria: /^P[2-9][A-HJ-NP-Z][2-9][A-HJ-NP-Z]$/
};
const MAX_BODY_BYTES = 16 * 1024;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_STORED_MESSAGES = 5000;

fs.mkdirSync(DATA_DIRECTORY, { recursive: true });

function loadDatabase() {
    if (!fs.existsSync(DATA_FILE)) return { organizations: [], messages: [] };
    const database = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (!Array.isArray(database.organizations) || !Array.isArray(database.messages)) {
        throw new Error('O arquivo de dados do CondoPass tem um formato inválido.');
    }
    return database;
}

const database = loadDatabase();
const clients = new Set();
const activeCalls = new Map();

function saveDatabase() {
    const temporaryFile = `${DATA_FILE}.tmp`;
    fs.writeFileSync(temporaryFile, JSON.stringify(database, null, 2), 'utf8');
    fs.renameSync(temporaryFile, DATA_FILE);
}

function sendJson(response, status, value) {
    response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
    });
    response.end(JSON.stringify(value));
}

function readJsonBody(request) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let totalBytes = 0;

        request.on('data', chunk => {
            totalBytes += chunk.length;
            if (totalBytes > MAX_BODY_BYTES) {
                reject(new Error('A requisição excede o tamanho permitido.'));
                request.destroy();
                return;
            }
            chunks.push(chunk);
        });
        request.on('end', () => {
            if (totalBytes === 0) {
                resolve({});
                return;
            }
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            } catch (error) {
                reject(new Error('O corpo da requisição não contém JSON válido.'));
            }
        });
        request.on('error', reject);
    });
}

function getOrganizationByCode(role, code) {
    if (role === 'morador') {
        return database.organizations.find(item => item.residentInviteCode === code);
    }
    if (role === 'portaria') {
        return database.organizations.find(item => item.staffInviteCode === code);
    }
    return undefined;
}

function upsertOrganization(value) {
    if (
        typeof value.id !== 'string' ||
        typeof value.name !== 'string' ||
        !value.name.trim() ||
        value.name.length > 100 ||
        !CODE_PATTERNS.resident.test(value.residentInviteCode || '') ||
        !CODE_PATTERNS.portaria.test(value.staffInviteCode || '')
    ) {
        return { error: 'Dados do condomínio inválidos.' };
    }

    const conflictingOrganization = database.organizations.find(item =>
        item.id !== value.id &&
        (item.residentInviteCode === value.residentInviteCode || item.staffInviteCode === value.staffInviteCode)
    );
    if (conflictingOrganization) return { error: 'Um dos códigos já está vinculado a outro condomínio.' };

    const organization = {
        id: value.id,
        name: value.name.trim(),
        residentInviteCode: value.residentInviteCode,
        staffInviteCode: value.staffInviteCode
    };
    const existingIndex = database.organizations.findIndex(item => item.id === organization.id);
    if (existingIndex === -1) database.organizations.push(organization);
    else database.organizations[existingIndex] = organization;
    saveDatabase();
    return { organization };
}

async function handleApi(request, response, url) {
    if (request.method === 'GET' && url.pathname === '/api/health') {
        sendJson(response, 200, { status: 'ok' });
        return true;
    }

    if (request.method === 'GET' && url.pathname === '/api/organizations/by-code') {
        const role = url.searchParams.get('role');
        const code = (url.searchParams.get('code') || '').toUpperCase();
        const organization = getOrganizationByCode(role, code);
        if (!organization) {
            sendJson(response, 404, { error: 'Código de convite não encontrado.' });
            return true;
        }
        sendJson(response, 200, {
            id: organization.id,
            name: organization.name,
            contactCode: code
        });
        return true;
    }

    if (request.method === 'POST' && url.pathname === '/api/organizations') {
        try {
            const result = upsertOrganization(await readJsonBody(request));
            if (result.error) {
                sendJson(response, 400, { error: result.error });
                return true;
            }
            sendJson(response, 200, result.organization);
        } catch (error) {
            sendJson(response, 400, { error: error.message });
        }
        return true;
    }

    if (url.pathname.startsWith('/api/')) {
        sendJson(response, 404, { error: 'Rota da API não encontrada.' });
        return true;
    }

    return false;
}

function contentType(filePath) {
    const types = {
        '.html': 'text/html; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.svg': 'image/svg+xml'
    };
    return types[path.extname(filePath).toLowerCase()];
}

function isPublicFile(filePath) {
    const extension = path.extname(filePath).toLowerCase();
    if (extension === '.html') return path.dirname(filePath) === ROOT;
    if (extension === '.js') return path.dirname(filePath) === path.join(ROOT, 'js');
    if (extension === '.css') return path.dirname(filePath) === path.join(ROOT, 'css');
    if (extension === '.svg') return path.dirname(filePath) === path.join(ROOT, 'assets');
    return false;
}

function serveStaticFile(request, response, pathname) {
    let decodedPath;
    try {
        decodedPath = decodeURIComponent(pathname);
    } catch (error) {
        response.writeHead(400);
        response.end('Caminho inválido.');
        return;
    }

    const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const filePath = path.resolve(ROOT, relativePath);
    if (!filePath.startsWith(`${ROOT}${path.sep}`) || !isPublicFile(filePath)) {
        response.writeHead(404);
        response.end('Arquivo não encontrado.');
        return;
    }

    fs.readFile(filePath, (error, contents) => {
        if (error) {
            response.writeHead(error.code === 'ENOENT' ? 404 : 500);
            response.end(error.code === 'ENOENT' ? 'Arquivo não encontrado.' : 'Falha ao ler o arquivo.');
            return;
        }
        response.writeHead(200, {
            'Content-Type': contentType(filePath),
            'Cache-Control': 'no-store'
        });
        response.end(contents);
    });
}

async function handleHttpRequest(request, response) {
    const url = new URL(request.url, 'http://localhost');
    if (await handleApi(request, response, url)) return;
    if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405, { Allow: 'GET, HEAD' });
        response.end('Método não permitido.');
        return;
    }
    serveStaticFile(request, response, url.pathname);
}

const hasCertificate = fs.existsSync(CERTIFICATE_FILE);
const hasPrivateKey = fs.existsSync(PRIVATE_KEY_FILE);
if (hasCertificate !== hasPrivateKey) {
    throw new Error('O certificado e a chave TLS precisam existir juntos. Rode npm run setup:certificate novamente.');
}

const server = hasCertificate
    ? https.createServer({
        cert: fs.readFileSync(CERTIFICATE_FILE),
        key: fs.readFileSync(PRIVATE_KEY_FILE)
    }, handleHttpRequest)
    : http.createServer(handleHttpRequest);

const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname !== '/ws/contact') {
        socket.destroy();
        return;
    }
    webSocketServer.handleUpgrade(request, socket, head, client => {
        webSocketServer.emit('connection', client, request);
    });
});

function sendSocket(socket, value) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
}

function sendSocketError(socket, message) {
    sendSocket(socket, { type: 'error', message });
}

function getConversationHistory(organizationId, residentId) {
    return database.messages.filter(message =>
        message.organizationId === organizationId && message.residentId === residentId
    );
}

function getConversationList(organizationId) {
    const latestByResident = new Map();
    database.messages
        .filter(message => message.organizationId === organizationId)
        .forEach(message => {
            const previous = latestByResident.get(message.residentId);
            if (!previous || previous.createdAt < message.createdAt) {
                latestByResident.set(message.residentId, message);
            }
        });

    return Array.from(latestByResident.values())
        .map(message => ({
            residentId: message.residentId,
            residentName: message.residentName,
            residentUnit: message.residentUnit,
            lastMessage: message.text,
            lastMessageAt: message.createdAt
        }))
        .sort((first, second) => second.lastMessageAt.localeCompare(first.lastMessageAt));
}

function sendConversationList(organizationId) {
    const conversations = getConversationList(organizationId);
    for (const client of clients) {
        if (client.user && client.user.organizationId === organizationId && client.user.role === 'portaria') {
            sendSocket(client, { type: 'chat:conversations', conversations });
        }
    }
}

function finishCall(call, reason, notify = true) {
    clearTimeout(call.timeout);
    activeCalls.delete(call.id);
    if (!notify) return;
    sendSocket(call.residentSocket, { type: 'call:ended', callId: call.id, reason });
    if (call.operatorSocket) {
        sendSocket(call.operatorSocket, { type: 'call:ended', callId: call.id, reason });
    }
}

function handleChatMessage(socket, event) {
    const user = socket.user;
    const text = typeof event.text === 'string' ? event.text.trim() : '';
    if (!text || text.length > MAX_MESSAGE_LENGTH) {
        sendSocketError(socket, `A mensagem deve ter entre 1 e ${MAX_MESSAGE_LENGTH} caracteres.`);
        return;
    }

    const residentId = user.role === 'morador' ? user.userId : event.residentId;
    if (typeof residentId !== 'string' || residentId.length > 128) {
        sendSocketError(socket, 'Conversa inválida.');
        return;
    }
    if (user.role === 'portaria' && getConversationHistory(user.organizationId, residentId).length === 0) {
        sendSocketError(socket, 'O morador precisa iniciar a conversa antes de receber uma resposta.');
        return;
    }

    const previousMessage = getConversationHistory(user.organizationId, residentId).slice(-1)[0];
    const message = {
        id: crypto.randomUUID(),
        organizationId: user.organizationId,
        residentId,
        residentName: user.role === 'morador' ? user.name : previousMessage.residentName,
        residentUnit: user.role === 'morador' ? user.unit : previousMessage.residentUnit,
        senderId: user.userId,
        senderRole: user.role,
        senderName: user.name,
        text,
        createdAt: new Date().toISOString()
    };

    database.messages.push(message);
    if (database.messages.length > MAX_STORED_MESSAGES) {
        database.messages.splice(0, database.messages.length - MAX_STORED_MESSAGES);
    }
    saveDatabase();

    for (const client of clients) {
        if (!client.user || client.user.organizationId !== user.organizationId) continue;
        if (client.user.role === 'portaria' || client.user.userId === residentId) {
            sendSocket(client, { type: 'chat:message', message });
        }
    }
    sendConversationList(user.organizationId);
}

function handleCallRequest(socket) {
    const user = socket.user;
    if (user.role !== 'morador') {
        sendSocketError(socket, 'Somente moradores podem iniciar uma ligação para a portaria.');
        return;
    }

    const alreadyCalling = Array.from(activeCalls.values()).some(call =>
        call.residentSocket === socket
    );
    if (alreadyCalling) {
        sendSocketError(socket, 'Você já possui uma ligação em andamento.');
        return;
    }

    const operators = Array.from(clients).filter(client =>
        client.user &&
        client.user.role === 'portaria' &&
        client.user.organizationId === user.organizationId
    );
    if (operators.length === 0) {
        sendSocketError(socket, 'Nenhum operador da portaria está conectado no momento.');
        return;
    }

    const call = {
        id: crypto.randomUUID(),
        organizationId: user.organizationId,
        residentSocket: socket,
        operatorSocket: null
    };
    call.timeout = setTimeout(() => finishCall(call, 'timeout'), 90000);
    activeCalls.set(call.id, call);

    for (const operator of operators) {
        sendSocket(operator, {
            type: 'call:incoming',
            callId: call.id,
            residentId: user.userId,
            residentName: user.name,
            residentUnit: user.unit
        });
    }
    sendSocket(socket, { type: 'call:queued', callId: call.id });
}

function handleCallAccept(socket, event) {
    const call = activeCalls.get(event.callId);
    if (
        socket.user.role !== 'portaria' ||
        !call ||
        call.organizationId !== socket.user.organizationId ||
        call.operatorSocket
    ) {
        sendSocketError(socket, 'Essa ligação não está mais disponível para atendimento.');
        return;
    }

    call.operatorSocket = socket;
    sendSocket(call.residentSocket, {
        type: 'call:accepted',
        callId: call.id,
        operatorName: socket.user.name
    });
    for (const client of clients) {
        if (
            client !== socket &&
            client.user &&
            client.user.role === 'portaria' &&
            client.user.organizationId === call.organizationId
        ) {
            sendSocket(client, { type: 'call:claimed', callId: call.id });
        }
    }
}

function handleCallSignal(socket, event) {
    const call = activeCalls.get(event.callId);
    if (!call || call.organizationId !== socket.user.organizationId) {
        sendSocketError(socket, 'A ligação não está mais ativa.');
        return;
    }

    let recipient;
    if (socket === call.residentSocket && call.operatorSocket) {
        recipient = call.operatorSocket;
    } else if (socket === call.operatorSocket) {
        recipient = call.residentSocket;
    } else {
        sendSocketError(socket, 'Você não participa desta ligação.');
        return;
    }

    if (event.type === 'call:ice') {
        sendSocket(recipient, { type: event.type, callId: call.id, candidate: event.candidate });
        return;
    }
    sendSocket(recipient, { type: event.type, callId: call.id, description: event.description });
}

function handleSocketEvent(socket, event) {
    if (event.type === 'chat:send') {
        handleChatMessage(socket, event);
        return;
    }
    if (event.type === 'call:request') {
        handleCallRequest(socket);
        return;
    }
    if (event.type === 'call:accept') {
        handleCallAccept(socket, event);
        return;
    }
    if (event.type === 'call:decline') {
        const call = activeCalls.get(event.callId);
        if (socket.user.role !== 'portaria' || !call || call.organizationId !== socket.user.organizationId) {
            sendSocketError(socket, 'Essa ligação não está mais disponível.');
            return;
        }
        finishCall(call, 'declined');
        return;
    }
    if (['call:offer', 'call:answer', 'call:ice'].includes(event.type)) {
        handleCallSignal(socket, event);
        return;
    }
    if (event.type === 'call:end') {
        const call = activeCalls.get(event.callId);
        if (call && (socket === call.residentSocket || socket === call.operatorSocket)) {
            finishCall(call, 'ended');
        }
        return;
    }
    if (event.type === 'chat:select' && socket.user.role === 'portaria') {
        const residentId = event.residentId;
        if (typeof residentId === 'string') {
            sendSocket(socket, {
                type: 'chat:history',
                residentId,
                messages: getConversationHistory(socket.user.organizationId, residentId)
            });
        }
        return;
    }
    sendSocketError(socket, 'Ação de comunicação não reconhecida.');
}

webSocketServer.on('connection', socket => {
    clients.add(socket);
    socket.isAuthenticated = false;
    const authTimeout = setTimeout(() => {
        if (!socket.isAuthenticated) socket.close(4001, 'Autenticação necessária');
    }, 10000);

    socket.on('message', rawData => {
        let event;
        try {
            event = JSON.parse(rawData.toString('utf8'));
        } catch (error) {
            sendSocketError(socket, 'A mensagem recebida não contém JSON válido.');
            return;
        }

        if (!socket.isAuthenticated) {
            if (event.type !== 'auth') {
                socket.close(4001, 'Autenticação necessária');
                return;
            }

            const code = typeof event.contactCode === 'string' ? event.contactCode.toUpperCase() : '';
            const role = event.role;
            const codePattern = role === 'morador' ? CODE_PATTERNS.resident :
                (role === 'portaria' ? CODE_PATTERNS.portaria : null);
            const organization = role && codePattern && codePattern.test(code)
                ? getOrganizationByCode(role, code)
                : undefined;
            if (
                !organization ||
                organization.id !== event.organizationId ||
                typeof event.userId !== 'string' ||
                !event.userId ||
                typeof event.name !== 'string' ||
                !event.name.trim() ||
                event.name.length > 100
            ) {
                sendSocketError(socket, 'Perfil ou código de acesso inválido para a comunicação.');
                socket.close(4003, 'Perfil inválido');
                return;
            }

            clearTimeout(authTimeout);
            socket.isAuthenticated = true;
            socket.user = {
                role,
                userId: event.userId,
                organizationId: organization.id,
                name: event.name.trim(),
                unit: typeof event.unit === 'string' ? event.unit.slice(0, 60) : ''
            };
            sendSocket(socket, { type: 'ready', role, name: socket.user.name });
            if (role === 'morador') {
                sendSocket(socket, {
                    type: 'chat:history',
                    residentId: socket.user.userId,
                    messages: getConversationHistory(organization.id, socket.user.userId)
                });
            } else {
                sendSocket(socket, {
                    type: 'chat:conversations',
                    conversations: getConversationList(organization.id)
                });
            }
            return;
        }

        handleSocketEvent(socket, event);
    });

    socket.on('close', () => {
        clearTimeout(authTimeout);
        clients.delete(socket);
        for (const call of activeCalls.values()) {
            if (call.residentSocket === socket || call.operatorSocket === socket) {
                finishCall(call, 'disconnected');
            }
        }
    });

    socket.on('error', error => {
        console.error('Erro no canal de comunicação:', error.message);
    });
});

server.on('error', error => {
    console.error('Falha ao iniciar o servidor CondoPass:', error.message);
    process.exitCode = 1;
});

server.listen(PORT, '0.0.0.0', () => {
    const protocol = hasCertificate ? 'https' : 'http';
    console.log(`CondoPass disponível em ${protocol}://localhost:${PORT}`);
    for (const interfaces of Object.values(os.networkInterfaces())) {
        for (const network of interfaces || []) {
            if (network.family === 'IPv4' && !network.internal) {
                console.log(`Acesso na rede Wi-Fi: ${protocol}://${network.address}:${PORT}`);
            }
        }
    }
    if (!hasCertificate) {
        console.log('Sem certificado TLS: chat disponível, mas chamadas de áudio exigem HTTPS em celulares.');
    }
});
