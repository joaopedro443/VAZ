const fs = require('fs');
const os = require('os');
const path = require('path');
const selfsigned = require('selfsigned');

const certificateDirectory = path.join(__dirname, '..', 'certs');
const certificatePath = path.join(certificateDirectory, 'server-cert.pem');
const privateKeyPath = path.join(certificateDirectory, 'server-key.pem');

if (fs.existsSync(certificatePath) || fs.existsSync(privateKeyPath)) {
    if (!process.argv.includes('--force')) {
        console.error('Já existe um certificado. Use --force apenas se quiser gerar outro e reinstalá-lo nos dispositivos.');
        process.exit(1);
    }
}

const addresses = new Set(['127.0.0.1']);
for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const network of interfaces || []) {
        if (network.family === 'IPv4' && !network.internal) addresses.add(network.address);
    }
}

const altNames = [
    { type: 2, value: 'localhost' },
    ...Array.from(addresses, ip => ({ type: 7, ip }))
];

const certificate = selfsigned.generate(
    [{ name: 'commonName', value: 'CondoPass Local' }],
    {
        days: 365,
        keySize: 2048,
        extensions: [
            { name: 'basicConstraints', cA: true },
            { name: 'keyUsage', keyCertSign: true, digitalSignature: true, keyEncipherment: true },
            { name: 'subjectAltName', altNames }
        ]
    }
);

fs.mkdirSync(certificateDirectory, { recursive: true });
fs.writeFileSync(certificatePath, certificate.cert, { mode: 0o644 });
fs.writeFileSync(privateKeyPath, certificate.private, { mode: 0o600 });
console.log(`Certificado criado: ${certificatePath}`);
console.log(`IPs incluídos no certificado: ${Array.from(addresses).join(', ')}`);
console.log('Instale o arquivo server-cert.pem como certificado confiável em cada aparelho antes de usar o microfone.');
