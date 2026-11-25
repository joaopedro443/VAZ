# CondoPass

## Cadastro simples neste aparelho

Abra `index.html` no navegador (ou use a extensão Live Server) e cadastre condomínio, portaria, morador e visitante sem iniciar um servidor. Contas, convites e acessos ficam salvos no armazenamento local do navegador.

Esse modo é local: os dados não são compartilhados entre aparelhos, e chat/ligação entre dispositivos ficam indisponíveis.

## Ativar chat e chamadas entre aparelhos

Para compartilhar cadastros e usar a comunicação em tempo real, o servidor precisa estar ativo **antes** do cadastro. No PowerShell, entre nesta pasta (`VAZ`) e execute:

```powershell
npm.cmd install
if (-not (Test-Path 'certs\server-cert.pem') -or -not (Test-Path 'certs\server-key.pem')) {
    npm.cmd run setup:certificate -- --force
}
npm.cmd start
```

Abra o endereço HTTPS mostrado pelo servidor em todos os aparelhos da mesma rede Wi-Fi. Nesse modo, não abra `index.html` por `file://` nem use o Live Server; faça o cadastro pelo endereço HTTPS do servidor. Permita o Node.js no Firewall do Windows, se solicitado.

O morador inicia a ligação pelo painel; um operador conectado pode atendê-la. Chamadas usam o microfone e precisam de certificado confiável em cada aparelho. Copie `certs/server-cert.pem` para cada celular/computador e instale-o como certificado confiável. Se o IP do computador mudar, gere outro com `npm.cmd run setup:certificate -- --force` e reinstale-o.

O servidor guarda códigos de condomínio e mensagens em `data/condopass.json`. Esses dados e certificados são locais e não devem ser publicados. Esta versão é um protótipo para rede local; uso público exige hospedagem HTTPS confiável e autenticação validada no servidor.
