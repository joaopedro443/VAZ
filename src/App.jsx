import { useCallback, useEffect, useRef, useState } from 'react';
import { Building2, House, LogOut, Phone, Plus, ShieldCheck, TicketCheck, X } from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import { supabase } from './lib/supabase.js';

const paths = { portaria: '/auth/portaria', morador: '/auth/morador', visitante: '/auth/visitante' };
const dashboards = { portaria: '/gate', morador: '/resident', visitante: '/visitor' };
const statusNames = { ativo: 'Aguardando liberação na portaria', dentro: 'Entrada registrada', saiu: 'Saída registrada', revogado: 'Passe revogado' };
const themes = {
  emerald: { card: 'border-emerald-700/50 hover:border-emerald-500', icon: 'text-emerald-400', selected: 'bg-emerald-600', tint: 'bg-emerald-600/20' },
  indigo: { card: 'border-indigo-700/50 hover:border-indigo-500', icon: 'text-indigo-400', selected: 'bg-indigo-600', tint: 'bg-indigo-600/20' },
  sky: { card: 'border-sky-700/50 hover:border-sky-500', icon: 'text-sky-400', selected: 'bg-sky-600', tint: 'bg-sky-600/20' }
};
const dateLabel = value => value ? new Date(value).toLocaleString('pt-BR') : '';

function routeTo(path) {
  window.location.assign(path);
}

function SetupMessage() {
  return (
    <main className="mx-auto my-12 max-w-xl rounded-3xl border border-slate-800 bg-slate-900 p-6">
      <h1 className="text-xl font-bold">Configure o Supabase</h1>
      <p className="mt-3 text-sm text-slate-300">Defina <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> no arquivo <code>.env</code> e nas variáveis do projeto no Vercel. Em seguida, aplique a migration em <code>supabase/migrations</code>.</p>
    </main>
  );
}

function Notice({ children, error = false }) {
  if (!children) return null;
  return <p role="status" aria-live="polite" className={`rounded-xl border p-3 text-sm ${error ? 'border-rose-800 bg-rose-950/50 text-rose-200' : 'border-emerald-800 bg-emerald-950/50 text-emerald-200'}`}>{children}</p>;
}

function Field({ label, ...props }) {
  return (
    <label className="block text-xs text-slate-300">
      {label}
      <input {...props} className={`mt-1 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-3 text-sm text-white outline-none focus:border-indigo-500 ${props.className || ''}`} />
    </label>
  );
}

function Landing() {
  const options = [
    { role: 'portaria', title: 'Condomínio / Portaria', description: 'Cadastre o condomínio ou entre com sua conta de operador.', icon: Building2, color: 'emerald' },
    { role: 'morador', title: 'Morador', description: 'Acesse convites e cadastre visitantes usando o código do condomínio.', icon: House, color: 'indigo' },
    { role: 'visitante', title: 'Visitante', description: 'Acesse seu passe com o código enviado pelo morador.', icon: TicketCheck, color: 'sky' }
  ];
  return (
    <main className="mx-auto my-8 w-full max-w-4xl rounded-3xl border border-slate-800 bg-slate-900 p-6 shadow-2xl md:p-8">
      <header className="mb-7 text-center">
        <div className="mb-3 inline-flex rounded-2xl bg-indigo-600 p-3 text-white"><ShieldCheck size={30} /></div>
        <h1 className="text-2xl font-extrabold">CondoPass</h1>
        <p className="mt-1 text-sm text-slate-400">Escolha como deseja acessar</p>
      </header>
      <div className="grid gap-4 md:grid-cols-3">
        {options.map(({ role, title, description, icon: Icon, color }) => (
          <a key={role} href={paths[role]} className={`rounded-2xl border ${themes[color].card} bg-slate-950 p-5 transition`}>
            <Icon className={`mb-3 ${themes[color].icon}`} size={28} />
            <h2 className="font-bold">{title}</h2>
            <p className="mt-2 text-xs text-slate-400">{description}</p>
          </a>
        ))}
      </div>
    </main>
  );
}

function AuthPage({ role }) {
  const [mode, setMode] = useState('login');
  const [portariaType, setPortariaType] = useState('condo');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState(false);
  const roleLabel = role === 'portaria' ? 'Condomínio / Portaria' : role === 'morador' ? 'Acesso do morador' : 'Acesso do visitante';
  const accent = role === 'portaria' ? 'emerald' : role === 'morador' ? 'indigo' : 'sky';

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    setError(false);
    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    const email = String(data.email || '').trim().toLowerCase();
    try {
      if (mode === 'login') {
        const { data: result, error: authError } = await supabase.auth.signInWithPassword({ email, password: data.password });
        if (authError) throw authError;
        const { data: profile, error: profileError } = await supabase.from('profiles').select('role').eq('id', result.user.id).single();
        if (profileError) throw profileError;
        if (profile.role !== role) {
          await supabase.auth.signOut();
          throw new Error('Esse acesso pertence a outro perfil. Escolha o perfil correto para entrar.');
        }
        routeTo(dashboards[role]);
      } else {
        const userData = {
          role,
          access_level: role === 'portaria' ? (portariaType === 'condo' ? 'admin' : 'operator') : '',
          name: String(data.name || '').trim(),
          unit: String(data.unit || '').trim(),
          organization_name: String(data.organization_name || '').trim(),
          invite_code: String(data.invite_code || '').trim().toUpperCase(),
          pass_code: String(data.pass_code || '').trim().toUpperCase()
        };
        const { data: result, error: authError } = await supabase.auth.signUp({
          email,
          password: String(data.password),
          options: { data: userData }
        });
        if (authError) throw authError;
        if (result.session) {
          routeTo(dashboards[role]);
          return;
        }
        setNotice('Conta criada. Se a confirmação de e-mail estiver ativa no Supabase, confirme o endereço antes de entrar.');
      }
    } catch (submitError) {
      setNotice(submitError.message || 'Não foi possível concluir a operação.');
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto my-8 w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-6 shadow-2xl md:p-8">
      <a href="/" className="text-xs text-slate-400 hover:text-white">← Escolher outro acesso</a>
      <header className="my-5 text-center">
        <div className={`mb-2 inline-flex rounded-2xl ${themes[accent].tint} p-3 ${themes[accent].icon}`}>
          {role === 'portaria' ? <Building2 size={26} /> : role === 'morador' ? <House size={26} /> : <TicketCheck size={26} />}
        </div>
        <h1 className="text-xl font-extrabold">{roleLabel}</h1>
        <p className="mt-1 text-xs text-slate-400">Entre ou crie sua conta no CondoPass.</p>
      </header>
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs font-semibold">
        <button type="button" onClick={() => { setMode('login'); setNotice(''); }} className={`rounded-lg py-2 ${mode === 'login' ? `${themes[accent].selected} text-white` : 'text-slate-400'}`}>Entrar</button>
        <button type="button" onClick={() => { setMode('register'); setNotice(''); }} className={`rounded-lg py-2 ${mode === 'register' ? `${themes[accent].selected} text-white` : 'text-slate-400'}`}>Cadastrar</button>
      </div>
      {mode === 'register' && role === 'portaria' && (
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl border border-slate-800 bg-slate-950 p-1 text-[11px]">
          <button type="button" onClick={() => setPortariaType('condo')} className={`rounded-lg py-2 ${portariaType === 'condo' ? 'bg-indigo-600 text-white' : 'text-slate-400'}`}>Cadastrar condomínio</button>
          <button type="button" onClick={() => setPortariaType('staff')} className={`rounded-lg py-2 ${portariaType === 'staff' ? 'bg-indigo-600 text-white' : 'text-slate-400'}`}>Sou da portaria</button>
        </div>
      )}
      <form onSubmit={submit} className="space-y-3">
        {mode === 'register' && role === 'portaria' && portariaType === 'condo' && <Field label="Nome do condomínio" name="organization_name" required maxLength={100} />}
        {mode === 'register' && role !== 'visitante' && <Field label="Nome completo" name="name" required maxLength={100} autoComplete="name" />}
        {mode === 'register' && role === 'morador' && <Field label="Bloco e unidade" name="unit" required maxLength={60} placeholder="Ex.: Bloco A, 402" />}
        {mode === 'register' && role === 'morador' && <Field label="Código do condomínio" name="invite_code" required minLength={5} maxLength={5} placeholder="M4K8Q" />}
        {mode === 'register' && role === 'portaria' && portariaType === 'staff' && <Field label="Código da equipe da portaria" name="invite_code" required minLength={5} maxLength={5} placeholder="P4R8K" />}
        {mode === 'register' && role === 'visitante' && <Field label="Código do passe" name="pass_code" required minLength={5} maxLength={5} placeholder="V3X7A" />}
        <Field label="E-mail" name="email" type="email" required autoComplete="email" />
        <Field label={mode === 'login' ? 'Senha' : 'Senha (mínimo 8 caracteres)'} name="password" type="password" required minLength={mode === 'register' ? 8 : undefined} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
        <Notice error={error}>{notice}</Notice>
        <button disabled={busy} className={`w-full rounded-xl ${themes[accent].selected} py-3 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-50`}>
          {busy ? 'Aguarde...' : mode === 'login' ? 'Entrar' : role === 'portaria' && portariaType === 'condo' ? 'Criar condomínio' : 'Criar conta'}
        </button>
      </form>
    </main>
  );
}

function AppHeader({ profile, organization, onLogout }) {
  return (
    <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-900/95 px-4 py-3 backdrop-blur">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-indigo-600 p-2 text-white"><ShieldCheck size={22} /></div>
          <div><h1 className="font-extrabold">CondoPass</h1><p className="text-[10px] text-indigo-300">{organization?.name || 'Carregando condomínio...'}</p></div>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-slate-400 sm:inline">{profile.name}</span>
          <button type="button" onClick={onLogout} aria-label="Sair" className="rounded-xl bg-slate-800 p-2 text-slate-300 hover:bg-slate-700"><LogOut size={17} /></button>
        </div>
      </div>
    </header>
  );
}

function useMessages(profile) {
  const [messages, setMessages] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [selectedResident, setSelectedResident] = useState(profile.role === 'morador' ? profile.id : '');
  const [loading, setLoading] = useState(true);

  const loadConversation = useCallback(async residentId => {
    if (!residentId) return;
    setSelectedResident(residentId);
    const { data, error } = await supabase.from('messages').select('*')
      .eq('organization_id', profile.organization_id).eq('resident_id', residentId)
      .order('created_at', { ascending: true }).limit(300);
    if (error) console.error('Falha ao carregar conversa:', error);
    else setMessages(data || []);
  }, [profile.id, profile.organization_id]);

  useEffect(() => {
    let active = true;
    async function initialLoad() {
      setLoading(true);
      if (profile.role === 'morador') {
        const { data, error } = await supabase.from('messages').select('*')
          .eq('organization_id', profile.organization_id).eq('resident_id', profile.id)
          .order('created_at', { ascending: true }).limit(300);
        if (error) console.error('Falha ao carregar mensagens:', error);
        if (active) setMessages(data || []);
      } else {
        const { data, error } = await supabase.from('messages').select('*')
          .eq('organization_id', profile.organization_id)
          .order('created_at', { ascending: false }).limit(1000);
        if (error) console.error('Falha ao carregar conversas:', error);
        if (active) {
          const latest = new Map();
          (data || []).forEach(message => {
            if (!latest.has(message.resident_id)) latest.set(message.resident_id, message);
          });
          setConversations(Array.from(latest.values()));
        }
      }
      if (active) setLoading(false);
    }
    initialLoad();
    const channel = supabase.channel(`messages:${profile.organization_id}`)
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'messages',
        filter: `organization_id=eq.${profile.organization_id}`
      }, payload => {
        const message = payload.new;
        if (profile.role === 'morador') {
          if (message.resident_id !== profile.id) return;
          setMessages(current => current.some(item => item.id === message.id) ? current : [...current, message].slice(-300));
        } else {
          setConversations(current => [message, ...current.filter(item => item.resident_id !== message.resident_id)]);
          setSelectedResident(current => {
            if (current === message.resident_id) {
              setMessages(items => items.some(item => item.id === message.id) ? items : [...items, message].slice(-300));
            }
            return current;
          });
        }
      }).subscribe();
    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [profile.id, profile.organization_id, profile.role]);

  return { messages, conversations, selectedResident, setSelectedResident, loadConversation, loading };
}

function useCalls(profile) {
  const [incoming, setIncoming] = useState([]);
  const [activeCall, setActiveCall] = useState(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const audioRef = useRef(null);
  const peerRef = useRef(null);
  const streamRef = useRef(null);
  const channelRef = useRef(null);
  const callRef = useRef(null);
  const queuedIce = useRef([]);

  const stopMedia = useCallback(() => {
    if (peerRef.current) peerRef.current.close();
    peerRef.current = null;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (audioRef.current) audioRef.current.srcObject = null;
    queuedIce.current = [];
  }, []);

  const sendSignal = useCallback((event, payload) => {
    if (channelRef.current) channelRef.current.send({ type: 'broadcast', event, payload });
  }, []);

  const ensurePeer = useCallback(async () => {
    if (peerRef.current) return peerRef.current;
    if (!streamRef.current) {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador não permite acessar o microfone. Abra o site por HTTPS.');
      streamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    }
    const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    streamRef.current.getAudioTracks().forEach(track => peer.addTrack(track, streamRef.current));
    peer.onicecandidate = event => {
      if (event.candidate) sendSignal('signal', { type: 'ice', candidate: event.candidate });
    };
    peer.ontrack = event => {
      if (audioRef.current) {
        audioRef.current.srcObject = event.streams[0];
        audioRef.current.play().catch(error => console.warn('O áudio remoto aguarda interação do usuário:', error));
      }
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'connected') setStatus('Ligação de áudio em andamento.');
      if (peer.connectionState === 'failed') setStatus('Falha na conexão de áudio. Esta rede pode exigir um servidor TURN.');
    };
    peerRef.current = peer;
    return peer;
  }, [sendSignal]);

  const attachCallChannel = useCallback(async callId => {
    const channel = supabase.channel(`call:${callId}`, { config: { private: true } });
    channel.on('broadcast', { event: 'signal' }, async ({ payload }) => {
      try {
        if (payload.type === 'accepted' && profile.role === 'morador') {
          const peer = await ensurePeer();
          const offer = await peer.createOffer();
          await peer.setLocalDescription(offer);
          sendSignal('signal', { type: 'offer', description: peer.localDescription });
          setStatus('Ligação atendida. Conectando o áudio...');
        } else if (payload.type === 'offer' && profile.role === 'portaria') {
          const peer = await ensurePeer();
          await peer.setRemoteDescription(payload.description);
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          sendSignal('signal', { type: 'answer', description: peer.localDescription });
          for (const candidate of queuedIce.current.splice(0)) await peer.addIceCandidate(candidate);
        } else if (payload.type === 'answer' && profile.role === 'morador') {
          await peerRef.current?.setRemoteDescription(payload.description);
          for (const candidate of queuedIce.current.splice(0)) await peerRef.current?.addIceCandidate(candidate);
        } else if (payload.type === 'ice') {
          if (peerRef.current?.remoteDescription) await peerRef.current.addIceCandidate(payload.candidate);
          else queuedIce.current.push(payload.candidate);
        } else if (payload.type === 'ended') {
          setStatus('Ligação encerrada.');
          callRef.current = null;
          setActiveCall(null);
          stopMedia();
        }
      } catch (callError) {
        console.error('Falha na sinalização da ligação:', callError);
        setStatus(callError.message || 'Falha ao conectar o áudio.');
      }
    });
    await new Promise((resolve, reject) => {
      channel.subscribe(state => {
        if (state === 'SUBSCRIBED') resolve();
        if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') reject(new Error('Não foi possível conectar o canal privado da ligação.'));
      });
    });
    channelRef.current = channel;
  }, [ensurePeer, profile.role, sendSignal, stopMedia]);

  useEffect(() => {
    if (profile.role !== 'portaria') return undefined;
    let live = true;
    async function loadIncoming() {
      const { data, error } = await supabase.from('calls').select('*')
        .eq('organization_id', profile.organization_id).eq('status', 'ringing')
        .gte('created_at', new Date(Date.now() - 90000).toISOString()).order('created_at');
      if (error) console.error('Falha ao carregar ligações pendentes:', error);
      if (live) setIncoming(data || []);
    }
    loadIncoming();
    const channel = supabase.channel(`incoming-calls:${profile.organization_id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'calls', filter: `organization_id=eq.${profile.organization_id}` }, ({ new: call }) => {
        if (call.status === 'ringing') setIncoming(current => current.some(item => item.id === call.id) ? current : [...current, call]);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'calls', filter: `organization_id=eq.${profile.organization_id}` }, ({ new: call }) => {
        if (call.status !== 'ringing') setIncoming(current => current.filter(item => item.id !== call.id));
      }).subscribe();
    return () => {
      live = false;
      supabase.removeChannel(channel);
    };
  }, [profile.organization_id, profile.role]);

  useEffect(() => {
    if (!activeCall?.id) return undefined;
    const channel = supabase.channel(`call-status:${activeCall.id}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'calls',
        filter: `id=eq.${activeCall.id}`
      }, ({ new: call }) => {
        if (!['declined', 'ended', 'timeout'].includes(call.status)) return;
        setStatus(call.status === 'declined' ? 'A portaria não pôde atender à ligação.' :
          call.status === 'timeout' ? 'Ninguém atendeu à ligação.' : 'Ligação encerrada.');
        callRef.current = null;
        setActiveCall(null);
        if (channelRef.current) supabase.removeChannel(channelRef.current);
        channelRef.current = null;
        stopMedia();
      }).subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [activeCall?.id, stopMedia]);

  useEffect(() => () => {
    if (channelRef.current) supabase.removeChannel(channelRef.current);
    stopMedia();
  }, [stopMedia]);

  const startCall = useCallback(async () => {
    setBusy(true);
    setStatus('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador não permite acessar o microfone. Abra o site por HTTPS.');
      streamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const { data: callId, error } = await supabase.rpc('start_call');
      if (error) throw error;
      const call = { id: callId, organization_id: profile.organization_id };
      callRef.current = call;
      setActiveCall(call);
      await attachCallChannel(callId);
      setStatus('Chamando a portaria...');
      window.setTimeout(async () => {
        if (callRef.current?.id !== callId) return;
        const { data: currentCall, error: loadError } = await supabase.from('calls')
          .select('status').eq('id', callId).maybeSingle();
        if (loadError) {
          console.error('Falha ao verificar o status da chamada:', loadError);
          return;
        }
        if (currentCall?.status !== 'ringing') return;
        const { error: finishError } = await supabase.rpc('finish_call', { p_call_id: callId, p_status: 'timeout' });
        if (finishError) {
          console.error('Falha ao encerrar chamada expirada:', finishError);
          return;
        }
        setStatus('Ninguém atendeu à ligação.');
        callRef.current = null;
        setActiveCall(null);
        stopMedia();
      }, 90000);
    } catch (callError) {
      console.error('Falha ao iniciar ligação:', callError);
      setStatus(callError.message || 'Não foi possível iniciar a ligação.');
      stopMedia();
    } finally {
      setBusy(false);
    }
  }, [attachCallChannel, profile.organization_id, sendSignal, stopMedia]);

  const answerCall = useCallback(async call => {
    setBusy(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador não permite acessar o microfone. Abra o site por HTTPS.');
      streamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const { error } = await supabase.rpc('answer_call', { p_call_id: call.id });
      if (error) throw error;
      callRef.current = call;
      setActiveCall(call);
      setIncoming(current => current.filter(item => item.id !== call.id));
      await attachCallChannel(call.id);
      await ensurePeer();
      await sendSignal('signal', { type: 'accepted' });
      setStatus('Ligação atendida. Conectando o áudio...');
    } catch (callError) {
      console.error('Falha ao atender ligação:', callError);
      setStatus(callError.message || 'Não foi possível atender a ligação.');
      stopMedia();
    } finally {
      setBusy(false);
    }
  }, [attachCallChannel, ensurePeer, sendSignal, stopMedia]);

  const declineCall = useCallback(async call => {
    const { error } = await supabase.rpc('finish_call', { p_call_id: call.id, p_status: 'declined' });
    if (error) {
      console.error('Falha ao recusar ligação:', error);
      setStatus(error.message);
    }
    setIncoming(current => current.filter(item => item.id !== call.id));
  }, []);

  const endCall = useCallback(async () => {
    const callId = callRef.current?.id;
    if (callId) {
      const { error } = await supabase.rpc('finish_call', { p_call_id: callId, p_status: 'ended' });
      if (error) console.error('Falha ao encerrar ligação:', error);
    }
    if (channelRef.current) supabase.removeChannel(channelRef.current);
    channelRef.current = null;
    callRef.current = null;
    setActiveCall(null);
    setStatus('Ligação encerrada.');
    stopMedia();
  }, [stopMedia]);

  return { incoming, activeCall, status, busy, audioRef, startCall, answerCall, declineCall, endCall };
}

function CallPanel({ profile }) {
  const calls = useCalls(profile);
  return (
    <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="font-bold">{profile.role === 'morador' ? 'Fale com a portaria' : 'Chamadas dos moradores'}</h2><p role="status" className="mt-1 text-xs text-slate-400">{calls.status || 'Aguardando chamada'}</p></div>
        {profile.role === 'morador' && <button type="button" disabled={calls.busy || Boolean(calls.activeCall)} onClick={calls.startCall} className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold disabled:opacity-50"><Phone size={15} /> Ligar</button>}
        {calls.activeCall && <button type="button" onClick={calls.endCall} className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold">Encerrar</button>}
      </div>
      <audio ref={calls.audioRef} autoPlay />
      {calls.incoming.map(call => (
        <div key={call.id} className="flex items-center justify-between gap-3 rounded-xl border border-emerald-800 bg-emerald-950/40 p-3">
          <p className="text-xs">Ligação de {call.resident_name}{call.resident_unit ? ` · ${call.resident_unit}` : ''}</p>
          <div className="flex gap-2">
            <button type="button" disabled={calls.busy} onClick={() => calls.answerCall(call)} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold disabled:opacity-50">Atender</button>
            <button type="button" onClick={() => calls.declineCall(call)} className="rounded-lg bg-slate-700 px-3 py-2 text-xs font-bold">Recusar</button>
          </div>
        </div>
      ))}
    </section>
  );
}

function ChatPanel({ profile }) {
  const chat = useMessages(profile);
  const [text, setText] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(event) {
    event.preventDefault();
    const message = text.trim();
    if (!message || !chat.selectedResident) return;
    setBusy(true);
    setNotice('');
    const { error } = await supabase.from('messages').insert({
      organization_id: profile.organization_id,
      resident_id: chat.selectedResident,
      sender_id: profile.id,
      sender_role: profile.role,
      sender_name: profile.name,
      resident_name: profile.role === 'morador' ? profile.name : undefined,
      resident_unit: profile.role === 'morador' ? profile.unit : undefined,
      text: message
    });
    if (error) {
      setNotice(error.message);
    } else {
      setText('');
    }
    setBusy(false);
  }

  return (
    <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-5">
      <div><h2 className="font-bold">{profile.role === 'morador' ? 'Mensagens para a portaria' : 'Atendimento ao morador'}</h2><p className="mt-1 text-xs text-slate-400">Mensagens sincronizadas em tempo real.</p></div>
      <div className="grid gap-4 md:grid-cols-[minmax(12rem,.8fr)_minmax(0,1.2fr)]">
        {profile.role === 'portaria' && <div className="space-y-2">
          {chat.conversations.length === 0 && <p className="text-xs text-slate-500">As conversas iniciadas pelos moradores aparecerão aqui.</p>}
          {chat.conversations.map(message => <button key={message.resident_id} type="button" onClick={() => chat.loadConversation(message.resident_id)} className={`block w-full rounded-xl border p-3 text-left ${chat.selectedResident === message.resident_id ? 'border-indigo-500 bg-indigo-950/50' : 'border-slate-800 bg-slate-950/60'}`}>
            <span className="block text-xs font-bold">{message.resident_name}{message.resident_unit ? ` · ${message.resident_unit}` : ''}</span><span className="mt-1 block truncate text-[11px] text-slate-400">{message.text}</span>
          </button>)}
        </div>}
        <div className="min-w-0">
          <div aria-live="polite" className="mb-3 flex max-h-80 min-h-28 flex-col gap-2 overflow-y-auto rounded-xl bg-slate-950/70 p-3">
            {chat.loading && <p className="text-center text-xs text-slate-500">Carregando mensagens...</p>}
            {!chat.loading && chat.messages.length === 0 && <p className="m-auto text-center text-xs text-slate-500">{profile.role === 'morador' ? 'Envie uma mensagem para iniciar a conversa.' : 'Selecione uma conversa para responder.'}</p>}
            {chat.messages.map(message => <div key={message.id} className={`max-w-[85%] rounded-2xl px-3 py-2 ${message.sender_id === profile.id ? 'ml-auto bg-indigo-700/70' : 'mr-auto bg-slate-800'}`}>
              <p className="mb-1 text-[10px] text-slate-300">{message.sender_name} · {dateLabel(message.created_at)}</p><p className="whitespace-pre-wrap break-words text-xs">{message.text}</p>
            </div>)}
          </div>
          <form onSubmit={send} className="flex flex-col gap-2 sm:flex-row">
            <textarea value={text} onChange={event => setText(event.target.value)} maxLength={2000} required rows={2} placeholder="Escreva uma mensagem..." className="min-h-11 flex-1 resize-y rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-indigo-500" />
            <button type="submit" disabled={busy || (profile.role === 'portaria' && !chat.selectedResident)} className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold disabled:opacity-50">{busy ? 'Enviando...' : 'Enviar'}</button>
          </form>
          {notice && <p role="status" className="mt-2 text-xs text-rose-300">{notice}</p>}
        </div>
      </div>
    </section>
  );
}

function ResidentDashboard({ profile, organization }) {
  const [passes, setPasses] = useState([]);
  const [modal, setModal] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const { data, error: loadError } = await supabase.from('passes').select('*')
      .eq('resident_id', profile.id).eq('status', 'ativo').order('created_at', { ascending: false });
    if (loadError) {
      setNotice(loadError.message);
      setError(true);
    } else setPasses(data || []);
    setLoading(false);
  }, [profile.id]);
  useEffect(() => { refresh(); }, [refresh]);

  async function createPass(event) {
    event.preventDefault();
    setNotice('');
    setError(false);
    const form = new FormData(event.currentTarget);
    const { data, error: createError } = await supabase.rpc('create_pass', {
      p_name: String(form.get('name')).trim(),
      p_document: String(form.get('document') || '').trim(),
      p_plate: String(form.get('plate') || '').trim().toUpperCase()
    });
    if (createError) {
      setNotice(createError.message);
      setError(true);
      return;
    }
    setNotice(`Passe ${data} criado com sucesso. Compartilhe o código com o visitante.`);
    setModal(false);
    event.currentTarget.reset();
    await refresh();
  }

  async function revoke(code) {
    const { error: revokeError } = await supabase.rpc('update_pass_status', { p_code: code, p_status: 'revogado' });
    if (revokeError) {
      setNotice(revokeError.message);
      setError(true);
    } else refresh();
  }

  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <section className="space-y-4 rounded-3xl border border-slate-800 bg-slate-900 p-5 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div><p className="text-xs font-semibold">{profile.name}</p><p className="text-[10px] text-slate-400">Painel do morador · {profile.unit}</p></div>
          <button type="button" onClick={() => setModal(true)} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold"><Plus size={15} /> Novo convite</button>
        </div>
        {organization && <div className="space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">Passes ativos ({passes.length})</h2>
          <p className="text-[11px] text-slate-400">Compartilhe o código do passe com o visitante para ele criar o próprio acesso.</p>
          {loading && <p className="text-xs text-slate-500">Carregando...</p>}
          {!loading && passes.length === 0 && <p className="py-4 text-center text-xs text-slate-500">Nenhum passe ativo.</p>}
          {passes.map(pass => <div key={pass.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs">
            <div><p className="font-bold">{pass.name} <span className="font-mono text-indigo-400">({pass.code})</span></p><p className="text-[10px] text-slate-400">Doc: {pass.document || 'Não informado'} | Placa: {pass.plate || 'N/A'}</p></div>
            <button type="button" onClick={() => revoke(pass.code)} className="rounded-lg px-3 py-2 text-rose-300 hover:bg-rose-950">Revogar</button>
          </div>)}
        </div>}
        <Notice error={error}>{notice}</Notice>
      </section>
      {modal && <div className="fixed inset-0 z-30 flex items-center justify-center bg-slate-950/80 p-4">
        <section role="dialog" aria-modal="true" aria-labelledby="pass-title" className="w-full max-w-md space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-5">
          <div className="flex items-center justify-between"><h2 id="pass-title" className="font-bold">Criar passe de acesso</h2><button type="button" onClick={() => setModal(false)} aria-label="Fechar"><X size={18} /></button></div>
          <form onSubmit={createPass} className="space-y-3">
            <Field label="Nome do visitante" name="name" required maxLength={100} />
            <Field label="CPF / RG (opcional)" name="document" maxLength={40} />
            <Field label="Placa do veículo (opcional)" name="plate" maxLength={12} />
            <button className="w-full rounded-xl bg-indigo-600 py-3 text-xs font-bold">Gerar passe</button>
          </form>
        </section>
      </div>}
      <CallPanel profile={profile} />
      <ChatPanel profile={profile} />
    </main>
  );
}

function GateDashboard({ profile, organization }) {
  const [passes, setPasses] = useState([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState(false);
  const refresh = useCallback(async () => {
    const { data, error: loadError } = await supabase.from('passes').select('*')
      .eq('organization_id', profile.organization_id).in('status', ['ativo', 'dentro', 'saiu'])
      .order('created_at', { ascending: false });
    if (loadError) {
      setNotice(loadError.message);
      setError(true);
    } else setPasses(data || []);
  }, [profile.organization_id]);
  useEffect(() => {
    refresh();
    const channel = supabase.channel(`passes:${profile.organization_id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'passes', filter: `organization_id=eq.${profile.organization_id}` }, refresh)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [profile.organization_id, refresh]);

  async function changeStatus(code, status) {
    const { error: updateError } = await supabase.rpc('update_pass_status', { p_code: code, p_status: status });
    if (updateError) {
      setNotice(updateError.message);
      setError(true);
    } else {
      setNotice('');
      setError(false);
      refresh();
    }
  }

  const pending = passes.filter(pass => pass.status === 'ativo');
  const inside = passes.filter(pass => pass.status === 'dentro');
  const exits = passes.filter(pass => pass.status === 'saiu').slice(0, 5);
  const rows = [
    { title: 'Acessos autorizados pendentes', data: pending, button: 'Registrar entrada', status: 'dentro', color: 'emerald', empty: 'Nenhuma autorização pendente.' },
    { title: 'Pessoas no condomínio', data: inside, button: 'Registrar saída', status: 'saiu', color: 'rose', empty: 'Nenhuma pessoa registrada no condomínio.' },
    { title: 'Saídas recentes', data: exits, empty: 'Nenhuma saída registrada.' }
  ];
  return (
    <main className="mx-auto w-full max-w-4xl space-y-4 p-4">
      {profile.access_level === 'admin' && <section className="rounded-2xl border border-indigo-800/50 bg-indigo-950/40 p-4">
        <h2 className="text-xs font-bold text-indigo-200">Códigos de convite</h2>
        <p className="mt-1 text-[11px] text-slate-400">Compartilhe somente com pessoas autorizadas.</p>
        <p className="mt-3 text-[10px] font-semibold uppercase text-slate-400">Moradores</p><p className="font-mono text-lg font-bold">{organization?.resident_invite_code}</p>
        <p className="mt-2 text-[10px] font-semibold uppercase text-slate-400">Equipe da portaria</p><p className="font-mono text-lg font-bold">{organization?.staff_invite_code}</p>
      </section>}
      <CallPanel profile={profile} />
      <ChatPanel profile={profile} />
      <Notice error={error}>{notice}</Notice>
      {rows.map(section => <section key={section.title} className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <h2 className="text-xs font-bold">{section.title}</h2>
        {section.data.length === 0 && <p className="py-3 text-center text-xs text-slate-500">{section.empty}</p>}
        {section.data.map(pass => <div key={pass.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs">
          <div><p className="font-bold">{pass.name} <span className="font-mono text-indigo-300">({pass.code})</span></p><p className="mt-1 text-[10px] text-slate-400">Doc: {pass.document || 'Não informado'} | Placa: {pass.plate || 'N/A'} | Unidade: {pass.resident_unit || 'Não informada'}</p>{pass.entered_at && <p className="text-[10px] text-slate-400">Entrada: {dateLabel(pass.entered_at)}</p>}</div>
          {section.button && <button type="button" onClick={() => changeStatus(pass.code, section.status)} className={`rounded-lg px-3 py-2 font-bold hover:brightness-110 ${section.color === 'emerald' ? 'bg-emerald-700' : 'bg-rose-700'}`}>{section.button}</button>}
          {!section.button && <time className="text-[10px] text-slate-400">{dateLabel(pass.exited_at)}</time>}
        </div>)}
      </section>)}
    </main>
  );
}

function VisitorDashboard({ profile, organization }) {
  const [pass, setPass] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    supabase.from('passes').select('*').eq('visitor_id', profile.id).maybeSingle().then(({ data, error: queryError }) => {
      if (!active) return;
      if (queryError) setError(queryError.message);
      else setPass(data);
    });
    return () => { active = false; };
  }, [profile.id]);
  return (
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-3xl items-center p-4">
      <section className="w-full rounded-3xl border border-slate-800 bg-slate-900 p-6 shadow-xl md:p-8">
        <p className="text-xs text-slate-400">{profile.name}</p><h2 className="mt-1 text-xl font-bold">Meu passe de acesso</h2>
        {error && <p role="status" className="mt-3 text-sm text-rose-300">{error}</p>}
        {!pass && !error && <p className="mt-4 text-sm text-slate-400">Carregando passe...</p>}
        {pass && <>
          <div className="mt-5 space-y-2 rounded-2xl border border-slate-700 bg-slate-950 p-4 text-sm">
            <p>Visitante: <strong>{pass.name}</strong></p><p>Morador: <strong>{pass.resident_name || 'Não informado'}</strong></p>
            <p>Unidade: <strong>{pass.resident_unit || 'Não informada'}</strong></p><p>Documento: <strong>{pass.document || 'Não informado'}</strong></p>
            <p>Placa: <strong>{pass.plate || 'N/A'}</strong></p><p className="text-sky-300">{statusNames[pass.status] || 'Status indisponível'}</p>
          </div>
          <div className="mt-5 flex justify-center rounded-xl bg-white p-4"><QRCodeCanvas value={`${window.location.origin}/visitor?code=${pass.code}`} size={192} /></div>
          <p className="mt-3 text-center font-mono text-sky-300">{pass.code}</p>
          <p className="mt-2 text-center text-xs text-slate-400">{organization?.name}</p>
        </>}
      </section>
    </main>
  );
}

export default function App() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [organization, setOrganization] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const authMatch = path.match(/^\/auth\/(portaria|morador|visitante)$/);
  const pageRole = path === '/gate' ? 'portaria' : path === '/resident' ? 'morador' : path === '/visitor' ? 'visitante' : null;

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return undefined;
    }
    let mounted = true;
    supabase.auth.getSession().then(({ data, error }) => {
      if (error) setLoadError(error.message);
      if (mounted) setSession(data?.session || null);
      if (mounted) setLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setProfile(null);
      setOrganization(null);
      setLoadError('');
    });
    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadProfile() {
      if (!session?.user) {
        setProfile(null);
        setOrganization(null);
        return;
      }
      const { data: currentProfile, error } = await supabase.from('profiles').select('*').eq('id', session.user.id).single();
      if (!active) return;
      if (error) {
        setLoadError(error.message);
        return;
      }
      setProfile(currentProfile);
      if (currentProfile.organization_id) {
        const { data: currentOrganization, error: orgError } = await supabase.from('organizations').select('*').eq('id', currentProfile.organization_id).single();
        if (!active) return;
        if (orgError) setLoadError(orgError.message);
        else if (currentProfile.access_level === 'admin') {
          const { data: invites, error: inviteError } = await supabase.from('organization_invites')
            .select('resident_invite_code, staff_invite_code')
            .eq('organization_id', currentProfile.organization_id).single();
          if (!active) return;
          if (inviteError) setLoadError(inviteError.message);
          else setOrganization({ ...currentOrganization, ...invites });
        } else setOrganization(currentOrganization);
      }
    }
    loadProfile();
    return () => { active = false; };
  }, [session]);

  async function logout() {
    const { error } = await supabase.auth.signOut();
    if (error) setLoadError(error.message);
    else routeTo('/');
  }

  if (!supabase) return <SetupMessage />;
  if (loading) return <div className="p-8 text-center text-sm text-slate-400">Carregando CondoPass...</div>;
  if (authMatch) return <AuthPage role={authMatch[1]} />;
  if (!pageRole) return <Landing />;
  if (!session) {
    if (typeof window !== 'undefined') routeTo(paths[pageRole]);
    return null;
  }
  if (!profile) return <div className="p-8 text-center text-sm text-slate-400">{loadError || 'Carregando seu perfil...'}</div>;
  if (profile.role !== pageRole) {
    if (typeof window !== 'undefined') routeTo(dashboards[profile.role] || '/');
    return null;
  }

  return <>
    <AppHeader profile={profile} organization={organization} onLogout={logout} />
    {loadError && <p role="status" className="mx-auto mt-3 max-w-5xl px-4 text-sm text-rose-300">{loadError}</p>}
    {pageRole === 'morador' && <ResidentDashboard profile={profile} organization={organization} />}
    {pageRole === 'portaria' && <GateDashboard profile={profile} organization={organization} />}
    {pageRole === 'visitante' && <VisitorDashboard profile={profile} organization={organization} />}
  </>;
}
